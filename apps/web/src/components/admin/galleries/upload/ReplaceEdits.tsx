"use client";

import { useId, useMemo, useRef, useState } from "react";

import { Button } from "@repo/ui/button";
import { Dialog } from "@repo/ui/dialog";
import { Select } from "@repo/ui/input";
import { Caption, Heading, Text } from "@repo/ui/typography";

import type { DroppedFile } from "@/lib/images/folders";
import type { ProcessOptions } from "@/lib/images/process";
import { UploadApiError } from "@/lib/images/uploader";
import { postJson, uploaderFor } from "@/lib/images/uploaderStore";

import { DropZone } from "./DropZone";
import { plural } from "./format";

/** One photo as the match route answers it (`lib/galleries/revisions.ts` → `MatchPhoto`). */
export type MatchPhoto = {
  photoId: string;
  filename: string;
  setId: string;
  rev: string;
  thumb: string | null;
};
type MatchAnswer = {
  name: string;
  photo?: MatchPhoto;
  candidates?: MatchPhoto[];
};
type Row = { key: number; file: File; answer: MatchAnswer; pick: string };

/** Names per match request (= the route's `MATCH_BATCH`). */
const MATCH_BATCH = 500;
const ACCEPT = "image/jpeg,image/png,image/webp";

/** Queue one edited file for one photo: the gallery's uploader shows it in the upload panel. */
function queueReplace(
  galleryId: string,
  options: ProcessOptions,
  file: File,
  photo: { photoId: string; rev: string; setId: string },
) {
  uploaderFor(galleryId).add([{ file, set: null }], {
    galleryId,
    setId: photo.setId,
    options,
    revision: { kind: "replace", photoId: photo.photoId, baseRev: photo.rev },
  });
}

/**
 * The rows that will replace a photo: matched, or picked among candidates; a photo chosen by two files
 * goes to the first. Pure.
 */
export function chosenReplacements(
  rows: readonly Row[],
): { row: Row; photo: MatchPhoto }[] {
  const taken = new Set<string>();
  const out: { row: Row; photo: MatchPhoto }[] = [];
  for (const row of rows) {
    if (!row.pick || taken.has(row.pick)) continue;
    const photo =
      row.answer.photo?.photoId === row.pick
        ? row.answer.photo
        : row.answer.candidates?.find((c) => c.photoId === row.pick);
    if (!photo) continue;
    taken.add(row.pick);
    out.push({ row, photo });
  }
  return out;
}

/**
 * *Replace with edited…* (plan p05 M5, T5.12): drop the edits, see which photo each one replaces
 * (matched by filename, `editMatch.ts`), pick one where several share a name, then replace. The photos
 * keep their place, favourites and notes; the upload panel shows the progress.
 */
