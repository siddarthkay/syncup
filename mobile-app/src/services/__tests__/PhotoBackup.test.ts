import * as MediaLibrary from 'expo-media-library/legacy';
import { copyFile } from '../../fs/bridgeFs';
import { FolderStructure, runBackup } from '../PhotoBackup';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined) },
}));
jest.mock('expo-file-system/legacy', () => ({
  makeDirectoryAsync: jest.fn(async () => undefined),
  getInfoAsync: jest.fn(async () => ({ exists: false })),
}));
jest.mock('expo-media-library/legacy', () => ({
  MediaType: { photo: 'photo', video: 'video' },
  SortBy: { creationTime: 'creationTime' },
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getAssetsAsync: jest.fn(),
  getAssetInfoAsync: jest.fn(async () => ({ localUri: 'file:///dcim/a.jpg' })),
}));
jest.mock('../../fs/bridgeFs', () => ({ copyFile: jest.fn() }));

async function backUp(
  times: { creationTime: number; modificationTime: number },
  structure: FolderStructure,
) {
  jest.mocked(copyFile).mockClear();
  jest.mocked(MediaLibrary.getAssetsAsync).mockResolvedValue({
    assets: [{ id: '1', filename: 'a.jpg', uri: 'file:///dcim/a.jpg', ...times }],
    hasNextPage: false,
  } as never);
  await runBackup(
    {
      enabled: true,
      folderId: 'f',
      folderPath: '/sync',
      folderLabel: 'Photos',
      structure,
      mediaFilter: 'photo',
    },
    () => {},
  );
  const [, dst, time] = jest.mocked(copyFile).mock.calls[0];
  return { dst, time };
}

describe('runBackup on Android', () => {
  it('files a picture with no taken date under its modification date', async () => {
    const modified = new Date(2026, 11, 8, 12).getTime();
    const asset = { creationTime: 0, modificationTime: modified };

    expect(await backUp(asset, 'byDate')).toEqual({
      dst: '/sync/2026-12-08/a.jpg',
      time: modified,
    });
    expect((await backUp(asset, 'byYearMonth')).dst).toBe('/sync/2026/12/a.jpg');
  });

  it('keeps the date of a photo taken before September 2001', async () => {
    const taken = new Date(2000, 0, 1, 12).getTime();
    const asset = { creationTime: taken, modificationTime: Date.now() };

    expect(await backUp(asset, 'byDate')).toEqual({ dst: '/sync/2000-01-01/a.jpg', time: taken });
  });
});
