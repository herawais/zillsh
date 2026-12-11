"use client";

import { useEffect, useState } from "react";
import { LogPanel } from "@/components/log-panel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";

const EVERY = 2000;

/**
 * The instance's Odoo log: its last 200 lines, newest at the bottom, asked anew
 * every 2 seconds while the tab is shown (open decision 22: poll, no stream).
 */
export function InstanceLog({ teamId, instanceId }: { teamId: string; instanceId: string }) {
  const [lines, setLines] = useState<string[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      const started = Date.now();
      // One request at a time: the next starts 2 seconds after this one did, or when it answers.
      const result = await api
        .GET("/teams/{teamId}/instances/{instanceId}/log", {
          params: { path: { teamId, instanceId }, query: { lines: 200 } },
        })
        .catch(() => undefined);
      if (stopped) return;
      if (result?.data) {
        setLines(result.data.lines);
        setError(undefined);
      } else {
        setError(result ? apiErrorMessage(result.error) : "The dashboard cannot be reached.");
      }
      timer = setTimeout(poll, Math.max(0, EVERY - (Date.now() - started)));
    }
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [teamId, instanceId]);

  return (
    // The log fills the content's height under the tabs.
    <div className="flex flex-1 flex-col gap-3 py-6">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <LogPanel
        log={(lines ?? []).join("\n")}
        label="Odoo log"
        empty={lines ? "The log is empty." : "Loading the log…"}
        fill
      />
    </div>
  );
}
