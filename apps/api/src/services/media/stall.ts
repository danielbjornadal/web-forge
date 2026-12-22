import { AppError } from "../../errors";

/** How long an upload may bring nothing before it is given up, which frees its slot. */
export const UPLOAD_STALL_MS = 30_000;

/** `body`, failing once a read of it has waited `stallMs` for the next bytes. */
export function failWhenStalled(
  body: ReadableStream<Uint8Array>,
  stallMs = UPLOAD_STALL_MS,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        let timer: NodeJS.Timeout | undefined;
        const stalled = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new AppError("bad_request", "The upload stopped before its end")),
            stallMs,
          );
        });
        try {
          const { done, value } = await Promise.race([reader.read(), stalled]);
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (error) {
          void reader.cancel(error).catch(() => {});
          throw error;
        } finally {
          clearTimeout(timer);
        }
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  );
}
