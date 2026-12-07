import { useId } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/** Name, email, password and its confirmation, for a form that creates an account. */
export function NewAccountFields({ mismatch }: { mismatch: boolean }) {
  const id = useId();
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
        <Input id={`${id}-name`} name="name" autoComplete="name" required maxLength={100} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
        <Input id={`${id}-email`} name="email" type="email" autoComplete="email" required />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-password`}>Password</FieldLabel>
        <Input
          id={`${id}-password`}
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          aria-describedby={`${id}-hint`}
        />
        <FieldDescription id={`${id}-hint`}>At least 12 characters.</FieldDescription>
      </Field>
      <Field data-invalid={mismatch || undefined}>
        <FieldLabel htmlFor={`${id}-confirm`}>Confirm password</FieldLabel>
        <Input
          id={`${id}-confirm`}
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          aria-invalid={mismatch || undefined}
          aria-describedby={mismatch ? `${id}-mismatch` : undefined}
        />
        {mismatch && <FieldError id={`${id}-mismatch`}>The passwords do not match.</FieldError>}
      </Field>
    </>
  );
}

/** Reads the fields above from a submitted form. */
export function readNewAccount(form: FormData) {
  const password = String(form.get("password"));
  return {
    account: { name: String(form.get("name")), email: String(form.get("email")), password },
    matches: password === form.get("confirm"),
  };
}
