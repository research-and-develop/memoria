import { isRetouchKind, type RetouchKind } from '../../proofing/retouch';

/**
 * The proof ops of `POST /g/<slug>/proof` (plan p07 D7.6, D7.7): pure, import-free but for the retouch
 * registry (also import-free), reached by `worker.ts`.
 *
 * - `parseProofOps(text)`: the body `{ v: 1, ops: [...] }`, ≤ 8 KB, 1–50 ops, each one of
 *   `{ op: 'heart', photo, on }`, `{ op: 'verdict', photo, value: 'approve'|'reject'|'none' }`,
 *   `{ op: 'list', list, photo, on }`, `{ op: 'retouch', photo, kind, on }`; ids are lower-case UUIDs;
 *   ≤ 3 named lists a flush. Anything else refuses the WHOLE flush (400, nothing written).
 * - `groupProofOps(ops)`: the last op wins per (op, photo, target); the winners are grouped by what
 *   they write, ONE set-based statement per group (proof.ts builds them over `json_each`). Ops set a
 *   state, never toggle it, so a retried flush is harmless.
 */
export const PROOF_MAX_OPS = 50;
export const PROOF_MAX_BYTES = 8 * 1024;
export const PROOF_MAX_LISTS = 3;

export type Verdict = 'approve' | 'reject' | 'none';
export type ProofOp =
  | { op: 'heart'; photo: string; on: boolean }
  | { op: 'verdict'; photo: string; value: Verdict }
  | { op: 'list'; list: string; photo: string; on: boolean }
  | { op: 'retouch'; photo: string; kind: RetouchKind; on: boolean };

export type ParseProofResult = { ok: true; ops: ProofOp[] } | { ok: false; message: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isId = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const keysAre = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).length === keys.length && keys.every((k) => k in o);

function parseOp(raw: unknown): ProofOp | null {
  if (!isRecord(raw) || !isId(raw.photo)) return null;
  const photo = raw.photo;
  switch (raw.op) {
    case 'heart':
      return keysAre(raw, ['op', 'photo', 'on']) && typeof raw.on === 'boolean' ? { op: 'heart', photo, on: raw.on } : null;
    case 'verdict':
      return keysAre(raw, ['op', 'photo', 'value']) && (raw.value === 'approve' || raw.value === 'reject' || raw.value === 'none')
        ? { op: 'verdict', photo, value: raw.value }
        : null;
    case 'list':
      return keysAre(raw, ['op', 'list', 'photo', 'on']) && isId(raw.list) && typeof raw.on === 'boolean' ? { op: 'list', list: raw.list, photo, on: raw.on } : null;
    case 'retouch':
      return keysAre(raw, ['op', 'photo', 'kind', 'on']) && isRetouchKind(raw.kind) && typeof raw.on === 'boolean'
        ? { op: 'retouch', photo, kind: raw.kind, on: raw.on }
        : null;
    default:
      return null;
  }
}

export function parseProofOps(text: string): ParseProofResult {
  // Bytes, not characters: the bound is on what the Worker reads and parses.
  if (new TextEncoder().encode(text).length > PROOF_MAX_BYTES) return { ok: false, message: 'Too many changes at once.' };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, message: 'The changes could not be read.' };
  }
  if (!isRecord(body) || body.v !== 1 || !Array.isArray(body.ops) || !keysAre(body, ['v', 'ops'])) return { ok: false, message: 'The changes could not be read.' };
  if (body.ops.length === 0 || body.ops.length > PROOF_MAX_OPS) return { ok: false, message: `Send 1 to ${PROOF_MAX_OPS} changes at a time.` };
  const ops: ProofOp[] = [];
  for (const raw of body.ops) {
    const op = parseOp(raw);
    if (!op) return { ok: false, message: 'A change could not be read.' };
    ops.push(op);
  }
  if (new Set(ops.flatMap((o) => (o.op === 'list' ? [o.list] : []))).size > PROOF_MAX_LISTS) {
    return { ok: false, message: `Change up to ${PROOF_MAX_LISTS} lists at a time.` };
  }
  return { ok: true, ops };
}

/** A winning op: its index in the request (for `refused[].i`) and what it targets. */
export type PhotoItem = { i: number; photo: string };
export type ListItem = PhotoItem & { list: string };
export type RetouchItem = PhotoItem & { kind: RetouchKind };

export type ProofGroups = {
  heartOn: PhotoItem[];
  heartOff: PhotoItem[];
  approve: PhotoItem[];
  reject: PhotoItem[];
  /** Verdict `none`: out of both lists. */
  clear: PhotoItem[];
  listOn: ListItem[];
  listOff: ListItem[];
  retouchOn: RetouchItem[];
  retouchOff: RetouchItem[];
  /** Indexes of ops overridden by a later op on the same target (applied: the later one decides). */
  superseded: number[];
};

const targetKey = (o: ProofOp): string => {
  switch (o.op) {
    case 'heart':
      return `heart|${o.photo}`;
    case 'verdict':
      return `verdict|${o.photo}`;
    case 'list':
      return `list|${o.list}|${o.photo}`;
    case 'retouch':
      return `retouch|${o.photo}|${o.kind}`;
  }
};

export function groupProofOps(ops: readonly ProofOp[]): ProofGroups {
  const winner = new Map<string, number>();
  ops.forEach((o, i) => winner.set(targetKey(o), i));
  const groups: ProofGroups = { heartOn: [], heartOff: [], approve: [], reject: [], clear: [], listOn: [], listOff: [], retouchOn: [], retouchOff: [], superseded: [] };
  ops.forEach((o, i) => {
    if (winner.get(targetKey(o)) !== i) {
      groups.superseded.push(i);
      return;
    }
    switch (o.op) {
      case 'heart':
        (o.on ? groups.heartOn : groups.heartOff).push({ i, photo: o.photo });
        break;
      case 'verdict':
        groups[o.value === 'approve' ? 'approve' : o.value === 'reject' ? 'reject' : 'clear'].push({ i, photo: o.photo });
        break;
      case 'list':
        (o.on ? groups.listOn : groups.listOff).push({ i, photo: o.photo, list: o.list });
        break;
      case 'retouch':
        (o.on ? groups.retouchOn : groups.retouchOff).push({ i, photo: o.photo, kind: o.kind });
        break;
    }
  });
  return groups;
}
