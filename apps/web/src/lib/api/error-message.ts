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

type Result<T> = { data?: T; error?: unknown; response: Response };

/**
 * Awaits an API call and returns its data, or throws an Error whose message is
 * the one to show. For handlers that report failures by throwing, such as a
 * ConfirmDialog's onConfirm.
 */
export async function orThrow<T>(call: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await call;
  } catch {
    throw new Error("The dashboard cannot be reached. Try again.");
  }
  if (!result.response.ok) throw new Error(apiErrorMessage(result.error));
  return result.data as T;
}
