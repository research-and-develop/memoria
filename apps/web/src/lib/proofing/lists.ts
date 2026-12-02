import 'server-only';

import { AppError } from '@repo/core/error';
import { batch, run, type Options } from '@repo/db/client';

import { deleteNamedListStatements, insertNamedListStatement, NAMED_LISTS_MAX, namedListFacts, renameNamedListStatement } from '@/lib/db/queries/favorite_lists';

import type { VisitorList } from './state';
import type { VisitorContext } from './visitorRequest';

/**
 * A visitor's named lists (plan p07 D7.17, T7.11): create, rename, delete their own. The caps are in
 * the writes (≤ 10 a visitor, no two with one name); a refusal reads its reason after. Membership goes
 * through the proof ops; lists never lock and are never submitted. Sharing is T7.12.
 */
const notFound = () => new AppError('List not found', 'NOT_FOUND', { status: 404, message: 'This list no longer exists.' });

async function refusal(visitor: VisitorContext, name: string, except: string | undefined, opts?: Options): Promise<AppError> {
  const facts = await namedListFacts({ visitorId: visitor.visitorId, galleryId: visitor.gallery.id, name, except }, opts);
  if (facts.taken) return new AppError('List name taken', 'LIST_NAME_TAKEN', { status: 409, field: 'name', message: 'You already have a list with that name.' });
  if (!except && facts.count >= NAMED_LISTS_MAX) {
    return new AppError('Too many lists', 'LIST_LIMIT', { status: 409, field: 'name', message: `You can have up to ${NAMED_LISTS_MAX} lists.` });
  }
  return notFound();
}

export async function createList(visitor: VisitorContext, name: string, now: Date, opts?: Options): Promise<VisitorList> {
  const id = crypto.randomUUID();
  const result = await run(insertNamedListStatement({ id, visitorId: visitor.visitorId, galleryId: visitor.gallery.id, name, now: now.toISOString() }), opts);
  if (result.changes === 0) throw await refusal(visitor, name, undefined, opts);
  return { id, name, shared: false, photos: [] };
}

export async function renameList(visitor: VisitorContext, id: string, name: string, now: Date, opts?: Options): Promise<{ id: string; name: string }> {
  const result = await run(renameNamedListStatement({ id, visitorId: visitor.visitorId, galleryId: visitor.gallery.id, name, now: now.toISOString() }), opts);
  if (result.changes === 0) throw await refusal(visitor, name, id, opts);
  return { id, name };
}

export async function deleteList(visitor: VisitorContext, id: string, opts?: Options): Promise<void> {
  const [, list] = await batch(deleteNamedListStatements({ id, visitorId: visitor.visitorId, galleryId: visitor.gallery.id }), opts);
  if (!list || list.changes === 0) throw notFound();
}
