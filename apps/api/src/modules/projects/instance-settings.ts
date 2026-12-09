// What an instance's settings may hold: T-060's rules (playbook-contract.md,
// "The instance's settings"), checked before anything is stored, plus a type
// check of the options Odoo knows. The playbooks check the rules again.
import type { Stage } from './entities.js';

export interface InstanceSettings {
  /** Extra odoo.conf options: name to value. */
  odooOptions: Record<string, string>;
  /** Extra Python packages: requirement lines. */
  pythonPackages: string[];
}

/** One problem, named by its field and its line: the option, or the package's position. */
export interface SettingsError {
  field: 'odooOptions' | 'pythonPackages';
  /** The option it is about. */
  option?: string;
  /** The package's position in the list, from 0. */
  index?: number;
  message: string;
}

/** The odoo.conf options Zillsh writes itself. `workers` is not one: the settings may replace it. */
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
export const MAX_PACKAGES = 50;
export const MAX_VALUE_LENGTH = 1024;
/** Longer than any real requirement line; it also keeps the pattern below fast. */
export const MAX_PACKAGE_LENGTH = 200;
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
// Control characters (U+0000 to U+001F, U+007F to U+009F), as the playbook
// refuses them, and two more guards: `{` and `}`, which no option needs,
// behind vars.json's !unsafe tags; and lone surrogates, which no text file
// can hold.
const REFUSED_IN_VALUE = /[\p{Cc}\p{Cs}{}]/u;
const WHOLE_NUMBER = /^[0-9]+$/;
const MODULE_NAME = /^[A-Za-z0-9_]+$/;

// odoo_instance_package_line in infra/ansible/roles/odoo_instance/defaults/main.yml,
// in two parts, since JavaScript has no (?i:…): pip takes `name.whl` and the
// like for a file, then a name with optional extras, versions and a marker.
const ARCHIVE =
  /^[A-Za-z0-9._-]*\.(whl|zip|tgz|tbz|txz|tlz|tar(\.(gz|bz2|xz|lz|lzma))?)(?![A-Za-z0-9._-])/i;
const NAME = '[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?';
const VERSION = '(~=|===|==|!=|<=|>=|<|>) *[A-Za-z0-9.*+!_-]+';
const PACKAGE = new RegExp(
  `^${NAME}` +
    `( *\\[ *${NAME}( *, *${NAME})* *\\])?` +
    `( *${VERSION}( *, *${VERSION})*)?` +
    `( *;[ A-Za-z0-9_.'"<>=!~(),-]+)?` +
    ' *$',
);

const wholeNumber = (value: string) =>
  WHOLE_NUMBER.test(value) ? null : 'must be a whole number of 0 or more';

/** The options Odoo knows that get a type check, and what each must be. */
const TYPED: Record<string, (value: string) => string | null> = {
  workers: wholeNumber,
  max_cron_threads: wholeNumber,
  limit_time_cpu: wholeNumber,
  limit_time_real: wholeNumber,
  limit_request: wholeNumber,
  limit_memory_soft: (value) =>
    WHOLE_NUMBER.test(value) ? null : 'must be a whole number of bytes',
  limit_memory_hard: (value) =>
    WHOLE_NUMBER.test(value) ? null : 'must be a whole number of bytes',
  log_level: (value) =>
    LOG_LEVELS.includes(value)
      ? null
      : `must be one of ${LOG_LEVELS.join(', ')}`,
  server_wide_modules: (value) => {
    const modules = value.split(',').map((name) => name.trim());
    if (!modules.every((name) => MODULE_NAME.test(name)))
      return 'must be module names separated by commas';
    return modules.includes('base') && modules.includes('web')
      ? null
      : 'must include base and web';
  },
};

/** Whether Odoo's mail goes to the server's mail catcher: every stage but production. */
export const catchesMail = (stage: Stage) => stage !== 'production';

const isSmtp = (name: string) => name.startsWith('smtp_');

/**
 * The options a playbook gets: while the stage catches mail, the playbook
 * refuses `smtp_*`, so they are left out. They stay stored, and apply again
 * in production.
 */
