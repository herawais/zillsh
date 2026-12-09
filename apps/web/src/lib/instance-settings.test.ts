import { expect, test } from "vitest";
import {
  bytesToMb,
  formFromOptions,
  mbToBytes,
  odooDefault,
  optionsFromForm,
  packagesFromText,
  parameterProblems,
  runError,
  settingsErrorsOf,
} from "./instance-settings";

test("memory is typed in MB and stored in whole bytes, as Odoo counts them", () => {
  expect(mbToBytes("2048")).toBe("2147483648");
  expect(mbToBytes(" 2560 ")).toBe("2684354560");
  expect(mbToBytes("0")).toBe("0");
  expect(mbToBytes("1.5")).toBe("1572864");
  expect(mbToBytes("0.0000001")).toBe("0"); // rounded to a whole byte
  // Not a size: sent as typed, for the API to refuse on the field.
  expect(mbToBytes("-5")).toBe("-5");
  expect(mbToBytes("lots")).toBe("lots");
  expect(mbToBytes("")).toBe("");

  expect(bytesToMb("2147483648")).toBe("2048");
  expect(bytesToMb("1572864")).toBe("1.5");
  expect(bytesToMb("2000000000")).toBe("1907.3486328125"); // not a whole MB, yet exact
  expect(mbToBytes(bytesToMb("2000000000"))).toBe("2000000000");
});

test("stored options become the form's fields and rows, and back", () => {
  const stored = {
    workers: "2",
    limit_memory_hard: "2000000000",
    db_maxconn: "32",
    csv_internal_sep: ";",
  };
  const { fields, parameters } = formFromOptions(stored);
  expect(fields.workers).toBe("2");
  expect(fields.limit_memory_hard).toBe("1907.3486328125");
  expect(fields.log_level).toBe("");
  // Every option without a field is a row, sorted by name.
  expect(parameters).toEqual([
    { name: "csv_internal_sep", value: ";" },
    { name: "db_maxconn", value: "32" },
  ]);
  expect(optionsFromForm(fields, parameters, stored)).toEqual(stored);

  // Empty fields are left out; memory typed in MB is sent in bytes; empty rows are dropped.
  const changed = optionsFromForm(
    { ...fields, workers: "", limit_memory_soft: "1024", limit_memory_hard: "1536", log_level: "warn" },
    [{ name: " db_maxconn ", value: " 64 " }, { name: "", value: "" }],
    stored,
  );
  expect(changed).toEqual({
    limit_memory_soft: "1073741824",
    limit_memory_hard: "1610612736",
    log_level: "warn",
    db_maxconn: "64",
  });
});

test("a custom row named after a field above, or given twice, is a problem before sending", () => {
  expect(
    parameterProblems([
      { name: "db_maxconn", value: "32" },
      { name: "workers", value: "4" },
      { name: "db_maxconn", value: "64" },
      { name: "", value: "" },
    ]),
  ).toEqual([null, "workers has its own field above", "db_maxconn is given twice", null]);
});

test("Odoo's defaults are the placeholders, by version", () => {
  expect(odooDefault("workers", "17.0")).toBe("0");
  expect(odooDefault("limit_memory_hard", "17.0")).toBe("2560");
  expect(odooDefault("server_wide_modules", "17.0")).toBe("base,web");
  expect(odooDefault("server_wide_modules", "18.0")).toBe("base,rpc,web");
});

test("package lines drop blank lines, and remember where each line was", () => {
  expect(packagesFromText("tabulate==0.9.0\n\n  phonenumbers  \r\n\n")).toEqual({
    packages: ["tabulate==0.9.0", "phonenumbers"],
    lines: [1, 3],
  });
  expect(packagesFromText("")).toEqual({ packages: [], lines: [] });
});

