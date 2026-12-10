// An instance's settings (T-061): its extra odoo.conf options and Python packages,
// as the Settings tab's forms show them and the API takes them.
import type { components } from "@/lib/api/schema";

export type InstanceSettings = components["schemas"]["InstanceSettingsDto"];
type OdooVersion = components["schemas"]["InstanceDetailDto"]["odooVersion"];

/** Odoo's --log-level choices, as the API accepts them. */
export const logLevels = [
  "info",
  "debug_rpc",
  "warn",
  "test",
  "critical",
  "runbot",
  "debug_sql",
  "error",
  "debug",
  "debug_rpc_answer",
  "notset",
] as const;

type FieldKind = "number" | "memory" | "level" | "text";

/**
 * The options the form shows as fields, in its order, each with Odoo's default as
 * its placeholder. Memory is entered in MB (as Odoo counts them, 1024 × 1024 bytes)
 * and stored in bytes. Every other option is a custom parameter.
 */
export const odooFields: { name: string; label: string; kind: FieldKind; help: string }[] = [
  { name: "workers", label: "Workers", kind: "number", help: "Worker processes. 0 serves everything from one threaded process." },
  {
    name: "max_cron_threads",
    label: "Cron threads",
    kind: "number",
    help: "How many scheduled actions run at once: threads, or processes with workers.",
  },
  {
    name: "limit_memory_soft",
    label: "Soft memory limit (MB)",
    kind: "memory",
    help: "Per worker: past it, the worker restarts after its request.",
  },
  {
    name: "limit_memory_hard",
    label: "Hard memory limit (MB)",
    kind: "memory",
    help: "Per worker: past it, the worker is stopped at once.",
  },
  { name: "limit_time_cpu", label: "CPU time limit (s)", kind: "number", help: "CPU seconds a request may take." },
  { name: "limit_time_real", label: "Real time limit (s)", kind: "number", help: "Seconds a request may take." },
  { name: "log_level", label: "Log level", kind: "level", help: "How much Odoo writes to its log." },
  {
    name: "server_wide_modules",
    label: "Server-wide modules",
    kind: "text",
    help: "Modules loaded for every database, separated by commas.",
  },
];

const fieldNames = new Set(odooFields.map((field) => field.name));

/** Whether `name` has a field of its own in the form, rather than a custom parameter row. */
export const isFormField = (name: string) => fieldNames.has(name);

/** Odoo's default for a field, shown as its placeholder (in MB for memory). */
export function odooDefault(name: string, version: OdooVersion): string {
  const defaults: Record<string, string> = {
    workers: "0",
    max_cron_threads: "2",
    limit_memory_soft: "2048",
    limit_memory_hard: "2560",
    limit_time_cpu: "60",
    limit_time_real: "120",
    log_level: "info",
    // Odoo 18 moved XML-RPC and JSON-RPC into the rpc module.
    server_wide_modules: version === "16.0" || version === "17.0" ? "base,web" : "base,rpc,web",
  };
  return defaults[name] ?? "";
}

/**
 * The odoo.conf options Zillsh writes itself, which the API refuses
 * (MANAGED_OPTIONS in apps/api/src/modules/projects/instance-settings.ts).
 */
export const managedOptions = [
  "db_name",
  "dbfilter",
  "db_host",
  "db_port",
  "db_user",
  "db_password",
  "db_sslmode",
  "addons_path",
  "data_dir",
  "http_port",
  "http_interface",
  "http_enable",
  "gevent_port",
  "longpolling_port",
  "xmlrpc_port",
  "xmlrpc_interface",
  "proxy_mode",
  "list_db",
  "admin_passwd",
  "logfile",
  "syslog",
  "pidfile",
];

/** Whether an option is about outgoing mail, which a stage that catches mail refuses. */
export const isSmtp = (name: string) => name.startsWith("smtp_");

const MB = 1024 * 1024;

/** A stored size in bytes as the form shows it, in MB. Anything else is shown as stored. */
export function bytesToMb(bytes: string): string {
  return /^[0-9]+$/.test(bytes) ? String(Number(bytes) / MB) : bytes;
}

/** A size typed in MB as the API takes it, in whole bytes. Anything else is sent as typed, for the API to refuse. */
export function mbToBytes(mb: string): string {
  const typed = mb.trim();
  const value = Number(typed);
  return typed !== "" && Number.isFinite(value) && value >= 0 ? String(Math.round(value * MB)) : typed;
}

/** A custom parameter row: an option the form has no field for. */
export type Parameter = { name: string; value: string };

/** Stored options as the form shows them: the fields' values (memory in MB), and the rest as rows, sorted by name. */
export function formFromOptions(options: Record<string, string>) {
  const fields: Record<string, string> = {};
  for (const field of odooFields) {
    const value = options[field.name] ?? "";
    fields[field.name] = field.kind === "memory" ? bytesToMb(value) : value;
  }
  const parameters: Parameter[] = Object.entries(options)
    .filter(([name]) => !isFormField(name))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => ({ name, value }));
  return { fields, parameters };
}

/**
 * The form's values as the API's `odooOptions`: empty fields are left out (Odoo's
 * default applies), memory goes back to bytes (an untouched one exactly as stored),
 * and rows left wholly empty are dropped.
 */
