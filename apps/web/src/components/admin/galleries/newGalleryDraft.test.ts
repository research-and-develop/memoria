import { describe, expect, it } from 'vitest';

import { clearDraft, DRAFT_KEY, DRAFT_MAX_AGE_MS, parseDraft, readDraft, serializeDraft, writeDraft, type DraftFields, type DraftStorage } from './newGalleryDraft';

const NOW = Date.UTC(2026, 10, 26, 12);
const FIELDS: DraftFields = {
  title: 'Maria & Jonas',
  shootDate: '2026-06-14',
  clientName: 'Maria',
  clientEmail: 'maria@example.com',
  slugBase: 'maria-jonas',
  purpose: 'selection',
  access: 'password',
  delivery: 'protected',
  theme: 'dark',
  accent: 'plum',
  font: 'classic',
  grid: 'justified',
  sort: 'custom',
  welcome: 'Hello!',
  presetId: 'wedding',
  watermarkOn: true,
  display: { selection: { longEdge: 1600, quality: 80 }, sharing: { longEdge: 2560, quality: 85 } },
  thumb: { longEdge: 800, quality: 75 },
  proofingEnabled: true,
  included: '50',
  filenames: true,
  notes: false,
  retouch: false,
  identify: 'either',
  downloadMode: 'web',
  downloadPinOn: true,
};
const stored = (fields: Record<string, unknown>, savedAt = NOW, v = 1) => JSON.stringify({ v, savedAt, fields });

function memoryStorage(initial: Record<string, string> = {}): DraftStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => {
      data[k] = v;
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}
const throwing: DraftStorage = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
  removeItem: () => {
    throw new Error('SecurityError');
  },
};

describe('the New gallery draft', () => {
  it('round-trips every field', () => {
    expect(parseDraft(serializeDraft(FIELDS, NOW), NOW + 1000)).toEqual({ savedAt: NOW, fields: FIELDS });
  });

  it('never stores a password, even if one is handed in', () => {
    const raw = serializeDraft({ ...FIELDS, password: 'secret-horse-42' } as DraftFields, NOW);
    expect(raw).not.toContain('secret-horse-42');
    expect(Object.keys((JSON.parse(raw) as { fields: object }).fields)).not.toContain('password');
  });

  it.each([
    ['nothing stored', null],
    ['not JSON', '{oops'],
    ['another version', stored({ title: 'x' }, NOW, 2)],
    ['older than 7 days', stored({ title: 'x' }, NOW - DRAFT_MAX_AGE_MS - 1)],
    ['from the future', stored({ title: 'x' }, NOW + 120_000)],
    ['no fields', JSON.stringify({ v: 1, savedAt: NOW })],
    ['no valid field', stored({ title: 42, purpose: 'archive' })],
  ])('%s → no draft', (_, raw) => {
    expect(parseDraft(raw, NOW)).toBeNull();
  });

  it.each([
    ['purpose', 'archive'],
    ['access', 'invited'],
    ['theme', 'sepia'],
    ['grid', 'carousel'],
    ['sort', 'random'],
    ['title', 'x'.repeat(121)],
    ['shootDate', '14/06/2026'],
    ['slugBase', 'Not A Slug'],
    ['watermarkOn', 'yes'],
    ['display', { selection: { longEdge: 1600, quality: 80 } }],
    ['thumb', { longEdge: '800' }],
  ])('an invalid %s is left out; the other fields come back', (key, value) => {
    const draft = parseDraft(stored({ ...FIELDS, [key]: value }), NOW);
    expect(draft?.fields).not.toHaveProperty(key);
    expect(draft?.fields.clientName).toBe('Maria');
  });

  it('a 7-day-old draft still reads; read drops one that does not', () => {
    expect(parseDraft(stored({ title: 'x' }, NOW - DRAFT_MAX_AGE_MS), NOW)).not.toBeNull();
    const storage = memoryStorage({ [DRAFT_KEY]: stored({ title: 'x' }, NOW - DRAFT_MAX_AGE_MS - 1) });
    expect(readDraft(storage, NOW)).toBeNull();
    expect(storage.data).toEqual({});
  });

  it('write, read and clear through a storage', () => {
    const storage = memoryStorage();
    writeDraft(storage, FIELDS, NOW);
    expect(readDraft(storage, NOW)?.fields).toEqual(FIELDS);
    clearDraft(storage);
    expect(readDraft(storage, NOW)).toBeNull();
  });

  it('blocked or full storage, or none: no draft and no error', () => {
    expect(readDraft(throwing, NOW)).toBeNull();
    expect(() => writeDraft(throwing, FIELDS, NOW)).not.toThrow();
    expect(() => clearDraft(throwing)).not.toThrow();
    expect(readDraft(null, NOW)).toBeNull();
    expect(() => writeDraft(null, FIELDS, NOW)).not.toThrow();
  });
});
