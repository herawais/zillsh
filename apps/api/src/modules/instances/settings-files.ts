// An instance's two settings files (T-068): its own lines of odoo.conf and its
// requirements.txt. The rules are the playbook's, so the API refuses what the
// playbook would (infra/ansible/roles/odoo_instance/filter_plugins/
// odoo_instance.py, and "The instance's settings" in playbook-contract.md),
// plus T-061's type checks on the options Odoo knows. A problem names its line
// and key, never a value: either file may hold a credential.
import type { SettingsKind } from './entities.js';

/** One problem with a file: its line (from 1; null for the whole file), its key, and what is wrong. */
export interface SettingsProblem {
  line: number | null;
  key?: string;
  message: string;
}

/** The kinds as API paths name them. */
export const FILE_PATHS = {
  'odoo-conf': 'odoo_conf',
  requirements: 'requirements',
} as const satisfies Record<string, SettingsKind>;
export type FilePath = keyof typeof FILE_PATHS;

export const FILE_NAMES: Record<SettingsKind, string> = {
  odoo_conf: 'odoo.conf',
  requirements: 'requirements.txt',
};

/** The odoo.conf options Zillsh writes. `workers` is not one: the text's value replaces Zillsh's. */
export const MANAGED_OPTIONS = [
  'db_name',
  'dbfilter',
  'db_host',
  'db_port',
  'db_user',
  'db_password',
  'db_sslmode',
  'addons_path',
  'data_dir',
  'http_port',
  'http_interface',
  'http_enable',
  'gevent_port',
  'longpolling_port',
  'xmlrpc_port',
  'xmlrpc_interface',
  'proxy_mode',
  'list_db',
  'admin_passwd',
  'logfile',
  'syslog',
  'pidfile',
];
/** Both files, in UTF-8. The playbook caps odoo.conf; requirements.txt gets the same cap here. */
export const MAX_FILE_BYTES = 64 * 1024;
export const MAX_VALUE_CHARACTERS = 1024;
export const MAX_REQUIREMENTS = 100;
/** Longer than any real requirement line (T-061); it also keeps the pattern below fast. */
export const MAX_REQUIREMENT_LENGTH = 200;
/** A broken paste gets its first problems, not thousands. */
export const MAX_PROBLEMS = 100;
/** Odoo's --log-level choices. */
export const LOG_LEVELS = [
  'info',
  'debug_rpc',
  'warn',
  'test',
  'critical',
  'runbot',
  'debug_sql',
  'error',
  'debug',
  'debug_rpc_answer',
  'notset',
];

const OPTION_NAME = /^[a-z][a-z0-9_]*$/;
// Control characters (U+0000 to U+001F, U+007F to U+009F) and lone surrogates,
// which no file can hold. A line may hold tabs, a value may not, nor { and }.
// Python reads a lone carriage return as a line break, so a comment holding
// one could hide an option.
const REFUSED_IN_LINE = /(?!\t)[\p{Cc}\p{Cs}]/u;
const REFUSED_IN_VALUE = /[\p{Cc}\p{Cs}{}]/u;
const WHOLE_NUMBER = /^[0-9]+$/;
const MODULE_NAME = /^[A-Za-z0-9_]+$/;

// REQUIREMENT_LINE in the filter plugin, in two parts, since JavaScript has no
// (?i:…): pip takes `name.whl` and the like for a file, then a name with
// optional extras, versions and an environment marker.
const ARCHIVE =
  /^[A-Za-z0-9._-]*\.(whl|zip|tgz|tbz|txz|tlz|tar(\.(gz|bz2|xz|lz|lzma))?)(?![A-Za-z0-9._-])/i;
const NAME = '[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?';
const VERSION = '(~=|===|==|!=|<=|>=|<|>) *[A-Za-z0-9.*+!_-]+';
const REQUIREMENT = new RegExp(
  `^${NAME}` +
    `( *\\[ *${NAME}( *, *${NAME})* *\\])?` +
    `( *${VERSION}( *, *${VERSION})*)?` +
    `( *;[ A-Za-z0-9_.'"<>=!~(),-]+)?` +
    ' *$',
);

const wholeNumber = (key: string, value: string) =>
  WHOLE_NUMBER.test(value)
    ? null
    : `${key} must be a whole number of 0 or more`;
const bytes = (key: string, value: string) =>
  WHOLE_NUMBER.test(value) ? null : `${key} must be a whole number of bytes`;