export function optionsFromForm(
  fields: Record<string, string>,
  parameters: Parameter[],
  stored: Record<string, string>,
): Record<string, string> {
  const options: Record<string, string> = {};
  for (const field of odooFields) {
    const value = (fields[field.name] ?? "").trim();
    if (value === "") continue;
    if (field.kind !== "memory") options[field.name] = value;
    else if (stored[field.name] !== undefined && value === bytesToMb(stored[field.name])) options[field.name] = stored[field.name];
    else options[field.name] = mbToBytes(value);
  }
  for (const { name, value } of parameters) {
    if (name.trim() === "" && value.trim() === "") continue;
    options[name.trim()] = value.trim();
  }
  return options;
}

/**
 * Problems the form can see before sending, by row: a name that has a field of its
 * own above, or one given twice. The API checks everything else.
 */
export function parameterProblems(parameters: Parameter[]): (string | null)[] {
  const seen = new Set<string>();
  return parameters.map(({ name }) => {
    const trimmed = name.trim();
    if (trimmed === "") return null;
    if (isFormField(trimmed)) return `${trimmed} has its own field above`;
    if (seen.has(trimmed)) return `${trimmed} is given twice`;
    seen.add(trimmed);
    return null;
  });
}

/**
 * The text area's requirement lines as the API takes them: blank lines dropped, as
 * the API refuses them. `lines[i]` is the text area's line (from 1) of package `i`,
 * to put the API's errors, which count packages from 0, on the right line.
 */
export function packagesFromText(text: string): { packages: string[]; lines: number[] } {
  const packages: string[] = [];
  const lines: number[] = [];
  text.split("\n").forEach((line, index) => {
    const requirement = line.trim();
    if (requirement === "") return;
    packages.push(requirement);
    lines.push(index + 1);
  });
  return { packages, lines };
}

/** The API's 400 for broken rules, put on the form: by option, by text area line, or for a section as a whole. */
export type SettingsErrors = {
  /** By option name: a field's, or a custom parameter's. */
  options: Record<string, string[]>;
  /** About the options as a whole. */
  odoo: string[];
  /** About the packages: a line of the text area, or the list as a whole (line null). */
  packages: { line: number | null; message: string }[];
};

type ErrorBody = { errors?: { field?: unknown; option?: unknown; index?: unknown; message?: unknown }[] };

/**
 * The fields and lines a 400's `errors` name (docs/api/README.md, "Instance
 * settings"), with `lines` from `packagesFromText`. Null for a 400 without
 * `errors`: its message is shown as a whole.
 */
export function settingsErrorsOf(error: unknown, lines: number[]): SettingsErrors | null {
  const list = (error as ErrorBody | undefined)?.errors;
  if (!Array.isArray(list)) return null;
  const mapped: SettingsErrors = { options: {}, odoo: [], packages: [] };
  for (const { field, option, index, message } of list) {
    const text = String(message);
    if (field === "pythonPackages") {
      const line = typeof index === "number" ? (lines[index] ?? index + 1) : null;
      mapped.packages.push({ line, message: line === null ? `The list ${text}` : `Line ${line} ${text}` });
    } else if (typeof option === "string") {
      const kind = odooFields.find((field) => field.name === option)?.kind;
      // The form takes memory in MB; the API speaks of bytes.
      const said = kind === "memory" ? text.replace("a whole number of bytes", "a number of MB, 0 or more") : text;
      (mapped.options[option] ??= []).push(`${option} ${said}`);
    } else mapped.odoo.push(`The options ${text}`);
  }
  return mapped;
}

/**
 * Why a playbook run failed, from its log: the last failed task that was not
 * ignored, and what it said (the last lines of its stderr, else its msg). Null
 * when the log names none, as for a run cut short by a restart.
 */
export function runError(log: string): { task: string | null; message: string } | null {
  const lines = log.split("\n");
  let task: string | null = null;
  let found: { task: string | null; message: string } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i].match(/^TASK \[(.*)\] \**$/);
    if (heading) {
      task = heading[1].replace(/^[\w.-]+ : /, ""); // without the role's name
      continue;
    }
    const failure = lines[i].match(/^(?:fatal|failed): \[[^\]]*\].*? => (.*)$/);
    if (!failure) continue;
    // The result is one line of JSON, or several when Ansible prints it pretty.
    let json = failure[1];
    let end = i;
    while (!parses(json) && end + 1 < lines.length && end - i < 5000) json += `\n${lines[++end]}`;
    if (lines[end + 1]?.trim() === "...ignoring") continue;
    found = { task, message: resultMessage(json) };
  }
  return found;
}

function parses(json: string) {
  try {
    JSON.parse(json);
    return true;
  } catch {
    return false;
  }
}

/** A failed task's result in words: its stderr's last lines, else its msg (the first line and the last ten of a list). */
function resultMessage(json: string): string {
  try {
    const result = JSON.parse(json) as { stderr?: unknown; msg?: unknown };
    const stderr = typeof result.stderr === "string" ? result.stderr.trim() : "";
    if (stderr) return stderr.split("\n").slice(-10).join("\n");
    if (Array.isArray(result.msg)) {
      const [first, ...rest] = result.msg.map(String);
      return [first, ...rest.slice(-10)].join("\n");
    }
    if (typeof result.msg === "string") return result.msg;
  } catch {
    // not JSON after all: the line as it is
  }
  return json;
}
