"use client";

import { useId } from "react";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { components } from "@/lib/api/schema";

export type Upgrade = components["schemas"]["UpdateNowDto"]["upgrade"];

/** What the choice holds: the mode, and the module names as typed. */
export type UpgradeValue = { mode: "none" | "list" | "all"; modules: string };

const MODULE = /^[A-Za-z0-9_]+$/;

/**
 * The API's `upgrade` from the choice: `none`, `all`, or the modules typed,
 * separated by commas or spaces, each once. A name Odoo can't have, or no name
 * at all, is an error to show under the field.
 */
export function upgradeOf(value: UpgradeValue): { upgrade: Upgrade } | { error: string } {
  if (value.mode !== "list") return { upgrade: value.mode };
  const names = [...new Set(value.modules.split(/[\s,]+/).filter(Boolean))];
  if (names.length === 0) return { error: "Name at least one module, such as sale_custom." };
  const wrong = names.find((name) => !MODULE.test(name));
  if (wrong) return { error: `${wrong} isn't a module name: letters, digits and _ only.` };
  return { upgrade: names };
}

/** The words for an update's upgrade, as its row and page show it. */
export function upgradeWords(upgrade: Upgrade): string {
  if (upgrade === "none") return "None";
  if (upgrade === "all") return "All modules";
  return upgrade.join(", ");
}

/**
 * Which modules an update upgrades: none (it only restarts Odoo), these (a
 * text field of comma-separated names) or all. Updates never install a module.
 */
export function UpgradeChoice({
  value,
  onChange,
  error,
}: {
  value: UpgradeValue;
  onChange(value: UpgradeValue): void;
  /** Shown under the module names. */
  error?: string;
}) {
  const id = useId();
  const option = (mode: UpgradeValue["mode"], title: string, description: string) => (
    <FieldLabel htmlFor={`${id}-${mode}`}>
      <Field orientation="horizontal">
        <RadioGroupItem id={`${id}-${mode}`} value={mode} />
        <FieldContent>
          <FieldTitle>{title}</FieldTitle>
          <FieldDescription>{description}</FieldDescription>
        </FieldContent>
      </Field>
    </FieldLabel>
  );

  return (
    <div className="grid gap-3">
      <RadioGroup
        aria-label="Module upgrade"
        value={value.mode}
        onValueChange={(mode) => onChange({ ...value, mode: mode as UpgradeValue["mode"] })}
      >
        {option("none", "Don't upgrade modules", "Odoo restarts with the new code; the database is left as it is.")}
        {option("list", "Upgrade these modules", "Runs Odoo's upgrade of the modules you name, if installed.")}
        {option("all", "Upgrade all modules", "Runs Odoo's upgrade of every installed module. It takes longer.")}
      </RadioGroup>
      {value.mode === "list" && (
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor={`${id}-modules`}>Modules to upgrade</FieldLabel>
          <Input
            id={`${id}-modules`}
            autoComplete="off"
            spellCheck={false}
            placeholder="sale_custom, website_theme"
            className="font-mono"
            value={value.modules}
            onChange={(event) => onChange({ ...value, modules: event.target.value })}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-modules-hint${error ? ` ${id}-modules-error` : ""}`}
          />
          <FieldDescription id={`${id}-modules-hint`}>
            Technical names, separated by commas. Modules that aren&apos;t installed are skipped.
          </FieldDescription>
          {error && <FieldError id={`${id}-modules-error`}>{error}</FieldError>}
        </Field>
      )}
    </div>
  );
}