/** T-061's checks of the options Odoo knows: what each value must be. */
const TYPED: Record<string, (key: string, value: string) => string | null> = {
  workers: wholeNumber,
  max_cron_threads: wholeNumber,
  limit_time_cpu: wholeNumber,
  limit_time_real: wholeNumber,
  limit_request: wholeNumber,
  limit_memory_soft: bytes,
  limit_memory_hard: bytes,
  log_level: (key, value) =>
    LOG_LEVELS.includes(value)
      ? null
      : `${key} must be one of ${LOG_LEVELS.join(', ')}`,
  server_wide_modules: (key, value) => {
    const modules = value.split(',').map((name) => name.trim());
    if (!modules.every((name) => MODULE_NAME.test(name)))
      return `${key} must be module names separated by commas`;
    return modules.includes('base') && modules.includes('web')
      ? null
      : `${key} must include base and web`;
  },
};

/** The lines of a text, split at line feeds only. A final line feed ends the last line. */
export function linesOf(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  return text.endsWith('\n') ? lines.slice(0, -1) : lines;
}

const isBlankOrComment = (line: string, prefixes: string) => {
  const stripped = line.replace(/^[ \t]+/, '');
  return stripped === '' || prefixes.includes(stripped[0]);
};

/** Python's str.partition('='): the key before the first `=`, without the spaces and tabs after it. */
function optionOf(line: string) {
  const at = line.indexOf('=');
  if (at < 0) return null;
  return {
    key: line.slice(0, at).replace(/[ \t]+$/, ''),
    value: line.slice(at + 1).replace(/^[ \t]+|[ \t]+$/g, ''),
  };
}

const isSmtp = (key: string) => key.startsWith('smtp_');

const tooBig = (text: string) =>
  Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES;

function capped(problems: SettingsProblem[]): SettingsProblem[] {
  if (problems.length <= MAX_PROBLEMS) return problems;
  const more = problems.length - MAX_PROBLEMS;
  return [
    ...problems.slice(0, MAX_PROBLEMS),
    { line: null, message: `${more} more problem${more === 1 ? '' : 's'}` },
  ];
}

/**
 * The problems of odoo.conf's own lines: `key = value`, comments (`;` or `#`)
 * or blank lines, at most 64 KB. `mailCatcher` refuses `smtp_*` as the
 * playbook does while mail is caught; saving never does (the lines stay
 * stored, and `confForServer` leaves them out of the run).
 */
export function odooConfProblems(
  text: string,
  { mailCatcher = false } = {},
): SettingsProblem[] {
  const problems: SettingsProblem[] = [];
  if (tooBig(text))
    problems.push({ line: null, message: 'odoo.conf must be at most 64 KB' });
  const seen = new Map<string, number>();
  linesOf(text).forEach((line, index) => {
    const number = index + 1;
    const problem = (message: string, key?: string) =>
      problems.push({ line: number, ...(key ? { key } : {}), message });
    if (REFUSED_IN_LINE.test(line))
      return problem(
        'Control characters are not allowed, a lone carriage return included',
      );
    if (isBlankOrComment(line, ';#')) return;
    // Odoo's configparser reads an indented line as more of the option above.
    if (line[0] === ' ' || line[0] === '\t')
      return problem('An option must start at the beginning of the line');
    if (line[0] === '[')
      return problem(
        'Section headers are not allowed: Zillsh writes [options]',
      );
    const option = optionOf(line);
    if (!option) return problem('Must be key = value, a comment or blank');
    const { key, value } = option;
    if (!OPTION_NAME.test(key))
      return problem(
        'A key must be lowercase letters, digits and _, starting with a letter',
      );
    if (MANAGED_OPTIONS.includes(key))
      return problem(`${key} is managed by Zillsh`, key);
    if (mailCatcher && isSmtp(key))
      return problem(
        `${key} is managed by Zillsh while mail goes to the mail catcher`,
        key,
      );
    const first = seen.get(key);
    if (first !== undefined)
      return problem(`${key} is already set on line ${first}`, key);
    seen.set(key, number);
    if (
      // Characters as Python counts them: code points.
      Array.from(value).length > MAX_VALUE_CHARACTERS ||
      REFUSED_IN_VALUE.test(value)
    )
      return problem(
        `The value of ${key} must be one line of at most ${MAX_VALUE_CHARACTERS} characters, without control characters, { or }`,
        key,
      );
    const typed = TYPED[key]?.(key, value);
    if (typed) problem(typed, key);
  });
  return capped(problems);
}

