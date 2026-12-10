import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { StatusPill, statusWords } from "./status-pill";

afterEach(cleanup);

const toneOf = (word: string) => {
  render(<StatusPill status={word} />);
  const pill = screen.getByText(word);
  cleanup();
  return pill.className.match(/text-status-(\w+)-text/)?.[1];
};

test("the Overview's problems: failures are critical, full disks and memory and overdue backups a warning", () => {
  expect(toneOf("Update failed")).toBe("critical");
  expect(toneOf("Instance failed")).toBe("critical");
  expect(toneOf("Bootstrap failed")).toBe("critical");
  expect(toneOf("Unreachable")).toBe("critical");
  expect(toneOf("Disk over 90 %")).toBe("warning");
  expect(toneOf("Memory over 90 %")).toBe("warning");
  expect(toneOf("Backup overdue")).toBe("warning");
});

test("a word not listed is grey", () => {
  expect(toneOf("Something new")).toBe("neutral");
});

test("an instance being created or updated is busy: a spinner and a warning", () => {
  for (const word of ["Creating", "Updating"]) {
    render(<StatusPill status={word} />);
    const pill = screen.getByText(word);
    expect(pill.className).toContain("text-status-warning-text");
    expect(pill.querySelector(".animate-spin")).not.toBeNull();
    cleanup();
  }
});

test("a settings file's versions: applying is busy, applied good, failed critical", () => {
  render(<StatusPill status={statusWords.settings.pending} />);
  const applying = screen.getByText("Applying");
  expect(applying.className).toContain("text-status-warning-text");
  expect(applying.querySelector(".animate-spin")).not.toBeNull();
  cleanup();
  expect(toneOf(statusWords.settings.applied)).toBe("good");
  expect(toneOf(statusWords.settings.failed)).toBe("critical");
});
