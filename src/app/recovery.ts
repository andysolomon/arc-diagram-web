import { isLoadFailure } from "../engine/load-failure.ts";

/** When this tab reloaded itself to recover, so it does not do it over and over. index.html keeps to the same record and limits. */
const RELOADED_KEY = "arc-diagram-web:v1:reloaded-at";
const MOST_RELOADS = 2;
const RELOAD_AGAIN_AFTER_MS = 5 * 60_000;
/** Just after an update a reload can still reach a server that has the old version. This gives it time to catch up. */
const SECOND_RELOAD_WAIT_MS = 4000;

/** The times this tab reloaded itself lately. Undefined when that cannot be read. */
const recentReloads = (now: number): ReadonlyArray<string> | undefined => {
  try {
    const times = (window.sessionStorage.getItem(RELOADED_KEY) ?? "").split(",");
    return times.filter((at) => now - Number(at) < RELOAD_AGAIN_AFTER_MS);
  } catch {
    return undefined;
  }
};

/** Records that the page is about to reload itself. False when it has done so often enough, or when that cannot be recorded. */
const claimAutomaticReload = (now: number = Date.now()): boolean => {
  const recent = recentReloads(now);
  if (recent === undefined || recent.length >= MOST_RELOADS) return false;
  try {
    const next = [...recent, now].join(",");
    window.sessionStorage.setItem(RELOADED_KEY, next);
    return window.sessionStorage.getItem(RELOADED_KEY) === next;
  } catch {
    return false;
  }
};

/** Whether the site answers, so a reload would not swap the app for the browser's own error page. */
const siteAnswers = async (): Promise<boolean> => {
  try {
    const page = await fetch(window.location.pathname, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    return page.ok;
  } catch {
    return false;
  }
};

/** The script files this page has asked for, whether or not they came. */
const requestedScripts = (): ReadonlyArray<string> => {
  const loaded = performance.getEntriesByType("resource").map((entry) => entry.name);
  // A file the connection was lost for is not among those, but the link that asked for it is still here.
  const linked = [...document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]')].map((link) => link.href);
  return [...new Set([...loaded, ...linked])].filter(
    (url) => url.startsWith(`${window.location.origin}/assets/`) && /\.js$/.test(url),
  );
};

/**
 * Reloads the page with its script files fetched anew. Safari remembers that a file did not load
 * even across a reload, and only asks for it again after something has fetched it past the cache.
 */
export const reloadWithFreshFiles = async (): Promise<void> => {
  await Promise.allSettled(
    requestedScripts().map(async (url) => {
      const file = await fetch(url, { cache: "reload", signal: AbortSignal.timeout(6000) });
      await file.arrayBuffer();
    }),
  );
  window.location.reload();
};

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Reloads the page when a script file did not load, and once more if that did not help. Only for a
 * page with nothing on it to lose. That is the only way to fetch the file again in Safari, and in any browser when a new
 * version of the app has replaced it. Waits a little for the site to answer first, and comes back
 * only if the page could not be reloaded or has been twice already.
 */
export const startOver = async (): Promise<void> => {
  const page = document.documentElement.dataset;
  // The script in index.html is already at it. It reloads the page, or shows its own notice.
  if (page["recovering"] === "start") return new Promise(() => {});
  page["recovering"] = "app";
  const before = recentReloads(Date.now())?.length ?? MOST_RELOADS;
  if (before >= MOST_RELOADS) return;
  if (before > 0) await wait(SECOND_RELOAD_WAIT_MS);
  for (let tries = 0; tries < 3; tries += 1) {
    if (tries > 0) await wait(1500);
    if (!(await siteAnswers())) continue;
    if (!claimAutomaticReload()) return;
    await reloadWithFreshFiles();
    return wait(10_000);
  }
};

export const LOAD_FAILED = "Part of the app didn't load. Check your connection, then reload.";
export const LOAD_SLOW = "Still loading. Your connection may be slow.";

/** The notice for when there is no app yet to show one. */
const showNotice = (text: string): HTMLElement => {
  document.querySelector(".load-notice")?.remove();
  const notice = document.createElement("div");
  notice.className = "load-notice is-bare";
  notice.setAttribute("role", "alert");
  const said = document.createElement("span");
  said.textContent = text;
  const button = document.createElement("button");
  button.className = "icon-btn is-accent";
  button.textContent = "Reload";
  button.addEventListener("click", () => {
    said.textContent = "Reloading…";
    button.remove();
    void reloadWithFreshFiles();
  });
  notice.append(said, button);
  document.body.append(notice);
  return notice;
};

/** Imports the page to show. When its file does not come, tries again, then starts over, then says so. */
export const loadPage = async <T>(load: () => Promise<T>): Promise<T | undefined> => {
  let notice: HTMLElement | undefined;
  const slow = setTimeout(() => (notice = showNotice(LOAD_SLOW)), 8000);
  try {
    for (const pause of [250, 500, 1000, 0]) {
      try {
        return await load();
      } catch (error) {
        if (!isLoadFailure(error)) throw error;
        await wait(pause);
      }
    }
  } finally {
    clearTimeout(slow);
    notice?.remove();
  }
  await startOver();
  showNotice(LOAD_FAILED);
  return undefined;
};
