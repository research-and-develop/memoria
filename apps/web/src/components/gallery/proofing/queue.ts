import { PROOF_MAX_LISTS, type ProofOp } from '@/lib/edge/gallery/proofOps';

/**
 * The browser's queue of proof ops (plan p07 D7.6): pure. Keyed by target (op, photo, list, kind); the
 * last op wins. An op that brings a target back to what the server last confirmed is not sent at all
 * (an undo before the flush costs nothing). Ops SET a state, so a retried flush is harmless.
 */
export const FLUSH_MAX_OPS = 50;
export const FLUSH_DELAY_MS = 800;
export const RETRY_DELAYS_MS = [1000, 5000, 15000] as const;

export type Queue = ReadonlyMap<string, ProofOp>;

export function opKey(op: ProofOp): string {
  switch (op.op) {
    case 'heart':
      return `heart|${op.photo}`;
    case 'verdict':
      return `verdict|${op.photo}`;
    case 'list':
      return `list|${op.list}|${op.photo}`;
    case 'retouch':
      return `retouch|${op.photo}|${op.kind}`;
  }
}

/** Queue `op`, or drop the target's queued op when `op` only restores the confirmed state. */
export function enqueue(queue: Queue, op: ProofOp, confirmed: (op: ProofOp) => boolean): Queue {
  const next = new Map(queue);
  const key = opKey(op);
  next.delete(key);
  if (!confirmed(op)) next.set(key, op);
  return next;
}

/**
 * The oldest ≤ 50 ops to send, and what stays queued. A flush touches at most 3 named lists (the edge
 * refuses the whole flush otherwise, D7.7): an op of a 4th list waits for the next one, in order.
 */
export function takeBatch(queue: Queue, max = FLUSH_MAX_OPS): { batch: ProofOp[]; rest: Queue } {
  const batch: ProofOp[] = [];
  const rest = new Map<string, ProofOp>();
  const lists = new Set<string>();
  for (const [key, op] of queue) {
    const listFull = op.op === 'list' && !lists.has(op.list) && lists.size >= PROOF_MAX_LISTS;
    if (batch.length >= max || listFull) {
      rest.set(key, op);
      continue;
    }
    if (op.op === 'list') lists.add(op.list);
    batch.push(op);
  }
  return { batch, rest };
}

/**
 * A batch that did not go through goes back in front, unless a newer op for the same target was queued
 * meanwhile (it decides).
 */
export function requeue(queue: Queue, batch: readonly ProofOp[]): Queue {
  const next = new Map<string, ProofOp>();
  for (const op of batch) if (!queue.has(opKey(op))) next.set(opKey(op), op);
  for (const [key, op] of queue) next.set(key, op);
  return next;
}
