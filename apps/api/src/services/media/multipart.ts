import { once } from "node:events";
import { PassThrough, type Readable } from "node:stream";
import { AppError } from "../../errors";

export type MultipartFile = {
  field: string;
  filename: string | undefined;
  stream: Readable;
};

export type MultipartLimits = {
  /** Bytes of the whole body, file included. */
  maxBodyBytes: number;
  maxFieldBytes: number;
  maxParts: number;
};

const MAX_HEADER_BYTES = 16 * 1024;
const CRLF = Buffer.from("\r\n");
const HEADER_END = Buffer.from("\r\n\r\n");

const malformed = (message: string) =>
  new AppError("bad_request", `Malformed multipart body: ${message}`);

/** The boundary of a `multipart/form-data` Content-Type, or null for any other type. */
export function multipartBoundary(contentType: string | undefined): string | null {
  if (!contentType || !/^multipart\/form-data\s*;/i.test(contentType)) return null;
  const match = /;\s*boundary=(?:"([^"]{1,70})"|([^\s;"]{1,70}))/i.exec(contentType);
  return match?.[1] ?? match?.[2] ?? null;
}

function parseDisposition(headers: string): { name?: string; filename?: string } {
  const line = headers
    .split("\r\n")
    .find((l) => /^content-disposition\s*:/i.test(l))
    ?.replace(/^[^:]*:/, "");
  if (!line || !/^\s*form-data\b/i.test(line)) return {};
  const param = (key: string) => {
    const match = new RegExp(
      `;\\s*${key}="((?:[^"\\\\]|\\\\.)*)"|;\\s*${key}=([^;\\s]+)`,
      "i",
    ).exec(line);
    const value = match?.[1] ?? match?.[2];
    return value?.replace(/\\(.)/g, "$1");
  };
  const name = param("name");
  const filename = param("filename");
  return { ...(name !== undefined && { name }), ...(filename !== undefined && { filename }) };
}

/**
 * Reads a `multipart/form-data` body as a stream. The first part with a filename is
 * handed to `onFile` as a stream while the body is still arriving; other parts are
 * text fields. Resolves with the fields and what `onFile` returned.
 */
export async function readMultipart<T>(
  body: ReadableStream<Uint8Array>,
  boundary: string,
  limits: MultipartLimits,
  onFile: (file: MultipartFile) => Promise<T>,
): Promise<{ fields: Record<string, string>; file: T | undefined }> {
  const delimiter = Buffer.from(`\r\n--${boundary}`);
  const reader = body.getReader();
  const fields: Record<string, string> = {};
  // A CRLF in front lets the first boundary line match the same delimiter as the others.
  let buffer: Buffer = Buffer.from(CRLF);
  let state = "preamble" as "preamble" | "afterDelimiter" | "headers" | "body" | "done";
  let total = 0;
  let parts = 0;
  let field: { name: string; chunks: Buffer[]; size: number } | null = null;
  let file: { stream: PassThrough; result: Promise<T> } | null = null;
  let fileResult: Promise<T> | undefined;

  const write = async (chunk: Buffer) => {
    if (chunk.length === 0) return;
    if (field) {
      field.size += chunk.length;
      if (field.size > limits.maxFieldBytes)
        throw new AppError(
          "payload_too_large",
          `A form field may be at most ${limits.maxFieldBytes} bytes`,
        );
      field.chunks.push(chunk);
    } else if (file) {
      if (!file.stream.write(chunk))
        await Promise.race([once(file.stream, "drain"), file.result.then(() => undefined)]);
    }
  };

  const endPart = () => {
    if (field) fields[field.name] = Buffer.concat(field.chunks).toString("utf8");
    if (file) file.stream.end();
    field = null;
    file = null;
  };

  const startPart = (headers: string) => {
    parts += 1;
    if (parts > limits.maxParts) throw malformed(`more than ${limits.maxParts} parts`);
    const { name, filename } = parseDisposition(headers);
    if (name === undefined) throw malformed("a part has no name");
    if (filename === undefined) {
      field = { name, chunks: [], size: 0 };
      return;
    }
    if (fileResult) throw malformed("more than one file");
    const stream = new PassThrough({ highWaterMark: 64 * 1024 });
    const result = onFile({ field: name, filename: filename || undefined, stream });
    result.catch(() => {});
    fileResult = result;
    file = { stream, result };
  };

  /** Consumes what the buffer holds; returns false when it needs more bytes. */
  const step = async (): Promise<boolean> => {
    switch (state) {
      case "preamble": {
        const index = buffer.indexOf(delimiter);
        if (index < 0) {
          buffer = buffer.subarray(Math.max(0, buffer.length - delimiter.length + 1));
          return false;
        }
        buffer = buffer.subarray(index + delimiter.length);
        state = "afterDelimiter";
        return true;
      }
      case "afterDelimiter": {
        if (buffer.length < 2) return false;
        if (buffer[0] === 0x2d && buffer[1] === 0x2d) {
          state = "done";
          return false;
        }
        if (!buffer.subarray(0, 2).equals(CRLF)) throw malformed("bad boundary line");
        buffer = buffer.subarray(2);
        state = "headers";
        return true;
      }
      case "headers": {
        const index = buffer.indexOf(HEADER_END);
        if (index < 0) {
          if (buffer.length > MAX_HEADER_BYTES) throw malformed("part headers too long");
          return false;
        }
        startPart(buffer.subarray(0, index).toString("utf8"));
        buffer = buffer.subarray(index + HEADER_END.length);
        state = "body";
        return true;
      }
      case "body": {
        const index = buffer.indexOf(delimiter);
        if (index >= 0) {
          await write(buffer.subarray(0, index));
          endPart();
          buffer = buffer.subarray(index + delimiter.length);
          state = "afterDelimiter";
          return true;
        }
        const safe = buffer.length - delimiter.length + 1;
        if (safe > 0) {
          await write(buffer.subarray(0, safe));
          buffer = buffer.subarray(safe);
        }
        return false;
      }
      case "done":
        return false;
    }
  };

  const finished = () => state === "done";
  try {
    for (;;) {
      while (await step()) {}
      if (finished()) break;
      const { value, done } = await reader.read();
      if (done) throw malformed("the body ends before the closing boundary");
      total += value.length;
      if (total > limits.maxBodyBytes)
        throw new AppError(
          "payload_too_large",
          `The upload may be at most ${limits.maxBodyBytes} bytes`,
          {
            maxBytes: limits.maxBodyBytes,
          },
        );
      buffer = buffer.length === 0 ? Buffer.from(value) : Buffer.concat([buffer, value]);
    }
  } catch (error) {
    (file as { stream: PassThrough } | null)?.stream.destroy();
    await reader.cancel().catch(() => {});
    if (fileResult) await fileResult.catch(() => {});
    throw error;
  }
  await reader.cancel().catch(() => {});
  return { fields, file: fileResult ? await fileResult : undefined };
}
