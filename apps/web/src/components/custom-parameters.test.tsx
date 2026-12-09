import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { CustomParameters, ParameterValues, type ParameterRow } from "./custom-parameters";

afterEach(cleanup);

function Table({
  initial,
  errors = {},
  catchesMail = false,
  locked,
}: {
  initial: ParameterRow[];
  errors?: Record<string, string[]>;
  catchesMail?: boolean;
  locked?: { name: string; value: string }[];
}) {
  const [rows, setRows] = useState(initial);
  return (
    <>
      <CustomParameters
        rows={rows}
        onChange={setRows}
        locked={locked}
        errorsOf={(name) => errors[name] ?? []}
        catchesMail={catchesMail}
      />
      <output data-testid="rows">{JSON.stringify(rows.map(({ name, value }) => [name, value]))}</output>
    </>
  );
}

const rows = () => JSON.parse(screen.getByTestId("rows").textContent!);
const name = (n: number) => screen.getByRole("textbox", { name: `Parameter ${n} name` }) as HTMLInputElement;
const value = (n: number) => screen.getByLabelText(`Parameter ${n} value`) as HTMLInputElement;

test("rows are added, edited and removed; the rest keep their values", () => {
  render(<Table initial={[{ key: 1, name: "db_maxconn", value: "32" }]} />);
  expect(screen.getByRole("group", { name: "Custom parameters" })).toBeDefined();
  expect(name(1).value).toBe("db_maxconn");

  fireEvent.click(screen.getByRole("button", { name: "Add parameter" }));
  fireEvent.change(name(2), { target: { value: "limit_request" } });
  fireEvent.change(value(2), { target: { value: "8192" } });
  expect(rows()).toEqual([
    ["db_maxconn", "32"],
    ["limit_request", "8192"],
  ]);

  fireEvent.click(screen.getByRole("button", { name: "Remove parameter 1" }));
  expect(rows()).toEqual([["limit_request", "8192"]]);
  expect(name(1).value).toBe("limit_request");

  fireEvent.click(screen.getByRole("button", { name: "Remove parameter 1" }));
  expect(screen.getByText("No custom parameters.")).toBeDefined();
});

test("a row's errors show under it, by its name, and mark its inputs", () => {
  render(
    <Table
      initial={[
        { key: 1, name: "db_name", value: "x" },
        { key: 2, name: "db_maxconn", value: "32" },
      ]}
      errors={{ db_name: ["db_name is set by Zillsh"] }}
    />,
  );
  const error = screen.getByRole("alert");
  expect(error.textContent).toBe("db_name is set by Zillsh");
  expect(name(1).getAttribute("aria-invalid")).toBe("true");
  expect(name(1).getAttribute("aria-describedby")).toBe(error.id);
  expect(name(2).getAttribute("aria-invalid")).toBeNull();
});

test("the line under the table says which names are refused, smtp_* too where mail is caught", () => {
  const { unmount } = render(<Table initial={[]} />);
  const refused = screen.getByText(/^Refused, as Zillsh sets them itself/);
  expect(refused.textContent).toContain("db_name");
  expect(refused.textContent).toContain("admin_passwd");
  expect(refused.textContent).not.toContain("smtp_*");
  unmount();
  render(<Table initial={[]} catchesMail />);
  expect(screen.getByText(/^Refused, as Zillsh sets them itself/).textContent).toContain(
    "smtp_*, as this stage catches its mail",
  );
});

test("credentials are typed into a password field, and locked rows are shown without inputs", () => {
  render(
    <Table
      initial={[{ key: 1, name: "smtp_password", value: "hunter2" }]}
      locked={[{ name: "smtp_user", value: "mailer" }]}
    />,
  );
  expect(value(1).type).toBe("password");
  fireEvent.change(name(1), { target: { value: "db_maxconn" } });
  expect(value(1).type).toBe("text");
  // A locked row: its name and value as text, with no remove button.
  const locked = screen.getByText("smtp_user").closest("tr")!;
  expect(within(locked).getByText("mailer")).toBeDefined();
  expect(within(locked).queryByRole("textbox")).toBeNull();
  expect(within(locked).queryByRole("button")).toBeNull();
  expect(screen.getAllByRole("button", { name: /^Remove parameter/ })).toHaveLength(1);
});

test("to read: a table of names and values, or none", () => {
  const { unmount } = render(<ParameterValues parameters={[{ name: "db_maxconn", value: "32" }, { name: "smtp_password", value: "hunter2" }]} />);
  expect(screen.getByText("db_maxconn").nextElementSibling!.textContent).toBe("32");
  expect(screen.getByText("smtp_password").nextElementSibling!.textContent).toBe("••••••••");
  expect(screen.queryByRole("textbox")).toBeNull();
  unmount();
  render(<ParameterValues parameters={[]} />);
  expect(screen.getByText("None.")).toBeDefined();
});
