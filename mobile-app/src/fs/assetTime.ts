/**
 * A media-library timestamp as milliseconds since the epoch, or 0 when the
 * library has none.
 *
 * iOS always reports milliseconds. On Android the value is MediaStore's
 * DATE_TAKEN, which is milliseconds too, except that some vendors store
 * seconds there; `maybeSeconds` turns on the guess for that (anything that
 * would be before September 2001 as milliseconds is read as seconds). The
 * guess has to stay off on iOS, where a scanned photo dated 1995 is a real
 * millisecond value in exactly that range.
 */
export function mediaTimeMs(raw: number | null | undefined, maybeSeconds: boolean): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
  return maybeSeconds && raw < 1e12 ? raw * 1000 : raw;
}

/**
 * The date a backed-up copy of an asset should carry as its file time:
 * when the photo was taken, as the photo library shows it.
 *
 * Falls back to the asset's modification time when there is no taken date.
 * That happens on Android for pictures without EXIF data (screenshots,
 * images saved from a chat), where it is the date of the original file.
 * Returns 0 when neither is known; the copy is then dated now.
 */
export function assetFileTimeMs(
  asset: { creationTime?: number | null; modificationTime?: number | null },
  maybeSeconds: boolean,
): number {
  return (
    mediaTimeMs(asset.creationTime, maybeSeconds) ||
    mediaTimeMs(asset.modificationTime, maybeSeconds)
  );
}
