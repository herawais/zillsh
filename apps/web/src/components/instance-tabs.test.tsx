import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { InstanceTabs } from "./instance-tabs";

const { shellClosed } = vi.hoisted(() => ({ shellClosed: vi.fn() }));

// The tabs' contents have tests of their own.
vi.mock("@/components/instance-log", () => ({ InstanceLog: () => <p>The log</p> }));
vi.mock("@/components/instance-mail", () => ({ InstanceMail: () => <p>The mail</p> }));
vi.mock("@/components/instance-shell", () => ({
  InstanceShell: function Shell() {
    useEffect(() => shellClosed, []);
    return <p>The shell</p>;
  },
}));
vi.mock("@/components/metrics", () => ({ InstanceMetrics: () => <p>The metrics</p> }));

afterEach(cleanup);

const tabNames = () => screen.getAllByRole("tab").map((tab) => tab.textContent);

test.each([
  ["development", "developer", ["Log", "Mail", "Shell", "Metrics", "Backups"]],
  ["staging", "developer", ["Log", "Mail", "Shell", "Metrics", "Backups"]],
  ["production", "developer", ["Log", "Metrics", "Backups"]],
  ["production", "admin", ["Log", "Shell", "Metrics", "Backups"]],
  ["production", "owner", ["Log", "Shell", "Metrics", "Backups"]],
] as const)("on %s, %s sees %j", (stage, role, expected) => {
  render(<InstanceTabs teamId="t1" instanceId="k3x9m2pa" stage={stage} role={role} backups={null} />);
  expect(tabNames()).toEqual(expected);
});

test("opens on the log, and only the open tab is mounted: leaving the shell closes it", () => {
  render(
    <InstanceTabs teamId="t1" instanceId="k3x9m2pa" stage="development" role="owner" backups={<p>The backups</p>} />,
  );
  expect(screen.getByText("The log")).toBeDefined();
  expect(screen.queryByText("The shell")).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "Shell" }));
  expect(screen.getByText("The shell")).toBeDefined();
  expect(screen.queryByText("The log")).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "Metrics" }));
  expect(screen.getByText("The metrics")).toBeDefined();
  expect(screen.queryByText("The shell")).toBeNull();
  expect(shellClosed).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("tab", { name: "Backups" }));
  expect(screen.getByText("The backups")).toBeDefined();
});
