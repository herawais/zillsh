import { useState, useTransition } from "react";
import { apiErrorMessage } from "@/lib/api/error-message";

type Result<T> = { data?: T; error?: unknown; response: Response };

/**
 * Runs an API call from a client component. `pending` stays true through the
 * call and through what `then` starts (a navigation or `router.refresh()`), so
 * a button disabled by it cannot be pressed twice. `error` is the message to show.
 */
export function useApiCall() {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  function run<T>(call: () => Promise<Result<T>>, then: (data: T) => void) {
    setError(undefined);
    startTransition(async () => {
      try {
        const { data, error, response } = await call();
        if (response.ok) startTransition(() => then(data as T));
        else setError(apiErrorMessage(error));
      } catch {
        setError("The dashboard cannot be reached. Try again.");
      }
    });
  }

  return { pending, error, run };
}