test("a 400's errors land on their option, their text area line, or their section", () => {
  const body = {
    statusCode: 400,
    error: "Bad Request",
    message: ["…"],
    errors: [
      { field: "odooOptions", option: "workers", message: "must be a whole number of 0 or more" },
      { field: "odooOptions", option: "limit_memory_hard", message: "must be a whole number of bytes" },
      { field: "odooOptions", option: "db_name", message: "is set by Zillsh" },
      { field: "pythonPackages", index: 1, message: "must be a package name with …" },
      { field: "pythonPackages", message: "may hold at most 50 packages" },
      { field: "odooOptions", message: "must be an object of option names to values" },
    ],
  };
  // Package 1 was the text area's line 3: a blank line came before it.
  expect(settingsErrorsOf(body, [1, 3])).toEqual({
    options: {
      workers: ["workers must be a whole number of 0 or more"],
      limit_memory_hard: ["limit_memory_hard must be a number of MB, 0 or more"],
      db_name: ["db_name is set by Zillsh"],
    },
    packages: [
      { line: 3, message: "Line 3 must be a package name with …" },
      { line: null, message: "The list may hold at most 50 packages" },
    ],
    odoo: ["The options must be an object of option names to values"],
  });
  // A 400 of the wrong shape has no errors to place: its message is shown whole.
  expect(settingsErrorsOf({ statusCode: 400, message: ["property x should not exist"] }, [])).toBeNull();
  expect(settingsErrorsOf(undefined, [])).toBeNull();
});

test("a failed run's error is its last failed task that was not ignored", () => {
  const pip = {
    changed: false,
    cmd: ["venv/bin/python", "-m", "pip", "install"],
    msg: "non-zero return code",
    rc: 1,
    stderr:
      "ERROR: Could not find a version that satisfies the requirement nope==1.0 (from versions: none)\nERROR: No matching distribution found for nope==1.0",
  };
  const log = [
    "PLAY [Configure an Odoo instance] **********************************************",
    "",
    "TASK [odoo_instance : Look for instance k3x9m2pa] *****************************",
    'fatal: [target]: FAILED! => {"changed": false, "msg": "file not found"}',
    "...ignoring",
    "",
    "TASK [odoo_instance : Install the Python packages of Odoo, the repository and the instance's settings (the first time takes minutes)] ***",
    `fatal: [target]: FAILED! => ${JSON.stringify(pip)}`,
    "",
    "PLAY RECAP *********************************************************************",
    "target                     : ok=12   changed=1    unreachable=0    failed=1    skipped=0    rescued=0    ignored=1",
  ].join("\n");
  expect(runError(log)).toEqual({
    task: "Install the Python packages of Odoo, the repository and the instance's settings (the first time takes minutes)",
    message:
      "ERROR: Could not find a version that satisfies the requirement nope==1.0 (from versions: none)\nERROR: No matching distribution found for nope==1.0",
  });
});

test("a failed start reports the playbook's own message, and its last log lines", () => {
  const journal = Array.from({ length: 40 }, (_, i) => `log line ${i + 1}`);
  const msg = ["Odoo did not answer on port 8100 with the new settings. The previous settings were restored.", ...journal];
  const log = [
    "TASK [odoo_instance : Start the instance and wait for its login page] *********",
    'fatal: [target]: FAILED! => {"changed": false, "elapsed": 180, "msg": "Status code was -1"}',
    "",
    "TASK [odoo_instance : Report that Odoo did not start with the new settings] ***",
    // Printed pretty: the result spans several lines.
    `fatal: [target]: FAILED! => ${JSON.stringify({ changed: false, msg }, null, 4)}`,
  ].join("\n");
  const error = runError(log);
  expect(error?.task).toBe("Report that Odoo did not start with the new settings");
  expect(error?.message.split("\n")).toEqual([msg[0], ...journal.slice(-10)]);
});

test("a log without a failed task names no error", () => {
  expect(runError("")).toBeNull();
  expect(runError("TASK [Gathering Facts] *****\nok: [target]\n")).toBeNull();
});
