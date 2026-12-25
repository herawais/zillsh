// The activity list's kind filter, shared by its server page and its client list.

/** The kind filter's choices: the API's groups, the part of a kind before the dot. */
export const kindGroups = [
  { value: "update", label: "Updates" },
  { value: "instance", label: "Instances" },
  { value: "repository", label: "Repositories" },
  { value: "submodule_key", label: "Submodule keys" },
  { value: "settings", label: "Settings" },
  { value: "domains", label: "Domains" },
  { value: "backup", label: "Backups" },
  { value: "restore", label: "Restores" },
  { value: "server", label: "Servers" },
  { value: "alert", label: "Alerts" },
  { value: "member", label: "Members" },
] as const;
