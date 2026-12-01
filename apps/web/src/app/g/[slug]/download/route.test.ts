import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { POST } from './route';

/** The development host of `POST /g/<slug>/download` (plan p09 D9.5): 404 unless NEXTJS_ENV=development. */
let testDb: TestDb;
beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => resetTestPlatform());
afterAll(() => testDb.dispose());

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const post = () =>
  POST(
    new Request('http://localhost:3210/g/maria-jonas-k7x2qpm4rt/download', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ action: '0b9e6d3c-1f2a-4b5c-8d7e-9f0a1b2c3d4e', kind: 'all', size: 'full' }),
    }) as never,
  );

describe('the development host of the download route', () => {
  it.each([undefined, 'production'])('answers 404 when NEXTJS_ENV is %s', async (value) => {
    useTestPlatform({ db: testDb.db, env: { NEXTJS_ENV: value, SETTINGS_ENCRYPTION_KEY: KEY } });
    const res = await post();
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ errorCode: 'NOT_FOUND' });
  });

  it('runs the edge handler in development (no mp_ cookie → 401 NOT_IDENTIFIED)', async () => {
    useTestPlatform({ db: testDb.db, env: { NEXTJS_ENV: 'development', SETTINGS_ENCRYPTION_KEY: KEY } });
    const res = await post();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ errorCode: 'NOT_IDENTIFIED' });
  });
});
