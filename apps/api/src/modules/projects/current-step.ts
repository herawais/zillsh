const TAIL = 64 * 1024;
// Ansible's task header: "TASK [role : Task name] ***", or "TASK [Task name] ***".
const TASK = /^TASK \[(?:[\w-]+ : )?(.+?)\]/gm;

/** The name of the latest playbook task in a run's log, read from its last 64 KB. */
export function currentStepOf(log: string): string | null {
  let step: string | null = null;
  for (const match of log.slice(-TAIL).matchAll(TASK)) step = match[1];
  return step;
}
