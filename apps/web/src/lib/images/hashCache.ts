/**
 * The content hash of each file already seen, per gallery (plan p05 T5.13, R2), so a re-drop after a
 * reload asks the server about its files without reading them again. IndexedDB `memoria-uploads`,
 * store `hashes`: key `<galleryId>|<size>|<lastModified>|<name>`, value `{ sha256, savedAt }`.
 *
 * Stored: the hash and when. **Never** the original's bytes, the derivatives, the probe or EXIF. The
 * key holds the filename: the photographer's own data, in their own browser. Entries outlive `ready`
 * (that is what lets a re-drop skip a finished file); the server's check keeps them honest.
 * Bounded when the store opens: entries older than 30 days and the oldest beyond 20,000 are deleted.
 *
 * Every failure (no IndexedDB in a private window, blocked storage, a quota error) makes the cache
 * know nothing; it never throws. The logic runs over `HashStore`, so it is tested without a browser;
 * `idbHashStore` is the thin IndexedDB adapter (checked in the browser).
 */

export const HASH_DB = 'memoria-uploads';
export const HASH_STORE = 'hashes';
export const MAX_HASH_ENTRIES = 20_000;
export const HASH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type HashEntry = { sha256: string; /** epoch ms */ savedAt: number };
/** What a cache entry knows about a file: enough to tell it is the same one. */
export type FileId = { name: string; size: number; lastModified: number };

/** A string-keyed store of entries: IndexedDB in the browser, a `Map` in tests. */
export type HashStore = {
  get(key: string): Promise<HashEntry | undefined>;
  put(key: string, entry: HashEntry): Promise<void>;
  all(): Promise<[string, HashEntry][]>;
  delete(keys: readonly string[]): Promise<void>;
  /** Delete every key that starts with `prefix`. */
  deletePrefix(prefix: string): Promise<void>;
};

export type HashCache = {
  /** The file's hash when this browser saw it in this gallery, else null. */
  lookup(galleryId: string, file: FileId): Promise<string | null>;
  remember(galleryId: string, file: FileId, sha256: string): Promise<void>;
  /** The gallery was deleted: forget its files. */
  forgetGallery(galleryId: string): Promise<void>;
};

export const hashKey = (galleryId: string, file: FileId): string => `${galleryId}|${file.size}|${file.lastModified}|${file.name}`;

const SHA256_RE = /^[0-9a-f]{64}$/;
const isEntry = (value: unknown): value is HashEntry => {
  const e = value as Partial<HashEntry> | null;
  return typeof e === 'object' && e !== null && typeof e.sha256 === 'string' && SHA256_RE.test(e.sha256) && typeof e.savedAt === 'number' && Number.isFinite(e.savedAt);
};

/** The keys to delete so the store keeps the newest `max` entries younger than the age limit. Pure. */
export function keysToEvict(entries: readonly [string, unknown][], now: number, max = MAX_HASH_ENTRIES): string[] {
  const live: [string, number][] = [];
  const evict: string[] = [];
  for (const [key, value] of entries) {
    if (isEntry(value) && now - value.savedAt <= HASH_MAX_AGE_MS) live.push([key, value.savedAt]);
    else evict.push(key);
  }
  if (live.length > max) {
    live.sort((a, b) => b[1] - a[1]);
    evict.push(...live.slice(max).map(([key]) => key));
  }
  return evict;
}

/** A cache over a store that may never open (null): every call answers "unknown" and never throws. */
export function createHashCache(opened: Promise<HashStore | null>, now: () => number = Date.now): HashCache {
  const ready: Promise<HashStore | null> = opened
    .then(async (store) => {
      if (!store) return null;
      try {
        const stale = keysToEvict(await store.all(), now());
        if (stale.length > 0) await store.delete(stale);
      } catch {
        // a sweep that fails leaves the store usable
      }
      return store;
    })
    .catch(() => null);
  const attempt = async <T>(fn: (store: HashStore) => Promise<T>, fallback: T): Promise<T> => {
    try {
      const store = await ready;
      return store ? await fn(store) : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    lookup: (galleryId, file) =>
      attempt(async (store) => {
        const entry = await store.get(hashKey(galleryId, file));
        return isEntry(entry) && now() - entry.savedAt <= HASH_MAX_AGE_MS ? entry.sha256 : null;
      }, null),
    remember: (galleryId, file, sha256) => attempt((store) => store.put(hashKey(galleryId, file), { sha256, savedAt: now() }), undefined),
    forgetGallery: (galleryId) => attempt((store) => store.deletePrefix(`${galleryId}|`), undefined),
  };
}

/** A cache that knows nothing (no IndexedDB). */
export const NO_HASH_CACHE: HashCache = createHashCache(Promise.resolve(null));

const CACHE_KEY = '__memoriaHashCache';

/**
 * This browser's cache, opened once per page and kept on `globalThis` (AGENTS.md → Workspace rules).
 * On the server (a client component's first render) there is no IndexedDB, so it knows nothing.
 */
export function browserHashCache(): HashCache {
  const holder = globalThis as unknown as Record<string, HashCache | undefined>;
  holder[CACHE_KEY] ??= createHashCache(idbHashStore().catch(() => null));
  return holder[CACHE_KEY];
}

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** The IndexedDB adapter: null when IndexedDB is missing or the database will not open. */
export async function idbHashStore(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<HashStore | null> {
  if (!factory) return null;
  const db = await new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = factory.open(HASH_DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(HASH_STORE)) request.result.createObjectStore(HASH_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (!db) return null;
  const store = (mode: IDBTransactionMode) => db.transaction(HASH_STORE, mode).objectStore(HASH_STORE);
  const committed = (tx: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  return {
    get: async (key) => (await done(store('readonly').get(key))) as HashEntry | undefined,
    put: async (key, entry) => {
      const s = store('readwrite');
      s.put(entry, key);
      await committed(s.transaction);
    },
    all: async () => {
      const s = store('readonly');
      const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
      return keys.map((k, i) => [String(k), values[i] as HashEntry]);
    },
    delete: async (keys) => {
      const s = store('readwrite');
      for (const key of keys) s.delete(key);
      await committed(s.transaction);
    },
    deletePrefix: async (prefix) => {
      const s = store('readwrite');
      s.delete(IDBKeyRange.bound(prefix, `${prefix}￿`));
      await committed(s.transaction);
    },
  };
}
