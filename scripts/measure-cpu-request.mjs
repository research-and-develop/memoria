/**
 * What `measure-cpu.mjs` sends with each request, apart from the URL (pure, tested).
 *
 * A cookie comes from the environment, never argv (it would land in the shell's history and in the
 * process list): `read -rs MEASURE_COOKIE && export MEASURE_COOKIE`, then `npm run measure:cpu -- <url>`. It is sent as the
 * `Cookie` header and never printed: errors name the variable, not its value. Requests stay GETs.
 */
export const COOKIE_ENV = 'MEASURE_COOKIE';

/**
 * The cookie from the environment: `{ cookie: null }` when unset or empty, `{ error }` when it cannot
 * be a `Cookie` header (a line break or NUL would split the header; no `=` is no cookie).
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {{ cookie: string | null } | { error: string }}
 */
export function readMeasureCookie(env) {
  const value = env[COOKIE_ENV]?.trim() ?? '';
  if (!value) return { cookie: null };
  if (/[\r\n\0]/.test(value)) return { error: `${COOKIE_ENV} must be one line (name=value; name2=value2)` };
  if (!value.split(';').every((pair) => /^[^\s=]+=/.test(pair.trim()))) {
    return { error: `${COOKIE_ENV} must be name=value pairs, e.g. mg_<id>=<value> as the browser shows it` };
  }
  return { cookie: value };
}

/**
 * The headers of every measured (and warm-up) request.
 * @param {{ worker: string; version: string | null; cookie: string | null }} opts
 * @returns {Record<string, string>}
 */
export function requestHeaders({ worker, version, cookie }) {
  /** @type {Record<string, string>} */
  const headers = { 'cache-control': 'no-cache' };
  if (version) headers['Cloudflare-Workers-Version-Overrides'] = `${worker}="${version}"`;
  if (cookie) headers.cookie = cookie;
  return headers;
}

/**
 * The environment for the `wrangler tail` child: everything but the cookie, which it has no use for.
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {Record<string, string | undefined>}
 */
export function tailEnv(env) {
  const { [COOKIE_ENV]: _cookie, ...rest } = env;
  return rest;
}
