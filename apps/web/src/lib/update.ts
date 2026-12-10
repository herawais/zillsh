import type { components } from "@/lib/api/schema";

type Update = components["schemas"]["UpdateDto"];

/** What started an update, as its row and page say it. */
export const triggerWords: Record<Update["trigger"], string> = {
  create: "Creation",
  manual: "Update now",
  push: "Push",
  repository: "Repositories",
  copy: "Database copy",
  domain: "Domain",
  production: "Production",
};

/** The module upgrade an update runs. */
export function upgradeWords(upgrade: Update["upgrade"]): string {
  if (upgrade === "none") return "None";
  if (upgrade === "all") return "All modules";
  return upgrade.join(", ");
}

/**
 * An update's commit, as its row shows it: the repository's short commit and
 * message when there is one repository, else how many there are.
 */
export function commitOf(update: Pick<Update, "repositories">): { commit?: string; text: string } {
  const [first, ...others] = update.repositories;
  if (!first) return { text: "No repository" };
  if (others.length > 0) return { text: `${update.repositories.length} repositories` };
  return { commit: first.commit.slice(0, 7), text: first.commitMessage ?? first.name };
}
