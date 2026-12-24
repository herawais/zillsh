import { expect, test } from "vitest";
import { duration, formatBytes, formatCores, formatDay, formatMoment, timeAgo } from "./format";

const now = Date.parse("2026-12-08T12:00:00Z");

test("timeAgo counts minutes, hours, then days", () => {
  expect(timeAgo("2026-12-08T11:59:30Z", now)).toBe("just now");
  expect(timeAgo("2026-12-08T11:48:00Z", now)).toBe("12 min ago");
  expect(timeAgo("2026-12-08T09:00:00Z", now)).toBe("3 h ago");
  expect(timeAgo("2026-12-06T11:00:00Z", now)).toBe("2 d ago");
  // A clock a little ahead of the server's never says "in the future".
  expect(timeAgo("2026-12-08T12:00:05Z", now)).toBe("just now");
});

test("duration shows seconds, then minutes and seconds, then hours and minutes", () => {
  expect(duration("2026-12-08T12:00:00Z", "2026-12-08T12:00:45Z")).toBe("45s");
  expect(duration("2026-12-08T12:00:00Z", "2026-12-08T12:04:12Z")).toBe("4m 12s");
  expect(duration("2026-12-08T12:00:00Z", "2026-12-08T12:01:02Z")).toBe("1m 02s");
  expect(duration("2026-12-08T12:00:00Z", "2026-12-08T13:03:00Z")).toBe("1h 03m");
});

test("formatBytes uses binary units, with one decimal from gigabytes", () => {
  expect(formatBytes(512)).toBe("512 B");
  expect(formatBytes(612 * 1024 * 1024)).toBe("612 MB");
  expect(formatBytes(2147483648)).toBe("2 GB");
  expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5 GB");
});

test("formatMoment is in UTC and says so", () => {
  expect(formatMoment("2026-12-08T14:14:00Z")).toBe("Dec 8, 2026, 2:14 PM UTC");
});

test("formatDay is the day in UTC", () => {
  expect(formatDay("2027-03-12T23:30:00Z")).toBe("Mar 12, 2027");
  expect(formatDay("2027-03-12T00:30:00+02:00")).toBe("Mar 11, 2027");
});

test("formatCores gives small values enough digits to tell them apart", () => {
  expect([1.5, 0.3, 0.1].map(formatCores)).toEqual(["1.50", "0.30", "0.10"]);
  expect([0.075, 0.012].map(formatCores)).toEqual(["0.075", "0.012"]);
  // The axis of a chart up to 0.01 cores.
  expect([0, 0.0025, 0.005, 0.0075, 0.01].map(formatCores)).toEqual(["0", "0.0025", "0.0050", "0.0075", "0.010"]);
});
