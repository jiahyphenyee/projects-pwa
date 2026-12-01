// Shared, short-lived Sheets reads for page loads.
//
// Google caps Sheets reads at 60 a minute for the service account, and that cap cannot be
// raised. One project page fires several GET routes at once, and each re-read the same
// tabs (Quotes three times, Quote lines and Payment stages twice), so a few page loads in a
// minute ran the app out of reads ("Could not load costs").
//
// Inside `shared(fn)` an identical read made within TTL reuses the first one, including
// one still in flight. Outside it every read is real — saves, billing and every
// check-after-write never see a cached row. Any write clears the whole cache, so a page
// loaded after a save on this server reads fresh. A different server instance can still
// show a page up to TTL old after a save made elsewhere; that window is the cost of
// staying under the quota. Pure, and the clock is injectable so it can be tested.

import { AsyncLocalStorage } from 'node:async_hooks';

export const READ_TTL_MS = 15_000;

export function createReadCache({ ttlMs = READ_TTL_MS, now = Date.now } = {}) {
  const scope = new AsyncLocalStorage();
  const entries = new Map(); // key -> { at, promise }

  return {
    /** Run `fn` with shared reads on, for every await inside it. */
    shared: fn => scope.run(true, fn),

    /** `load()`'s promise, or the one from an identical read within TTL when shared. */
    read(key, load) {
      if (!scope.getStore()) return load();
      const hit = entries.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.promise;
      const entry = { at: now(), promise: load() };
      entries.set(key, entry);
      // A failed read is never reused: the next caller tries again
      entry.promise.catch(() => { if (entries.get(key) === entry) entries.delete(key); });
      return entry.promise;
    },

    /** Forget everything. Called after every write, whether it succeeded or not. */
    clear: () => entries.clear(),
  };
}
