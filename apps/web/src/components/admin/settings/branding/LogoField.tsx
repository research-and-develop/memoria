'use client';

import { useEffect, useId, useState } from 'react';

import { Button } from '@repo/ui/button';
import { useApi } from '@repo/ui/hooks/useApi';
import { Caption, Label, Text } from '@repo/ui/typography';

import { readImageSize } from '@/lib/images/imageSize';
import { putToSignedUrl, type SignedUpload } from '@/lib/images/upload';
import { isLogoImageType, LOGO_MAX_BYTES, LOGO_MAX_PX, type LogoRef, type LogoSlot } from '@/lib/settings/parseLogo';

type Upload = { status: 'idle' } | { status: 'uploading'; progress: number } | { status: 'ready' } | { status: 'error'; message: string };

const COPY: Record<LogoSlot, { label: string; hint: string }> = {
  light: { label: 'For light backgrounds', hint: 'Usually a dark logo. Used on light galleries and in emails.' },
  dark: { label: 'For dark backgrounds', hint: 'Usually a light logo. Used on dark galleries.' },
};

/**
 * One logo slot of Settings → Branding (plan p04 T4.8, D4.17): the image on the background it is for,
 * a file picker that uploads on choice (mint → PUT; saved with the form's Save) and Remove. Its own
 * `useApi`, so the two slots upload independently.
 */
export function LogoField({
  slot,
  value,
  savedUrl,
  canUse,
  studioName,
  onChange,
}: {
  slot: LogoSlot;
  value: LogoRef | null;
  /** Where the saved image loads from (null when none is saved, or it cannot be shown). */
  savedUrl: string | null;
  canUse: boolean;
  studioName: string;
  onChange: (ref: LogoRef | null) => void;
}) {
  const id = useId();
  const [upload, setUpload] = useState<Upload>({ status: 'idle' });
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const mint = useApi<{ key: string; upload: SignedUpload }>('/api/admin/settings/branding/logo/upload', { method: 'POST' });
  useEffect(() => () => (localUrl ? URL.revokeObjectURL(localUrl) : undefined), [localUrl]);

  const shown = value ? (localUrl ?? savedUrl) : null;
  const uploading = upload.status === 'uploading';

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (!isLogoImageType(file.type)) return setUpload({ status: 'error', message: 'Choose a PNG or WebP image.' });
    if (file.size > LOGO_MAX_BYTES) return setUpload({ status: 'error', message: 'The logo must be at most 1 MB.' });
    setUpload({ status: 'uploading', progress: 0 });
    let size: { w: number; h: number };
    try {
      size = await readImageSize(file);
    } catch {
      return setUpload({ status: 'error', message: 'This image could not be read. Try another file.' });
    }
    if (size.w > LOGO_MAX_PX || size.h > LOGO_MAX_PX) return setUpload({ status: 'error', message: `The logo must be at most ${LOGO_MAX_PX} px on each side.` });
    const minted = await mint.execute({ contentType: file.type, size: file.size });
    if (minted.error || !minted.data) {
      const message = minted.error?.details?.message;
      return setUpload({ status: 'error', message: typeof message === 'string' ? message : 'Could not start the upload. Try again.' });
    }
    try {
      await putToSignedUrl(file, minted.data.upload, { onProgress: (progress) => setUpload({ status: 'uploading', progress }) });
    } catch {
      return setUpload({ status: 'error', message: 'The upload failed. Check your connection and try again.' });
    }
    setLocalUrl(URL.createObjectURL(file));
    onChange({ key: minted.data.key, width: size.w, height: size.h, contentType: file.type });
    setUpload({ status: 'ready' });
  };

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${id}-file`}>{COPY[slot].label}</Label>
      <Caption id={`${id}-hint`}>{COPY[slot].hint}</Caption>
      <div
        data-gallery-theme={slot}
        className="flex h-20 items-center justify-center rounded-control border border-line bg-ground px-4"
      >
        {shown ? (
          <img src={shown} alt={`Your logo on a ${slot} background`} className="max-h-10 max-w-40 object-contain" />
        ) : (
          <Text size="body-sm" tone="muted">
            {value ? 'Saved' : `No logo: “${studioName}” is shown`}
          </Text>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input
          id={`${id}-file`}
          aria-describedby={`${id}-hint`}
          type="file"
          accept="image/png,image/webp"
          disabled={!canUse || uploading}
          onChange={(e) => void onFile(e.target.files?.[0])}
          className="min-w-0 font-sans text-body text-ink file:mr-3 file:min-h-11 file:rounded-button file:border file:border-line-control file:bg-surface file:px-4 file:font-semibold file:text-ink disabled:opacity-50"
        />
        {value ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setLocalUrl(null);
              setUpload({ status: 'idle' });
              onChange(null);
            }}
          >
            Remove
          </Button>
        ) : null}
      </div>
      <div aria-live="polite">
        {uploading ? <Caption>Uploading… {Math.round(upload.progress * 100)} %</Caption> : null}
        {upload.status === 'ready' ? <Caption>Uploaded. Save to use it.</Caption> : null}
        {upload.status === 'error' ? (
          <Text as="p" size="body-sm" className="text-danger">
            {upload.message}
          </Text>
        ) : null}
      </div>
    </div>
  );
}
