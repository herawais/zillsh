// The activity list's kind filter, shared by its server page and its client list.

/** The kind filter's choices: the API's groups, the part of a kind before the dot. */
export const kindGroups = [
  { value: "build", label: "Builds" },
  { value: "instance", label: "Instances" },
  { value: "stage", label: "Stages" },
  { value: "settings", label: "Settings" },
  { value: "backup", label: "Backups" },
  { value: "restore", label: "Restores" },
  { value: "server", label: "Servers" },
  { value: "alert", label: "Alerts" },
  { value: "member", label: "Members" },
] as const;
