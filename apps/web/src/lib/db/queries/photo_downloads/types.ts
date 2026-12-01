/** Mirrors `photo_downloads` (plan p09 D9.7): single downloads per photo, upserted (open question 5). */
export type PhotoDownloadRow = {
  photo_id: string;
  gallery_id: string;
  count: number;
  last_at: string;
};
