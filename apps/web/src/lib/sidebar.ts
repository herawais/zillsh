// The sidebar's collapsed state, kept in a cookie as the team used last is. A
// plain module, so the root layout (a server component) can read the script.

/** Remembers whether the sidebar is collapsed to its icons. Holds "collapsed" or "expanded", never a secret. */
export const SIDEBAR_COOKIE = "zill_sidebar";

const collapsedPattern = `(?:^|; )${SIDEBAR_COOKIE}=collapsed(?:;|$)`;

/**
 * Sets <html data-sidebar> from the cookie before the first paint, so a collapsed
 * sidebar never shows expanded first. The root layout runs it.
 */
export const sidebarScript = `document.documentElement.dataset.sidebar=/${collapsedPattern}/.test(document.cookie)?"collapsed":"expanded"`;

/** Whether the cookie says collapsed. In the browser only. */
export function readSidebarCollapsed() {
  return new RegExp(collapsedPattern).test(document.cookie);
}
