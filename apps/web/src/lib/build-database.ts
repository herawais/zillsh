// What a build did to its instance's database, read from its log: the API does not
// return the deploy's result (playbook-contract.md, instance_deploy's `database`),
// so this follows the deploy's task names in Ansible's output, and T-026's line
// for a staging branch that could not be copied.

export type DatabaseOutcome =
  | { action: "fresh"; why?: string }
  | { action: "kept" }
  | { action: "copied"; from: string };

const createTask = /^TASK \[(?:[^\]]*? : )?Create the instance's database, empty\]/;
const copyTask = /^TASK \[(?:[^\]]*? : )?Copy the database and files of instance (\S+)\]/;
// "Zill:" in the logs of builds that ran before the product became Zillsh.
const notCopied = /^Zill(?:sh)?: building staging with a fresh database: (.+?)\.?$/m;

/** The first task matching `name`, and its result once Ansible printed it. */
function task(lines: string[], name: RegExp) {
  const start = lines.findIndex((line) => name.test(line));
  if (start < 0) return undefined;
  const match = lines[start].match(name)!;
  for (const line of lines.slice(start + 1)) {
    if (/^(TASK|PLAY|RUNNING HANDLER) \[/.test(line)) break;
    const result = line.match(/^(changed|ok|skipping|included|fatal|failed):/)?.[1];
    if (result) return { match, result };
  }
  return { match, result: undefined };
}

/** Fresh, kept or copied, or null while the log does not say yet. */
export function databaseOutcome(log: string): DatabaseOutcome | null {
  const lines = log.split("\n");
  const copy = task(lines, copyTask);
  if (copy?.result === "included") return { action: "copied", from: copy.match[1] };
  const create = task(lines, createTask);
  if (create?.result === "changed") {
    const why = log.match(notCopied)?.[1];
    return why ? { action: "fresh", why } : { action: "fresh" };
  }
  if (create?.result === "skipping") return { action: "kept" };
  return null;
}
