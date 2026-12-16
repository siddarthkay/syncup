import { assetFileTimeMs, mediaTimeMs } from '../assetTime';

const DEC_8_2026 = Date.UTC(2026, 11, 8, 11, 57, 0); // 1.8e12, milliseconds
const JUNE_1995 = Date.UTC(1995, 5, 1); // 8.0e11, below the seconds cut-off

describe('mediaTimeMs', () => {
  it('keeps a millisecond value', () => {
    expect(mediaTimeMs(DEC_8_2026, false)).toBe(DEC_8_2026);
    expect(mediaTimeMs(DEC_8_2026, true)).toBe(DEC_8_2026);
  });

  it('reads a small value as seconds only when asked to', () => {
    expect(mediaTimeMs(DEC_8_2026 / 1000, true)).toBe(DEC_8_2026);
  });

  it('keeps a pre-2001 date on iOS, where the value is always milliseconds', () => {
    expect(mediaTimeMs(JUNE_1995, false)).toBe(JUNE_1995);
    expect(new Date(mediaTimeMs(JUNE_1995, false)).getUTCFullYear()).toBe(1995);
  });

  it('is 0 when the library has no date', () => {
    for (const raw of [0, -5, null, undefined, NaN, Infinity]) {
      expect(mediaTimeMs(raw, false)).toBe(0);
      expect(mediaTimeMs(raw, true)).toBe(0);
    }
  });
});

describe('assetFileTimeMs', () => {
  it('is the date the photo was taken', () => {
    // siddarthkay/syncup#98: taken on 8 Dec, edited and backed up later.
    const asset = { creationTime: DEC_8_2026, modificationTime: DEC_8_2026 + 86_400_000 };
    expect(assetFileTimeMs(asset, false)).toBe(DEC_8_2026);
  });

  it('falls back to the modification time when there is no taken date', () => {
    // Android: DATE_TAKEN is 0 for a picture without EXIF data.
    expect(assetFileTimeMs({ creationTime: 0, modificationTime: DEC_8_2026 }, true)).toBe(
      DEC_8_2026,
    );
  });

  it('is 0 when the asset has no usable date at all', () => {
    expect(assetFileTimeMs({ creationTime: 0, modificationTime: 0 }, true)).toBe(0);
    expect(assetFileTimeMs({}, false)).toBe(0);
  });
});
