import 'server-only';

import { batch, type Options } from '@repo/db/client';

import { auditStatement } from '@/lib/db/queries/audit_log';
import { upsertSiteSettingStatement } from '@/lib/db/queries/site_settings';

import { EMAIL_TEXT_DEFAULTS, parseEmailTexts, type EmailTexts } from './parseEmailTexts';
import { readSettingRow } from './readSettingRow';

export type { EmailTexts } from './parseEmailTexts';

/** The `site_settings` key of the client email texts (plan p04 T4.10). */
export const EMAIL_TEXTS_SETTING_KEY = 'email_texts';

/** The photographer's email texts, else the built-in words. Never throws; React-free (the relay reads it). */
export function readEmailTexts(opts?: Options): Promise<EmailTexts> {
  return readSettingRow(EMAIL_TEXTS_SETTING_KEY, (value) => parseEmailTexts(value, { stored: true }), () => structuredClone(EMAIL_TEXT_DEFAULTS), opts);
}

/** Save the texts and their audit row (the changed fields by name only, D4.12) in one batch. */
export async function saveEmailTexts(value: EmailTexts, fields: readonly string[], opts?: Options): Promise<void> {
  await batch(
    [
      upsertSiteSettingStatement(EMAIL_TEXTS_SETTING_KEY, value),
      auditStatement({ action: 'update', entity: 'site_settings', entityId: EMAIL_TEXTS_SETTING_KEY, summary: 'Changed the client email texts', details: { fields } }),
    ],
    opts,
  );
}

/** The fields a save changes, as `<template>.<field>` (never their words). */
export function changedEmailTextFields(before: EmailTexts, after: EmailTexts): string[] {
  return Object.keys(after).flatMap((template) =>
    (['subject', 'intro', 'signOff'] as const)
      .filter((field) => before[template as keyof EmailTexts]?.[field] !== after[template as keyof EmailTexts][field])
      .map((field) => `${template}.${field}`),
  );
}
