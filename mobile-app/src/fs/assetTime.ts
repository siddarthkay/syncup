// Some Android vendors store DATE_TAKEN in seconds. This is the year 2286 in
// seconds and April 1970 in milliseconds, so it tells the two apart.
const SECONDS_CUTOFF = 1e10;

/** Milliseconds since the epoch, or 0 when the library has no date. */
export function mediaTimeMs(raw: number | null | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
  return raw < SECONDS_CUTOFF ? raw * 1000 : raw;
}

/** Android has no taken date for screenshots and images saved from a chat. */
export function assetFileTimeMs(asset: {
  creationTime?: number | null;
  modificationTime?: number | null;
}): number {
  return mediaTimeMs(asset.creationTime) || mediaTimeMs(asset.modificationTime);
}