/**
 * The problems of requirements.txt: requirement lines, comments (`#`) or
 * blank lines, at most 100 requirement lines and 64 KB.
 */
export function requirementsProblems(text: string): SettingsProblem[] {
  const problems: SettingsProblem[] = [];
  if (tooBig(text))
    problems.push({
      line: null,
      message: 'requirements.txt must be at most 64 KB',
    });
  let count = 0;
  linesOf(text).forEach((line, index) => {
    const number = index + 1;
    if (REFUSED_IN_LINE.test(line))
      return problems.push({
        line: number,
        message:
          'Control characters are not allowed, a lone carriage return included',
      });
    if (isBlankOrComment(line, '#')) return;
    count += 1;
    if (line.length > MAX_REQUIREMENT_LENGTH)
      return problems.push({
        line: number,
        message: `A requirement line must be at most ${MAX_REQUIREMENT_LENGTH} characters`,
      });
    if (ARCHIVE.test(line) || !REQUIREMENT.test(line))
      problems.push({
        line: number,
        message:
          'Must be a package name with optional extras, versions and an environment marker (pip options, name @ url references, paths, archive files and comments after a package are refused)',
      });
  });
  if (count > MAX_REQUIREMENTS)
    problems.push({
      line: null,
      message: `requirements.txt may hold at most ${MAX_REQUIREMENTS} requirement lines, not ${count}`,
    });
  return capped(problems);
}

/** The problems of a file someone saves; none means it may be stored. */
export const settingsProblems = (kind: SettingsKind, text: string) =>
  kind === 'odoo_conf' ? odooConfProblems(text) : requirementsProblems(text);

/** "Line 3: db_name is managed by Zillsh", for a 400's `message`. */
export const describeProblem = (problem: SettingsProblem) =>
  problem.line === null
    ? problem.message
    : `Line ${problem.line}: ${problem.message}`;

/**
 * The odoo.conf text a run gets. While mail is caught the playbook refuses
 * `smtp_*`, so those lines are left out; they stay stored, and apply again
 * once the instance is production.
 */
export function confForServer(text: string, mailCatcher: boolean): string {
  if (!mailCatcher) return text;
  return text
    .split('\n')
    .filter((line) => {
      if (isBlankOrComment(line, ';#')) return true;
      const option = optionOf(line);
      return !option || !isSmtp(option.key);
    })
    .join('\n');
}

const SECRET_KEY = /pass|secret|token|key/i;
export const MASK = '********';

/**
 * odoo.conf as developers see it: every value whose key contains pass,
 * secret, token or key reads ********. Commented-out options are masked too.
 */
export function maskConf(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const at = line.indexOf('=');
      if (at < 0) return line;
      const key = line
        .slice(0, at)
        .replace(/^[ \t]*[;#][;# \t]*/, '')
        .trim();
      if (!SECRET_KEY.test(key)) return line;
      const space = /^[ \t]*/.exec(line.slice(at + 1))?.[0] ?? '';
      return `${line.slice(0, at + 1)}${space}${MASK}`;
    })
    .join('\n');
}

export type SaveOutcome = 'stale' | 'busy' | 'unchanged' | 'save';

/**
 * What saving a file does. `basedOn` must name the applied version the edit
 * started from (null when there is none), so two editors never overwrite each
 * other; then nothing may run on the instance; then unchanged text needs no run.
 */
export function planSave(
  input: { text: string; basedOn: string | null },
  current: { id: string; text: string } | null,
  busy: boolean,
): SaveOutcome {
  if (input.basedOn !== (current?.id ?? null)) return 'stale';
  if (busy) return 'busy';
  if (input.text === (current?.text ?? '')) return 'unchanged';
  return 'save';
}

export const MAX_VERSIONS = 50;

/**
 * The versions of one file to delete so at most 50 stay: the newest ones,
 * always with those in `keep` (the applied one, and one being applied).
 */
export function versionsToPrune(
  versions: { id: string; createdAt: Date }[],
  keep: string[],
  max = MAX_VERSIONS,
): string[] {
  const kept = new Set(keep.filter((id) => versions.some((v) => v.id === id)));
  const newestFirst = [...versions].sort(
    (a, b) =>
      b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1),
  );
  for (const version of newestFirst) {
    if (kept.size >= max) break;
    kept.add(version.id);
  }
  return versions.filter((v) => !kept.has(v.id)).map((v) => v.id);
}
