import { describe, expect, it } from 'vitest';

import { createHashCache, HASH_MAX_AGE_MS, hashKey, keysToEvict, NO_HASH_CACHE, type HashEntry, type HashStore } from './hashCache';

const NOW = Date.UTC(2026, 10, 26, 12);
const G = '00000000-0000-4000-8000-00000000000a';
const H = '00000000-0000-4000-8000-00000000000b';
const FILE = { name: 'IMG_0001.jpg', size: 24_000_000, lastModified: 1_780_000_000_000 };
const SHA = 'a'.repeat(64);

function mapStore(initial: [string, HashEntry][] = [], fail: Partial<Record<keyof HashStore, boolean>> = {}): HashStore & { map: Map<string, HashEntry> } {
  const map = new Map(initial);
  const guard = (op: keyof HashStore) => {
    if (fail[op]) throw new Error(`${op} failed`);
  };
  return {
    map,
    get: async (key) => (guard('get'), map.get(key)),
    put: async (key, entry) => {
      guard('put');
      map.set(key, entry);
    },
    all: async () => (guard('all'), [...map.entries()]),
    delete: async (keys) => {
      guard('delete');
      for (const k of keys) map.delete(k);
    },
    deletePrefix: async (prefix) => {
      guard('deletePrefix');
      for (const k of [...map.keys()]) if (k.startsWith(prefix)) map.delete(k);
    },
  };
}

describe('keysToEvict', () => {
  it.each([
    ['nothing to do', [['a', { sha256: SHA, savedAt: NOW }]], 3, []],
    ['older than 30 days', [['a', { sha256: SHA, savedAt: NOW - HASH_MAX_AGE_MS - 1 }], ['b', { sha256: SHA, savedAt: NOW - HASH_MAX_AGE_MS }]], 3, ['a']],
    ['not an entry', [['a', 'junk'], ['b', { sha256: 'short', savedAt: NOW }], ['c', { sha256: SHA }]], 3, ['a', 'b', 'c']],
    ['over the cap: the oldest go', [['a', { sha256: SHA, savedAt: NOW - 3 }], ['b', { sha256: SHA, savedAt: NOW - 1 }], ['c', { sha256: SHA, savedAt: NOW - 2 }]], 2, ['a']],
  ] as [string, [string, unknown][], number, string[]][])('%s', (_, entries, max, expected) => {
    expect(keysToEvict(entries, NOW, max).sort()).toEqual(expected);
  });
});

describe('the hash cache', () => {
  it('remembers per gallery and per file identity (name, size, modified time)', async () => {
    const store = mapStore();
    const cache = createHashCache(Promise.resolve(store), () => NOW);
    expect(await cache.lookup(G, FILE)).toBeNull();
    await cache.remember(G, FILE, SHA);
    expect(await cache.lookup(G, FILE)).toBe(SHA);
    expect(store.map.get(hashKey(G, FILE))).toEqual({ sha256: SHA, savedAt: NOW });
    expect(await cache.lookup(H, FILE)).toBeNull();
    expect(await cache.lookup(G, { ...FILE, lastModified: FILE.lastModified + 1 })).toBeNull();
    expect(await cache.lookup(G, { ...FILE, size: FILE.size + 1 })).toBeNull();
    expect(await cache.lookup(G, { ...FILE, name: 'IMG_0002.jpg' })).toBeNull();
  });

  it('stores the hash and the time only', async () => {
    const store = mapStore();
    await createHashCache(Promise.resolve(store), () => NOW).remember(G, FILE, SHA);
    expect(Object.keys(store.map.get(hashKey(G, FILE))!).sort()).toEqual(['savedAt', 'sha256']);
  });

  it('sweeps expired entries when it opens, and ignores one that expires later', async () => {
    const old = hashKey(G, { ...FILE, name: 'old.jpg' });
    const store = mapStore([
      [old, { sha256: SHA, savedAt: NOW - HASH_MAX_AGE_MS - 1 }],
      [hashKey(G, FILE), { sha256: SHA, savedAt: NOW - HASH_MAX_AGE_MS + 1000 }],
    ]);
    let now = NOW;
    const cache = createHashCache(Promise.resolve(store), () => now);
    expect(await cache.lookup(G, FILE)).toBe(SHA);
    expect(store.map.has(old)).toBe(false);
    now += 2000;
    expect(await cache.lookup(G, FILE)).toBeNull();
  });

  it('forgetGallery clears that gallery only', async () => {
    const store = mapStore();
    const cache = createHashCache(Promise.resolve(store), () => NOW);
    await cache.remember(G, FILE, SHA);
    await cache.remember(H, FILE, SHA);
    await cache.forgetGallery(G);
    expect(await cache.lookup(G, FILE)).toBeNull();
    expect(await cache.lookup(H, FILE)).toBe(SHA);
  });

  it.each([
    ['no store (no IndexedDB)', () => Promise.resolve(null)],
    ['a store that failed to open', () => Promise.reject(new Error('InvalidStateError'))],
    ['a store whose every call fails', () => Promise.resolve(mapStore([], { get: true, put: true, all: true, delete: true, deletePrefix: true }))],
  ] as [string, () => Promise<HashStore | null>][])('%s: knows nothing and never throws', async (_, opened) => {
    const cache = createHashCache(opened(), () => NOW);
    await expect(cache.remember(G, FILE, SHA)).resolves.toBeUndefined();
    await expect(cache.lookup(G, FILE)).resolves.toBeNull();
    await expect(cache.forgetGallery(G)).resolves.toBeUndefined();
  });

  it('NO_HASH_CACHE knows nothing', async () => {
    await NO_HASH_CACHE.remember(G, FILE, SHA);
    expect(await NO_HASH_CACHE.lookup(G, FILE)).toBeNull();
  });
});
