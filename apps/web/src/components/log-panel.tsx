"use client";

import { useEffect, useRef } from "react";

/** A log in a monospace panel that follows new lines, unless the reader scrolled up. */
export function LogPanel({
  log,
  label,
  empty = "Waiting for output…",
}: {
  log: string;
  label: string;
  /** Shown while there is no log. */
  empty?: string;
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
      className="max-h-96 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap"
    >
      {log || empty}
    </pre>
  );
}
