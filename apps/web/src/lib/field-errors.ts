/**
 * Sorts an API refusal's messages by the field they are about, for errors under
 * their fields. The API's 400 says `{ message }`, a sentence or a list of them,
 * each starting with the field's name ("name must be 2 to 32 lowercase
 * letters…"); a 409 names no field, so `guess` may place it ("That host name is
 * taken"). What no field claims stays in `form`, for an alert over the form.
 */
export function fieldErrors<F extends string>(
  error: unknown,
  fields: readonly F[],
  guess?: (message: string) => F | undefined,
): { byField: Partial<Record<F, string[]>>; form: string[] } {
  const raw = (error as { message?: unknown } | undefined)?.message;
  const messages = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? [raw] : [];
  const byField: Partial<Record<F, string[]>> = {};
  const form: string[] = [];
  for (const message of messages) {
    const field = fields.find((name) => message.startsWith(`${name} `)) ?? guess?.(message);
    if (field) (byField[field] ??= []).push(message);
    else form.push(message);
  }
  if (messages.length === 0) form.push("Something went wrong. Try again.");
  return { byField, form };
}
