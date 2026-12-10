// Why a failed run failed, in a sentence a page can show beside what it was
// applying: the message of the playbook task that stopped it, as Ansible's
// default output prints it, or Zillsh's own line when no playbook ran.

/** Longer messages are cut: Odoo's last 40 log lines are the longest kind. */
export const MAX_ERROR_LENGTH = 8000;

const FATAL = /^fatal: \[[^\]]*\]: (?:FAILED|UNREACHABLE)! => (.*)$/;
const ZILLSH = [
  'Zillsh could not run the playbook: ',
  'Zillsh: ',
  'Interrupted: ',
  'Stopped: ',
  'Could not start ansible-playbook',
  'Could not queue the job',
];

function messageOf(result: unknown): string | null {
  const { msg } = (result ?? {}) as { msg?: unknown };
  if (typeof msg === 'string' && msg) return msg;
  if (Array.isArray(msg) && msg.every((line) => typeof line === 'string'))
    return msg.join('\n');
  return null;
}

/** The last failure's message in a run's log, or a pointer to the log. */
export function runError(log: string): string {
  const lines = log.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const fatal = FATAL.exec(lines[i]);
    if (fatal) {
      // One line of JSON by default; pretty-printed, it spans the next lines.
      for (let end = i; end < Math.min(lines.length, i + 400); end++) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(
            [fatal[1], ...lines.slice(i + 1, end + 1)].join('\n'),
          );
        } catch {
          continue;
        }
        const message = messageOf(parsed);
        if (message) return message.slice(0, MAX_ERROR_LENGTH);
        break;
      }
      continue;
    }
    if (ZILLSH.some((start) => lines[i].startsWith(start)))
      return lines[i].slice(0, MAX_ERROR_LENGTH);
  }
  return 'The run failed: see its log';
}
