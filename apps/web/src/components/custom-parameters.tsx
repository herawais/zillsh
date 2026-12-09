"use client";

import { Lock, Plus, X } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useHydrated } from "@/hooks/use-hydrated";
import { managedOptions, type Parameter } from "@/lib/instance-settings";

/** A row being edited; `key` keeps its inputs while rows above it come and go. */
export type ParameterRow = Parameter & { key: number };

/** Option names whose values are credentials: typed into a password field, never shown in clear. */
export const isSecretOption = (name: string) => /pass|secret|token|key/.test(name);

/**
 * The odoo.conf options the form has no field for, as name and value rows, with
 * add and remove. `locked` rows are shown but not editable: the `smtp_*` options
 * kept from production on a stage that catches mail, which must be sent back
 * unchanged. `errorsOf` gives a row's problems by its name: the API's, and the
 * form's own (`problems`, by row). A line under the table says which names are
 * refused.
 */
export function CustomParameters({
  rows,
  onChange,
  locked = [],
  problems = [],
  errorsOf,
  catchesMail,
}: {
  rows: ParameterRow[];
  onChange(rows: ParameterRow[]): void;
  locked?: Parameter[];
  problems?: (string | null)[];
  errorsOf(name: string): string[];
  catchesMail: boolean;
}) {
  const id = useId();
  const hydrated = useHydrated();

  const update = (key: number, change: Partial<Parameter>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const add = () => onChange([...rows, { key: Math.max(0, ...rows.map((row) => row.key)) + 1, name: "", value: "" }]);
  const remove = (key: number) => onChange(rows.filter((row) => row.key !== key));

  return (
    <div role="group" aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <span id={`${id}-title`} className="text-sm font-medium">
        Custom parameters
      </span>
      <p className="text-sm text-muted-foreground">Any other odoo.conf option, by its name there.</p>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-[40%] px-3">Name</TableHead>
              <TableHead className="px-3">Value</TableHead>
              <TableHead className="w-10 px-1">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && locked.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={3} className="px-3 py-3 text-muted-foreground">
                  No custom parameters.
                </TableCell>
              </TableRow>
            )}
            {locked.map((parameter) => (
              <LockedRow key={parameter.name} parameter={parameter} errors={errorsOf(parameter.name)} />
            ))}
            {rows.map((row, index) => {
              const n = index + 1;
              const errors = [problems[index], ...errorsOf(row.name.trim())].filter((e): e is string => !!e);
              const errorId = `${id}-${row.key}-error`;
              return (
                <ParameterLine key={row.key} errors={errors} errorId={errorId}>
                  <TableCell className="px-3 py-2 align-top">
                    <Input
                      aria-label={`Parameter ${n} name`}
                      name="parameterName"
                      value={row.name}
                      onChange={(event) => update(row.key, { name: event.target.value })}
                      className="font-mono"
                      autoComplete="off"
                      spellCheck={false}
                      pattern="[a-z][a-z0-9_]*"
                      title="Lowercase letters, digits and _, starting with a letter"
                      aria-invalid={errors.length > 0 || undefined}
                      aria-describedby={errors.length > 0 ? errorId : undefined}
                    />
                  </TableCell>
                  <TableCell className="px-3 py-2 align-top">
                    <Input
                      aria-label={`Parameter ${n} value`}
                      name="parameterValue"
                      type={isSecretOption(row.name) ? "password" : "text"}
                      value={row.value}
                      onChange={(event) => update(row.key, { value: event.target.value })}
                      className="font-mono"
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={errors.length > 0 || undefined}
                      aria-describedby={errors.length > 0 ? errorId : undefined}
                    />
                  </TableCell>
                  <TableCell className="px-1 py-2 align-top">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-lg"
                      aria-label={`Remove parameter ${n}`}
                      title="Remove this parameter"
                      onClick={() => remove(row.key)}
                    >
                      <X aria-hidden />
                    </Button>
                  </TableCell>
                </ParameterLine>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <Button type="button" variant="outline" className="h-9 self-start px-3.5 font-semibold" disabled={!hydrated} onClick={add}>
        <Plus aria-hidden />
        Add parameter
      </Button>
      <p className="text-sm text-muted-foreground">
        Refused, as Zillsh sets them itself: <span className="font-mono text-[13px]">{managedOptions.join(", ")}</span>
        {catchesMail && (
          <>
            ; and <span className="font-mono text-[13px]">smtp_*</span>, as this stage catches its mail: set them while
            the branch is production
          </>
        )}
        .
      </p>
    </div>
  );
}

/** Custom parameters to read, without inputs: for those who may not change them, and while a change applies. */
export function ParameterValues({ parameters }: { parameters: Parameter[] }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <span id={`${id}-title`} className="text-sm font-medium">
        Custom parameters
      </span>
      {parameters.length === 0 ? (
        <p className="text-sm text-muted-foreground">None.</p>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[40%] px-3">Name</TableHead>
                <TableHead className="px-3">Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {parameters.map(({ name, value }) => (
                <TableRow key={name} className="hover:bg-transparent">
                  <TableCell className="px-3 py-2 font-mono text-[13px]">{name}</TableCell>
                  <TableCell className="px-3 py-2 font-mono text-[13px] whitespace-normal break-all">
                    {isSecretOption(name) ? "••••••••" : value}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

/** A row, then its errors on a line of their own under it. */
function ParameterLine({ errors, errorId, children }: { errors: string[]; errorId: string; children: React.ReactNode }) {
  return (
    <>
      <TableRow className={errors.length > 0 ? "border-b-0 hover:bg-transparent" : "hover:bg-transparent"}>
        {children}
      </TableRow>
      {errors.length > 0 && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={3} className="px-3 pt-0 pb-2 whitespace-normal">
            <FieldError id={errorId} errors={errors.map((message) => ({ message }))} />
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/** An `smtp_*` option kept from production: shown, and sent back unchanged. */
function LockedRow({ parameter, errors }: { parameter: Parameter; errors: string[] }) {
  return (
    <>
      <TableRow className="hover:bg-transparent">
        <TableCell className="px-3 py-2 font-mono text-[13px]">{parameter.name}</TableCell>
        <TableCell className="px-3 py-2 font-mono text-[13px] whitespace-normal break-all">
          {isSecretOption(parameter.name) ? "••••••••" : parameter.value}
        </TableCell>
        <TableCell className="px-1 py-2">
          <span title="Kept from production: it applies again there" className="flex size-9 items-center justify-center">
            <Lock aria-hidden className="size-4 text-muted-foreground" />
            <span className="sr-only">Kept from production: it applies again there</span>
          </span>
        </TableCell>
      </TableRow>
      {errors.length > 0 && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={3} className="px-3 pt-0 pb-2 whitespace-normal">
            <FieldError errors={errors.map((message) => ({ message }))} />
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
