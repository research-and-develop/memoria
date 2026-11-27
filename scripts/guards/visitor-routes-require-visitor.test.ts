/**
 * Guard: every visitor API handler (`app/api/g/**`) calls `requireVisitor(req, slug)` FIRST (plan p07 D7.5).
 *
 * Visitor proofing writes skip Turnstile: they are authenticated by the signed per-gallery `mp_` cookie
 * that only the Turnstile-checked identify route mints, and `requireVisitor` checks same-origin, that
 * cookie, a rate limit, the gallery and its access before any work. One forgotten call is a write any
 * page on the web could make. The call must come before the body or the query is read (`req.json()`,
 * `searchParams`, …); `await params` may come first (the slug is its argument).
 *
 * Exempt, by handler: `access` (the password gate: Turnstile), `visitor` POST (identify: Turnstile, it
 * mints the cookie) and `visitor/forget` POST (it only clears the cookie, after same-origin). Every other
 * handler of those files is checked too: `visitor` PATCH (asked again, D7.23) needs the cookie.
 */
import { describe, expect, it } from 'vitest';

import { readSourceFiles, stripComments } from '@repo/core/testing/sourceIndex';

const VISITOR_API = /apps[\\/]web[\\/]src[\\/]app[\\/]api[\\/]g[\\/]\[slug\][\\/](.+)[\\/]route\.ts$/;
const EXEMPT: Record<string, readonly string[]> = {
  access: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  visitor: ['POST'],
  'visitor/forget': ['POST'],
};
const HANDLER_RE = /export const (GET|POST|PUT|PATCH|DELETE)\s*=\s*withErrorHandling\(\s*async\s*\(([^)]*)\)\s*=>\s*\{/g;
const BODY_ACCESS_RE = /req\.(json|formData|text|arrayBuffer|body)\b|searchParams|req\.nextUrl/;

/** The route's path under `api/g/[slug]/`, with forward slashes (`visitor/forget`), or null. */
export function visitorRoutePath(path: string): string | null {
  const m = VISITOR_API.exec(path);
  return m?.[1] ? m[1].replace(/\\/g, '/') : null;
}

export function handlerProblems(source: string, exempt: readonly string[] = []): string[] {
  const text = stripComments(source);
  const problems: string[] = [];
  for (const m of text.matchAll(HANDLER_RE)) {
    const method = m[1] ?? '';
    if (exempt.includes(method)) continue;
    const start = (m.index ?? 0) + m[0].length;
    const next = text.slice(start).search(/\nexport const /);
    const body = next === -1 ? text.slice(start) : text.slice(start, start + next);
    const gate = body.search(/await requireVisitor\(\s*req\s*,\s*slug\s*[,)]/);
    if (gate === -1) {
      problems.push(`${method}: no \`await requireVisitor(req, slug)\``);
      continue;
    }
    const access = body.search(BODY_ACCESS_RE);
    if (access !== -1 && access < gate) problems.push(`${method}: reads the request before requireVisitor`);
  }
  return problems;
}

describe('visitor API routes are gated by the mp_ cookie (plan p07 D7.5)', () => {
  const routes = readSourceFiles({ roots: ['apps/web/src/app/api'], extensions: ['.ts'] })
    .map((f) => ({ file: f, route: visitorRoutePath(f.absPath) }))
    .filter((r): r is { file: (typeof r)['file']; route: string } => r.route !== null);

  it('finds the visitor routes (else the walk passes for the wrong reason)', () => {
    expect(routes.map((r) => r.route)).toContain('access');
  });

  it('matches only route files under api/g/[slug]/', () => {
    expect(visitorRoutePath('apps/web/src/app/api/g/[slug]/visitor/forget/route.ts')).toBe('visitor/forget');
    expect(visitorRoutePath('apps\\web\\src\\app\\api\\g\\[slug]\\selection\\submit\\route.ts')).toBe('selection/submit');
    expect(visitorRoutePath('apps/web/src/app/api/admin/galleries/[id]/route.ts')).toBeNull();
    expect(visitorRoutePath('apps/web/src/app/api/g/[slug]/visitor/parse.ts')).toBeNull();
  });

  it('each handler calls requireVisitor before touching the request', () => {
    const offenders = routes.flatMap(({ file, route }) => handlerProblems(file.text, EXEMPT[route] ?? []).map((p) => `${file.path} → ${p}`));
    expect(offenders).toEqual([]);
  });

  it('catches the mistakes it is for', () => {
    const ok = `export const POST = withErrorHandling(async (req: NextRequest, { params }: Params) => {
      const { slug } = await params;
      const visitor = await requireVisitor(req, slug); if (!visitor.ok) return visitor.response;
      const body = await req.json();
    }, { route: 'POST /api/g/[slug]/x' });`;
    expect(handlerProblems(ok)).toEqual([]);
    expect(handlerProblems(ok.replace('requireVisitor(req, slug)', "requireVisitor(req, slug, 'notes')"))).toEqual([]);
    expect(handlerProblems(ok.replace('requireVisitor(req, slug)', 'requireVisitor(req, other)'))).toHaveLength(1);
    expect(handlerProblems(ok.replace('await requireVisitor(req, slug)', 'null'))).toEqual(['POST: no `await requireVisitor(req, slug)`']);
    const late = ok.replace('const body = await req.json();', '').replace('const { slug } = await params;', 'const { slug } = await params; const body = await req.json();');
    expect(handlerProblems(late)).toEqual(['POST: reads the request before requireVisitor']);
    const query = ok.replace('const { slug } = await params;', 'const { slug } = await params; const id = req.nextUrl.searchParams.get("photo_id");');
    expect(handlerProblems(query)).toEqual(['POST: reads the request before requireVisitor']);
    // Only the exempt method is skipped: a second handler in an exempt file is still checked.
    const both = `${ok.replace('await requireVisitor(req, slug)', 'null')}\n${ok.replace('POST', 'PATCH').replace("'POST", "'PATCH")}`;
    expect(handlerProblems(both, ['POST'])).toEqual([]);
    expect(handlerProblems(both.replace(/await requireVisitor\(req, slug\)/g, 'null'), ['POST'])).toEqual(['PATCH: no `await requireVisitor(req, slug)`']);
  });
});
