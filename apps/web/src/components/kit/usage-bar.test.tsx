import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { formatPercent, UsageBar } from "./usage-bar";

afterEach(cleanup);

test("a reading: the bar is filled to its share, which it says in words, with the detail on hover", () => {
  render(<UsageBar label="RAM" percent={9.33} detail="191 MB of 2 GB" />);
  const meter = screen.getByRole("meter", { name: "RAM" });
  expect(meter.getAttribute("aria-valuenow")).toBe("9.33");
  expect(meter.getAttribute("aria-valuetext")).toBe("9.3 %, 191 MB of 2 GB");
  expect((meter.firstElementChild as HTMLElement).style.width).toBe("9.33%");
  // The data color, not the green primary, which reads as "fine" (the owner, 2026-12-14).
  expect((meter.firstElementChild as HTMLElement).className).toContain("bg-chart-1");
  expect((meter.firstElementChild as HTMLElement).className).not.toContain("bg-primary");
  expect(document.querySelector("[data-usage-bar]")!.getAttribute("title")).toBe("191 MB of 2 GB");
  expect(screen.getByText("9.3 %")).toBeDefined();
});

test("no reading yet: an empty bar and a dash", () => {
  render(<UsageBar label="CPU" percent={null} />);
  const meter = screen.getByRole("meter", { name: "CPU" });
  expect(meter.childElementCount).toBe(0);
  expect(meter.getAttribute("aria-valuetext")).toBe("No reading");
  expect(screen.getByText("–")).toBeDefined();
});

test("a share over 100 % fills the bar and no more; compact keeps the name, which the caller shows", () => {
  render(<UsageBar label="CPU" percent={140} compact />);
  const meter = screen.getByRole("meter", { name: "CPU" });
  expect((meter.firstElementChild as HTMLElement).style.width).toBe("100%");
  expect(screen.getByText("140 %")).toBeDefined();
  expect(screen.queryByText("CPU")).toBeNull();
});

test("shares in words: a decimal below 10, whole numbers from 10", () => {
  expect(formatPercent(0)).toBe("0 %");
  expect(formatPercent(0.44)).toBe("0.4 %");
  expect(formatPercent(12.5)).toBe("13 %");
  expect(formatPercent(-3)).toBe("0 %");
});
