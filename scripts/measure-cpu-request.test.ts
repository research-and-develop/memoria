import { describe, expect, it } from 'vitest';

import { COOKIE_ENV, readMeasureCookie, requestHeaders, tailEnv } from './measure-cpu-request.mjs';

const SECRET = 'v1.1.1798000000.c2VjcmV0LW1hYy12YWx1ZQ';

describe('readMeasureCookie', () => {
  it.each([
    ['unset', {}, { cookie: null }],
    ['empty', { [COOKIE_ENV]: '' }, { cookie: null }],
    ['blank', { [COOKIE_ENV]: '   ' }, { cookie: null }],
    ['one cookie, trimmed', { [COOKIE_ENV]: ` mg_0123456789ab=${SECRET} ` }, { cookie: `mg_0123456789ab=${SECRET}` }],
    ['two cookies', { [COOKIE_ENV]: `mg_0123456789ab=${SECRET}; mv=v1.x.y` }, { cookie: `mg_0123456789ab=${SECRET}; mv=v1.x.y` }],
  ] as const)('%s', (_label, env, result) => {
    expect(readMeasureCookie(env)).toEqual(result);
  });

  it.each([
    ['a line break (header injection)', `mg_0123456789ab=${SECRET}\r\nx-evil: 1`],
    ['a NUL', `mg_0123456789ab=${SECRET}\0`],
    ['no name=value', SECRET],
    ['an empty name', `=${SECRET}`],
    ['a pair without =', `mg_0123456789ab=${SECRET}; junk`],
  ])('%s → an error that names the variable, never the value', (_label, value) => {
    const result = readMeasureCookie({ [COOKIE_ENV]: value });
    expect(result).toHaveProperty('error');
    const { error } = result as { error: string };
    expect(error).toContain(COOKIE_ENV);
    expect(error).not.toContain(SECRET);
  });
});

describe('requestHeaders', () => {
  it.each([
    ['nothing extra', { version: null, cookie: null }, { 'cache-control': 'no-cache' }],
    ['a version', { version: 'abc', cookie: null }, { 'cache-control': 'no-cache', 'Cloudflare-Workers-Version-Overrides': 'memoria="abc"' }],
    ['a cookie', { version: null, cookie: 'mg_x=1' }, { 'cache-control': 'no-cache', cookie: 'mg_x=1' }],
  ] as const)('%s', (_label, opts, headers) => {
    expect(requestHeaders({ worker: 'memoria', ...opts })).toEqual(headers);
  });
});

describe('tailEnv', () => {
  it('drops the cookie, keeps the rest (the credentials)', () => {
    const env = { [COOKIE_ENV]: 'mg_x=1', CLOUDFLARE_API_TOKEN: 't', PATH: '/bin' };
    expect(tailEnv(env)).toEqual({ CLOUDFLARE_API_TOKEN: 't', PATH: '/bin' });
    expect(env).toHaveProperty(COOKIE_ENV);
  });
});
