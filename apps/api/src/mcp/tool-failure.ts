/** A failure of something the tools call besides the services, such as the screenshot service. */
export class ToolFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
    /** What to do about it, where the code alone does not say. */
    readonly hint?: string,
  ) {
    super(message);
    this.name = "ToolFailure";
  }
}
