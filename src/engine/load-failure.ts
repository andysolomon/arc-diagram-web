import { Effect, Schedule } from "effect";

/**
 * Mermaid is split into many script files that are fetched the first time they are needed. When one
 * of them does not arrive, or something else comes back in its place, the import fails with an
 * error only its wording tells apart. Each browser has its own.
 */
const LOAD_FAILURE_RE =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|not a valid javascript mime type|unable to preload/i;

/** Whether an error, or what caused it, is a script file that did not load, and not a fault in the diagram. */
export const isLoadFailure = (error: unknown): boolean => {
  let at: unknown = error;
  for (let depth = 0; depth < 5 && at !== null && typeof at === "object"; depth += 1) {
    if (at instanceof Error && LOAD_FAILURE_RE.test(at.message)) return true;
    at = (at as { readonly cause?: unknown }).cause;
  }
  return false;
};

/**
 * Tries again a few times over about two seconds when a script file did not load. Safari does not
 * fetch a file again once it has failed on a page, so there it takes a reload: see `RecoverCommand`.
 */
export const retryLoadFailure = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.retry(effect, {
    schedule: Schedule.exponential("250 millis"),
    times: 3,
    while: (error: E) => isLoadFailure(error),
  });
