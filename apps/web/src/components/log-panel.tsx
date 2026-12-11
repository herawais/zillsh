"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * A log in a monospace panel (Mono 12 on Rail) that follows new lines, unless the
 * reader scrolled up. With `fill`, it takes the rest of the content's height, in
 * a column of flex parents, and scrolls inside.
 */
export function LogPanel({
  log,
  label,
  empty = "Waiting for output…",
  fill = false,
}: {
  log: string;
  label: string;
  /** Shown while there is no log. */
  empty?: string;
  fill?: boolean;
}) {
  const panel = useRef<HTMLPreElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    if (panel.current && follow.current) panel.current.scrollTop = panel.current.scrollHeight;
  }, [log]);

  return (
    <pre
      ref={panel}
      tabIndex={0}
      aria-label={label}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        follow.current = scrollHeight - scrollTop - clientHeight < 24;
      }}
      className={cn(
        "overflow-auto rounded-lg border bg-rail p-3 font-mono text-mono whitespace-pre-wrap",
        fill ? "min-h-80 flex-1 basis-0" : "max-h-96",
      )}
    >
      {log || empty}
    </pre>
  );
}
