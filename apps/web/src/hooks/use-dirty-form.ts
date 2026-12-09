import { useCallback, useEffect, useRef, useState } from "react";

/** A form's fields as text, to compare with what they were. */
function snapshot(form: HTMLFormElement) {
  return JSON.stringify(Array.from(new FormData(form), ([name, value]) => [name, String(value)]));
}

/**
 * Whether a form's fields differ from what they were when it mounted, or when
 * it was last saved, for FormFooter. Put `formRef` on the <form>. `reset()` puts
 * every field back (Cancel); `markSaved()` makes the current values the new
 * starting point (after a successful save). `check()` compares again, for a
 * change that fires no input event, such as a row added or removed.
 *
 * It listens to the form's native input and change events rather than React's
 * onChange, which skips a value React saw before, as after `reset()`.
 */
export function useDirtyForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const initial = useRef("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    initial.current = snapshot(form);
    const check = () => setDirty(snapshot(form) !== initial.current);
    form.addEventListener("input", check);
    form.addEventListener("change", check);
    return () => {
      form.removeEventListener("input", check);
      form.removeEventListener("change", check);
    };
  }, []);

  const reset = useCallback(() => {
    formRef.current?.reset();
    setDirty(false);
  }, []);

  const markSaved = useCallback(() => {
    if (formRef.current) initial.current = snapshot(formRef.current);
    setDirty(false);
  }, []);

  const check = useCallback(() => {
    if (formRef.current) setDirty(snapshot(formRef.current) !== initial.current);
  }, []);

  return { formRef, dirty, reset, markSaved, check };
}
