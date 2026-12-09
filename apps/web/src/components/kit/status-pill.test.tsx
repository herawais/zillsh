import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { StatusPill } from "./status-pill";

afterEach(cleanup);

const toneOf = (word: string) => {
  render(<StatusPill status={word} />);
  const pill = screen.getByText(word);
  cleanup();
  return pill.className.match(/text-status-(\w+)-text/)?.[1];
};

test("the Overview's problems: failures are critical, full disks and memory a warning", () => {
  expect(toneOf("Build failed")).toBe("critical");
  expect(toneOf("Bootstrap failed")).toBe("critical");
  expect(toneOf("Unreachable")).toBe("critical");
  expect(toneOf("Disk over 90 %")).toBe("warning");
  expect(toneOf("Memory over 90 %")).toBe("warning");
});

test("a word not listed is grey", () => {
  expect(toneOf("Something new")).toBe("neutral");
});
