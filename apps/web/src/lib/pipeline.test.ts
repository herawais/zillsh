import { expect, test } from "vitest";
import type { components } from "@/lib/api/schema";
import { pipelineBranch } from "./pipeline";

type Branch = components["schemas"]["BranchDto"];
type Build = components["schemas"]["BuildDto"];
type Instance = components["schemas"]["InstanceDto"];

const now = Date.parse("2026-12-08T12:00:00Z");
const base = "/teams/t1/projects/p1";

const instance: Instance = {
  id: "k3x9m2pa",
  hostname: "main-acme.zill.test",
  url: "http://main-acme.zill.test",
  status: "running",
  serverId: "s1",
  memoryUsed: null,
  memoryLimit: 2147483648,
  lastBackupAt: null,
};
const build: Build = {
  id: "b1",
  branch: "main",
  commit: "c52a0f3e9a1b",
  commitMessage: "Release 2026.12",
  trigger: "push",
  status: "success",
  runId: "r1",
  createdAt: "2026-12-06T11:50:00Z",
  startedAt: "2026-12-06T11:58:58Z",
  finishedAt: "2026-12-06T12:00:00Z",
  database: "kept",
  currentStep: null,
};
const branch = (overrides: Partial<Branch> = {}): Branch => ({
  name: "main",
  stage: "development",
  instance,
  latestBuild: build,
  ...overrides,
});

test("a running instance says when it was deployed and how long it took, and opens Odoo", () => {
  const card = pipelineBranch(branch(), base, now);
  expect(card.status).toBe("Running");
  expect(card.href).toBe(`${base}/instances/k3x9m2pa`);
  expect(card.commit).toEqual({ sha: "c52a0f3", message: "Release 2026.12" });
  expect(card.outcome).toBe("Deployed 2 d ago · 1m 02s");
  expect(card.odooUrl).toBe("http://main-acme.zill.test");
  expect(card.logHref).toBeNull();
  expect(card.building).toBeNull();
  expect(card.memory).toBeNull(); // only production shows its memory
});

test("a running build is Building with its current step, and links its log", () => {
  const running = { ...build, status: "running" as const, finishedAt: null, currentStep: "Install the Python packages" };
  const card = pipelineBranch(branch({ instance: { ...instance, status: "deploying" }, latestBuild: running }), base, now);
  expect(card.status).toBe("Building");
  expect(card.building).toEqual({ step: "Install the Python packages" });
  expect(card.outcome).toBeNull();
  expect(card.odooUrl).toBeNull();
  expect(card.logHref).toBe(`${base}/builds/b1`);
});

test("a queued build is Queued, even while the instance still runs", () => {
  const card = pipelineBranch(branch({ latestBuild: { ...build, status: "queued", startedAt: null, finishedAt: null } }), base, now);
  expect(card.status).toBe("Queued");
  expect(card.queued).toBe(true);
  expect(card.odooUrl).toBeNull();
});

test("a failed build says when, and links its log", () => {
  const card = pipelineBranch(
    branch({ instance: { ...instance, status: "failed" }, latestBuild: { ...build, status: "failed", database: null } }),
    base,
    now,
  );
  expect(card.status).toBe("Failed");
  expect(card.outcome).toBe("Failed 2 d ago · 1m 02s");
  expect(card.logHref).toBe(`${base}/builds/b1`);
});

test("a staging build that copied production says so", () => {
  const card = pipelineBranch(
    branch({ stage: "staging", latestBuild: { ...build, database: "copied", finishedAt: "2026-12-08T11:40:00Z" } }),
    base,
    now,
  );
  expect(card.copied).toBe("Copied from production 20 min ago");
});

test("production adds its memory of the limit and its last backup", () => {
  const card = pipelineBranch(
    branch({
      stage: "production",
      instance: { ...instance, memoryUsed: 612 * 1024 * 1024, lastBackupAt: "2026-12-08T10:00:00Z" },
    }),
    base,
    now,
  );
  expect(card.memory).toBe("612 MB of 2 GB");
  expect(card.lastBackup).toBe("2 h ago");

  const fresh = pipelineBranch(branch({ stage: "production" }), base, now);
  expect(fresh.memory).toBe("No reading yet");
  expect(fresh.lastBackup).toBe("None yet");
});

test("a branch whose instance is being removed says so, and has nothing to open", () => {
  const card = pipelineBranch(branch({ instance: { ...instance, status: "removing" } }), base, now);
  expect(card.status).toBe("Removing");
  expect(card.outcome).toBe("Being removed");
  expect(card.odooUrl).toBeNull();
  expect(card.logHref).toBeNull();
});
