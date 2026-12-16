import { assetFileTimeMs, mediaTimeMs } from '../assetTime';

const DEC_8_2026 = Date.UTC(2026, 11, 8, 11, 57, 0); // 1.8e12, milliseconds
const JUNE_1995 = Date.UTC(1995, 5, 1);

describe('mediaTimeMs', () => {
  it.each([JUNE_1995, DEC_8_2026])('reads %d the same from milliseconds and seconds', (ms) => {
    expect(mediaTimeMs(ms)).toBe(ms);
    expect(mediaTimeMs(ms / 1000)).toBe(ms);
  });

  it('is 0 when the library has no date', () => {
    for (const raw of [0, -5, null, undefined, NaN, Infinity]) {
      expect(mediaTimeMs(raw)).toBe(0);
    }
  });
});

describe('assetFileTimeMs', () => {
  it('is the date the photo was taken', () => {
    // siddarthkay/syncup#98: taken on 8 Dec, edited and backed up later.
    const asset = { creationTime: DEC_8_2026, modificationTime: DEC_8_2026 + 86_400_000 };
    expect(assetFileTimeMs(asset)).toBe(DEC_8_2026);
  });

  it('falls back to the modification time when there is no taken date', () => {
    // Android: DATE_TAKEN is 0 for a picture without EXIF data.
    expect(assetFileTimeMs({ creationTime: 0, modificationTime: DEC_8_2026 })).toBe(DEC_8_2026);
  });

  it('is 0 when the asset has no usable date at all', () => {
    expect(assetFileTimeMs({ creationTime: 0, modificationTime: 0 })).toBe(0);
    expect(assetFileTimeMs({})).toBe(0);
  });
});
