import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test } from "vitest";
import { InstanceDatabase } from "./instance-database";

// jsdom measures nothing; the charts only need these to exist.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

const MB = 1024 ** 2;
const database = {
  name: "zill_k3x9m2pa",
  role: "zill_k3x9m2pa",
  postgresVersion: "16.4",
  host: "local socket",
  port: 5432,
  connectCommand: "sudo -u zill_k3x9m2pa psql zill_k3x9m2pa",
  sizes: [
    { day: "2026-12-12", databaseBytes: 30 * MB, filestoreBytes: 2 * MB },
    { day: "2026-12-13", databaseBytes: 32 * MB, filestoreBytes: 3 * MB },
  ],
};

test("the size now, a 30-day chart of each, and how to connect, with the command to copy", () => {
  render(<InstanceDatabase database={database} hasDatabase shellHref="/teams/t1/instances/k3x9m2pa/shell" />);
  const size = screen.getByRole("region", { name: "Size" });
  expect(size.textContent).toContain("Database32 MB");
  expect(size.textContent).toContain("Filestore3 MB");
  expect(size.textContent).toContain("Read on Dec 13, 2026.");
  expect(screen.getByRole("figure", { name: "Database" })).toBeDefined();
  expect(screen.getByRole("figure", { name: "Filestore" })).toBeDefined();

  fireEvent.click(screen.getByRole("button", { name: "Show as a table" }));
  const rows = screen.getAllByRole("row").slice(1);
  expect(rows.map((row) => row.textContent)).toEqual(["Dec 13, 202632 MB3 MB", "Dec 12, 202630 MB2 MB"]);

  const connection = screen.getByRole("region", { name: "Connection" });
  expect(connection.textContent).toContain("Databasezill_k3x9m2pa");
  expect(connection.textContent).toContain("Postgres16.4");
  expect(connection.textContent).toContain("Hostlocal socket");
  expect(connection.textContent).toContain("Port5432");
  expect(screen.getByRole("textbox", { name: "Connect over SSH" })).toHaveProperty("value", database.connectCommand);
  expect(screen.getByRole("link", { name: "Shell tab" }).getAttribute("href")).toBe("/teams/t1/instances/k3x9m2pa/shell");
});

test("before the first reading, the size panel says when one comes; without a shell, no link to it", () => {
  render(<InstanceDatabase database={{ ...database, postgresVersion: null, sizes: [] }} hasDatabase shellHref={null} />);
  expect(screen.getByRole("region", { name: "Size" }).textContent).toContain(
    "No reading yet. Zillsh reads the database's and the filestore's sizes once a day.",
  );
  expect(screen.queryByRole("figure")).toBeNull();
  expect(screen.queryByRole("button", { name: "Show as a table" })).toBeNull();
  expect(screen.getByRole("region", { name: "Connection" }).textContent).toContain("PostgresNot known yet");
  expect(screen.queryByRole("link", { name: "Shell tab" })).toBeNull();
});

test("before the first update there is no database to read", () => {
  render(<InstanceDatabase database={{ ...database, sizes: [] }} hasDatabase={false} shellHref={null} />);
  expect(screen.getByRole("region", { name: "Size" }).textContent).toContain("No database yet");
});

test("in the cluster the command is kubectl's; without sizes there is no such panel", () => {
  const connectCommand = "kubectl -n odoo exec -it service/postgres-rw -- psql zill_k3x9m2pa";
  render(
    <InstanceDatabase database={{ ...database, sizes: [], host: "postgres-rw", connectCommand }} hasDatabase sizes={false} cluster shellHref={null} />,
  );
  expect(screen.queryByRole("region", { name: "Size" })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Connect with kubectl" })).toHaveProperty("value", connectCommand);
  expect(document.body.textContent).not.toMatch(/SSH|management user|local socket/);
});
