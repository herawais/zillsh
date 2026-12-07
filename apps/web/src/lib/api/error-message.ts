/**
 * The text to show for a failed API call. The API answers errors with
 * `{ message }`, a string or a list of validation messages; openapi.json does
 * not describe that body yet, so it is read defensively.
 */
export function apiErrorMessage(error: unknown): string {
  const message = (error as { message?: unknown } | undefined)?.message;
  if (Array.isArray(message)) return message.join(". ");
  if (typeof message === "string") return message;
  return "Something went wrong. Try again.";
}