export function ReplaceEditsButton({
  galleryId,
  options,
  sets,
}: {
  galleryId: string;
  options: ProcessOptions | null;
  sets: readonly { id: string; name: string }[];
}) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextKey = useRef(1);
  const chosen = useMemo(() => chosenReplacements(rows), [rows]);
  const setName = (id: string) => sets.find((s) => s.id === id)?.name ?? "";

  const close = () => {
    setOpen(false);
    setRows([]);
    setError(null);
  };

  async function onFiles(files: DroppedFile[]) {
    setBusy(true);
    setError(null);
    try {
      const answers: MatchAnswer[] = [];
      for (let i = 0; i < files.length; i += MATCH_BATCH) {
        const names = files.slice(i, i + MATCH_BATCH).map((f) => f.file.name);
        answers.push(
          ...(await postJson<MatchAnswer[]>(
            `/api/admin/galleries/${galleryId}/revisions/match`,
            { names },
            new AbortController().signal,
          )),
        );
      }
      setRows((previous) => [
        ...previous,
        ...files.map((f, i) => ({
          key: nextKey.current++,
          file: f.file,
          answer: answers[i]!,
          pick: answers[i]!.photo?.photoId ?? "",
        })),
      ]);
    } catch (e) {
      setError(
        e instanceof UploadApiError
          ? e.message
          : "The files could not be matched. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  function replace() {
    if (!options) return;
    for (const { row, photo } of chosen)
      queueReplace(galleryId, options, row.file, photo);
    close();
  }

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled={!options}
        onClick={() => setOpen(true)}
      >
        Replace with edited…
      </Button>
      <Dialog
        open={open}
        onClose={close}
        aria-labelledby={titleId}
        className="max-w-xl"
      >
        {/* Only while open: a closed dialog keeps no second drop zone in the page. */}
        {open ? (
          <div className="flex flex-col gap-4">
            <Heading level={2} size="title" id={titleId}>
              Replace with edited versions
            </Heading>
            <Caption>
              Each file replaces the photo with the same name
              (“IMG_0042-edit.jpg” replaces “IMG_0042.jpg”). The photo keeps its
              place, its favourites and its notes; your client sees the edit.
            </Caption>
            <DropZone
              onFiles={(files) => void onFiles(files)}
              disabled={busy}
              folders="Edits in folders are matched by filename too."
            />
            {error ? (
              <Text size="body-sm" tone="danger" role="alert">
                {error}
              </Text>
            ) : null}
            {rows.length > 0 ? (
              <ul
                aria-label="Edited files"
                className="flex max-h-80 flex-col divide-y divide-line overflow-y-auto rounded-control border border-line"
              >
                {rows.map((row) => (
                  <li
                    key={row.key}
                    className="flex flex-wrap items-center gap-3 px-3 py-2"
                  >
                    <MatchThumb
                      photo={
                        row.answer.photo ??
                        row.answer.candidates?.find(
                          (c) => c.photoId === row.pick,
                        ) ??
                        null
                      }
                    />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <Text size="body-sm" className="break-all">
                        {row.file.name}
                      </Text>
                      {row.answer.photo ? (
                        <Caption>
                          Replaces {row.answer.photo.filename} ·{" "}
                          {setName(row.answer.photo.setId)}
                        </Caption>
                      ) : row.answer.candidates ? (
                        <Select
                          aria-label={`Photo that ${row.file.name} replaces`}
                          value={row.pick}
                          onChange={(e) =>
                            setRows((rs) =>
                              rs.map((r) =>
                                r.key === row.key
                                  ? { ...r, pick: e.target.value }
                                  : r,
                              ),
                            )
                          }
                          className="mt-1"
                        >
                          <option value="">Pick the photo…</option>
                          {row.answer.candidates.map((c) => (
                            <option key={c.photoId} value={c.photoId}>
                              {c.filename} · {setName(c.setId)}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Caption>No photo with this name: left out.</Caption>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
            {rows.length > 0 && chosen.length < rows.length ? (
              <Caption role="status">
                {plural(rows.length - chosen.length, "file is", "files are")}{" "}
                left out (no match, not picked, or the same photo twice).
              </Caption>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button
                disabled={busy || chosen.length === 0 || !options}
                onClick={replace}
              >
                {chosen.length === 0
                  ? "Replace"
                  : `Replace ${plural(chosen.length, "photo", "photos")}`}
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}

function MatchThumb({ photo }: { photo: MatchPhoto | null }) {
  return (
    <span className="size-12 shrink-0 overflow-hidden rounded-control bg-wash">
      {photo?.thumb ? (
        <img src={photo.thumb} alt="" className="size-full object-cover" />
      ) : null}
    </span>
  );
}

/** *Replace…* for one selected photo (the manual pick, T5.12): choose its edited file. */
export function ReplacePhotoButton({
  galleryId,
  options,
  photo,
}: {
  galleryId: string;
  options: ProcessOptions | null;
  photo: { id: string; rev: string; setId: string; filename: string };
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled={!options}
        title={`Replace ${photo.filename} with an edited version`}
        onClick={() => input.current?.click()}
      >
        Replace…
      </Button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        aria-label={`Edited version of ${photo.filename}`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file && options)
            queueReplace(galleryId, options, file, {
              photoId: photo.id,
              rev: photo.rev,
              setId: photo.setId,
            });
        }}
      />
    </>
  );
}
