import { expect, it } from "vitest";
import { readMultipart } from "./multipart";
import { failWhenStalled } from "./stall";

const boundary = "----forge-boundary";
const file = Buffer.from(`line one\r\n--${"-".repeat(4)}not the boundary\r\nline three`);
const body = Buffer.concat([
  Buffer.from(
    `preamble\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="menu.pdf"\r\n` +
      "Content-Type: application/pdf\r\n\r\n",
  ),
  file,
  Buffer.from(
    `\r\n--${boundary}\r\nContent-Disposition: form-data; name="alt"\r\n\r\nDagens meny\r\n--${boundary}--\r\n`,
  ),
]);

/** The body as a stream that delivers it in pieces of `size` bytes. */
function chunked(size: number): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= body.length) controller.close();
      else {
        controller.enqueue(body.subarray(offset, offset + size));
        offset += size;
      }
    },
  });
}

it.each([1, 2, 7, 33, 64, body.length])(
  "reads the file and the fields when the body arrives in pieces of %i bytes",
  async (size) => {
    const result = await readMultipart(
      chunked(size),
      boundary,
      { maxBodyBytes: 10_000, maxFieldBytes: 1000, maxParts: 4 },
      async (part) => {
        const chunks: Buffer[] = [];
        for await (const chunk of part.stream) chunks.push(chunk as Buffer);
        return { filename: part.filename, bytes: Buffer.concat(chunks) };
      },
    );
    expect(result.fields).toEqual({ alt: "Dagens meny" });
    expect(result.file?.filename).toBe("menu.pdf");
    expect(result.file?.bytes.equals(file)).toBe(true);
  },
);

it("gives up an upload that stops bringing bytes, and passes on one that does not", async () => {
  const bytes = (last: "ends" | "stalls") =>
    failWhenStalled(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2]));
          if (last === "ends") controller.close();
        },
      }),
      20,
    );
  expect(await new Response(bytes("ends")).arrayBuffer()).toHaveProperty("byteLength", 2);
  await expect(new Response(bytes("stalls")).arrayBuffer()).rejects.toMatchObject({
    code: "bad_request",
  });
});