export function optionsToApply(
  options: Record<string, string>,
  mailCatcher: boolean,
): Record<string, string> {
  if (!mailCatcher) return options;
  return Object.fromEntries(
    Object.entries(options).filter(([name]) => !isSmtp(name)),
  );
}

/**
 * Every problem with settings someone wants to save; none means they may be
 * stored. While the stage catches mail, `smtp_*` options are refused, except
 * ones already applied with the same value: settings saved in production,
 * kept through a move to staging, must not block every later change.
 */
export function settingsErrors(
  input: { odooOptions: unknown; pythonPackages: unknown },
  context: { mailCatcher: boolean; applied: Record<string, string> },
): SettingsError[] {
  return [
    ...optionErrors(input.odooOptions, context),
    ...packageErrors(input.pythonPackages),
  ];
}

function optionErrors(
  options: unknown,
  {
    mailCatcher,
    applied,
  }: { mailCatcher: boolean; applied: Record<string, string> },
): SettingsError[] {
  const field = 'odooOptions';
  if (typeof options !== 'object' || options === null || Array.isArray(options))
    return [{ field, message: 'must be an object of option names to values' }];
  const errors: SettingsError[] = [];
  for (const [option, value] of Object.entries(options)) {
    const problem = optionProblem(option, value, mailCatcher, applied);
    if (problem) errors.push({ field, option, message: problem });
  }
  return errors;
}

function optionProblem(
  name: string,
  value: unknown,
  mailCatcher: boolean,
  applied: Record<string, string>,
): string | null {
  if (!OPTION_NAME.test(name))
    return 'is not an option name: lowercase letters, digits and _, starting with a letter';
  if (MANAGED_OPTIONS.includes(name)) return 'is set by Zillsh';
  if (typeof value !== 'string') return 'must be text';
  if (value.length > MAX_VALUE_LENGTH)
    return `must be at most ${MAX_VALUE_LENGTH} characters`;
  if (REFUSED_IN_VALUE.test(value))
    return 'must be one line, without control characters, { or }';
  if (
    mailCatcher &&
    isSmtp(name) &&
    !(Object.hasOwn(applied, name) && applied[name] === value)
  )
    return 'can only be set in production: this stage catches mail';
  return TYPED[name]?.(value) ?? null;
}

function packageErrors(packages: unknown): SettingsError[] {
  const field = 'pythonPackages';
  if (!Array.isArray(packages))
    return [{ field, message: 'must be a list of requirement lines' }];
  if (packages.length > MAX_PACKAGES)
    return [{ field, message: `may hold at most ${MAX_PACKAGES} packages` }];
  const errors: SettingsError[] = [];
  packages.forEach((line: unknown, index) => {
    const problem = packageProblem(line);
    if (problem) errors.push({ field, index, message: problem });
  });
  return errors;
}

function packageProblem(line: unknown): string | null {
  if (typeof line !== 'string') return 'must be text';
  if (line.length > MAX_PACKAGE_LENGTH)
    return `must be at most ${MAX_PACKAGE_LENGTH} characters`;
  if (ARCHIVE.test(line) || !PACKAGE.test(line))
    return 'must be a package name with optional extras, versions and an environment marker: pip options, name @ url references, paths and archive files are refused';
  return null;
}

/** "odooOptions.workers must be …", "pythonPackages[2] must be …": the messages of a 400. */
export const describeError = (error: SettingsError) =>
  `${error.field}${error.option !== undefined ? `.${error.option}` : ''}${
    error.index !== undefined ? `[${error.index}]` : ''
  } ${error.message}`;

/** Whether two sets of settings are the same: options in any order, packages in theirs. */
export function sameSettings(a: InstanceSettings, b: InstanceSettings) {
  const names = Object.keys(a.odooOptions);
  return (
    names.length === Object.keys(b.odooOptions).length &&
    names.every(
      (name) =>
        Object.hasOwn(b.odooOptions, name) &&
        a.odooOptions[name] === b.odooOptions[name],
    ) &&
    a.pythonPackages.length === b.pythonPackages.length &&
    a.pythonPackages.every((line, i) => line === b.pythonPackages[i])
  );
}
