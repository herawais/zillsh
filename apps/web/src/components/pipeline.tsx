"use client";

import { useState } from "react";
import { BranchMenu, type Notice } from "@/components/branch-menu";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { statusWords } from "@/components/kit/status-pill";
import { PipelineCard } from "@/components/pipeline-card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { pipelineColumns, type PipelineBranch } from "@/lib/pipeline";
import type { Role } from "@/lib/roles";

const statuses = [
  statusWords.build.queued,
  statusWords.build.running,
  statusWords.instance.running,
  statusWords.instance.failed,
  statusWords.instance.removing,
];

/**
 * The project's Pipeline tab: one column per stage, a card per branch. Search
 * narrows the cards by branch name, Status by what their pill says. It shows
 * every branch at once: the pipeline is not paginated.
 */
export function Pipeline({
  teamId,
  projectId,
  branches,
  role,
}: {
  teamId: string;
  projectId: string;
  branches: PipelineBranch[];
  role: Role;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  // Here rather than in a card: a stage change moves the card to another column.
  const [notice, setNotice] = useState<Notice | null>(null);

  const needle = query.trim().toLowerCase();
  const shown = branches.filter(
    (branch) => (status === "all" || branch.status === status) && branch.name.toLowerCase().includes(needle),
  );
  const production = branches.find((branch) => branch.stage === "production")?.name ?? null;

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search branches", value: query, onChange: setQuery }}
        filters={
          <NativeSelect aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <NativeSelectOption value="all">All statuses</NativeSelectOption>
            {statuses.map((word) => (
              <NativeSelectOption key={word} value={word}>
                {word}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        }
        count={`${shown.length} ${shown.length === 1 ? "branch" : "branches"}`}
      />
      {notice && (
        <p role={notice.tone} className={notice.tone === "alert" ? "text-destructive" : "text-muted-foreground"}>
          {notice.text}
        </p>
      )}
      {branches.length === 0 ? (
        <div className="rounded-xl border bg-card px-4 py-10 text-center text-muted-foreground">
          No branches yet. Deploy one with &ldquo;Deploy a branch&rdquo;, or push to the repository.
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] items-start gap-5">
          {pipelineColumns.map((column) => {
            const cards = shown.filter((branch) => branch.stage === column.stage);
            return (
              <section key={column.stage} aria-label={column.label} className="flex flex-col gap-3">
                <div className="flex flex-col gap-0.5 px-0.5">
                  <h2 className="flex items-center gap-2 text-[15px] font-semibold">
                    {column.label}
                    <span className="font-medium text-muted-foreground">{cards.length}</span>
                  </h2>
                  <p className="text-xs text-muted-foreground">{column.description}</p>
                </div>
                {cards.length === 0 ? (
                  <p className="rounded-xl border border-dashed px-4 py-6 text-center text-[13px] text-muted-foreground">
                    {shown.length < branches.length ? "None match" : `No ${column.label.toLowerCase()} branch`}
                  </p>
                ) : (
                  cards.map((branch) => (
                    <PipelineCard
                      key={branch.name}
                      branch={branch}
                      menu={
                        <BranchMenu
                          teamId={teamId}
                          projectId={projectId}
                          branch={branch.name}
                          stage={branch.stage}
                          role={role}
                          production={production}
                          onNotice={setNotice}
                        />
                      }
                    />
                  ))
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
