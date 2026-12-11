// How the Instances list shows: as a list, the default, or as cards. The last
// choice is kept in a cookie, as the sidebar's state is; a ?view= in the URL wins.
// A plain module, so the server page and the switch share it.

export type InstancesView = "list" | "cards";

/** Remembers the Instances list's view. Holds "list" or "cards", never a secret. */
export const INSTANCES_VIEW_COOKIE = "zill_instances_view";

const views: InstancesView[] = ["list", "cards"];
const known = (value: string | undefined) => views.find((view) => view === value);

/** The view to show: `?view=` if it names one, else the cookie's, else the list. */
export function instancesViewOf(param: string | undefined, cookie: string | undefined): InstancesView {
  return known(param) ?? known(cookie) ?? "list";
}

/** Keeps the choice for a year. In the browser only. */
export function rememberInstancesView(view: InstancesView) {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${INSTANCES_VIEW_COOKIE}=${view}; path=/; max-age=31536000; samesite=lax${secure}`;
}
