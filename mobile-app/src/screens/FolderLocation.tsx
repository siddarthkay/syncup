import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { Focusable } from '../components/Focusable';
import { colors } from '../components/ui';
import GoBridge from '../GoServerBridgeJSI';
import { pickExternalFolderWithICloudWarning } from '../fs/externalFolder';
import { AndroidLocalBrowser } from './AndroidLocalBrowser';
import { FolderPicker } from './FolderPicker';

const isAndroid = Platform.OS === 'android';

// Android TV ships a stub where the system folder picker would be: it opens,
// returns nothing and closes. The only way to a device folder there is All
// Files Access and the app's own browser.
const hasSystemPicker = !(isAndroid && Platform.isTV);

function allFilesAccessGranted(): boolean {
  if (!isAndroid) return true;
  try {
    return GoBridge.hasAllFilesAccess();
  } catch {
    return false;
  }
}

function lastSegment(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? '';
}

export interface FolderLocation {
  path: string;
  /** Outside the app's own storage: a device folder or a SAF tree. */
  isExternal: boolean;
  /** Name of the picked device folder; empty for app storage. */
  displayName: string;
  /** What the picker button shows for the current choice. */
  displayPath: string;
  /** A full-screen picker is up; the form behind it should hide meanwhile. */
  picking: boolean;
  foldersRoot: string;
  hasAllFilesAccess: boolean;
  sandboxPickerOpen: boolean;
  deviceBrowserOpen: boolean;
  clear: () => void;
  chooseAppStorage: (path: string) => void;
  pickDeviceFolder: () => void;
  pickWithSystemPicker: () => void;
  requestAllFilesAccess: () => void;
  openSandboxPicker: () => void;
  onDeviceBrowserPick: (path: string) => void;
  closePickers: () => void;
}

// The user grants All Files Access in system settings and comes back, so the
// answer can change every time the app returns to the foreground.
function useAllFilesAccess(visible: boolean): boolean {
  const [granted, setGranted] = useState(allFilesAccessGranted);
  useEffect(() => {
    if (!isAndroid) return;
    const refresh = () => setGranted(allFilesAccessGranted());
    if (visible) refresh();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => sub.remove();
  }, [visible]);
  return granted;
}

function shownPath(path: string, isExternal: boolean, displayName: string, foldersRoot: string) {
  if (!path) return '';
  if (isExternal) return displayName || 'Device folder';
  if (foldersRoot && path.startsWith(foldersRoot)) {
    return `folders${path.slice(foldersRoot.length) || '/'}`;
  }
  return path;
}

// Where a folder lives on this device, shared by the add and accept flows so
// that both offer the same three choices: a device folder through the app's
// own browser (needs All Files Access), one through the system picker, or a
// folder in app storage.
export function useFolderLocation(
  visible: boolean,
  foldersRoot: string,
  onError: (message: string) => void,
): FolderLocation {
  const [path, setPath] = useState('');
  const [isExternal, setIsExternal] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [sandboxPickerOpen, setSandboxPickerOpen] = useState(false);
  const [deviceBrowserOpen, setDeviceBrowserOpen] = useState(false);
  const hasAllFilesAccess = useAllFilesAccess(visible);

  const clear = useCallback(() => {
    setPath('');
    setIsExternal(false);
    setDisplayName('');
  }, []);

  const chooseAppStorage = useCallback((chosen: string) => {
    setPath(chosen);
    setIsExternal(false);
    setDisplayName('');
    setSandboxPickerOpen(false);
  }, []);

  const chooseDeviceFolder = (chosen: string, name: string) => {
    setPath(chosen);
    setIsExternal(true);
    setDisplayName(name || 'Device folder');
  };

  const pickWithSystemPicker = () => {
    try {
      pickExternalFolderWithICloudWarning(folder => {
        if (folder) chooseDeviceFolder(folder.path, folder.displayName);
      });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  const requestAllFilesAccess = () => {
    try {
      GoBridge.requestAllFilesAccess();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  // The app's own browser reaches the Download root and other places the
  // system picker refuses, so it comes first once All Files Access is there.
  const pickDeviceFolder = () => {
    if (isAndroid && hasAllFilesAccess) {
      setDeviceBrowserOpen(true);
    } else if (hasSystemPicker) {
      pickWithSystemPicker();
    } else {
      requestAllFilesAccess();
    }
  };

  return {
    path,
    isExternal,
    displayName,
    displayPath: shownPath(path, isExternal, displayName, foldersRoot),
    picking: sandboxPickerOpen || deviceBrowserOpen,
    foldersRoot,
    hasAllFilesAccess,
    sandboxPickerOpen,
    deviceBrowserOpen,
    clear,
    chooseAppStorage,
    pickDeviceFolder,
    pickWithSystemPicker,
    requestAllFilesAccess,
    openSandboxPicker: () => setSandboxPickerOpen(true),
    onDeviceBrowserPick: chosen => {
      setDeviceBrowserOpen(false);
      chooseDeviceFolder(chosen, lastSegment(chosen));
    },
    closePickers: () => {
      setSandboxPickerOpen(false);
      setDeviceBrowserOpen(false);
    },
  };
}

interface FieldProps {
  location: FolderLocation;
  /** Shown under the button once a device folder is picked. */
  externalHint: string;
  /** Shown under the button once a folder in app storage is picked. */
  sandboxHint: string;
}

function AllFilesAccessBanner({ onGrant }: { onGrant: () => void }) {
  const title = hasSystemPicker
    ? 'Unlock Downloads, Pictures, and more'
    : "Allow access to this device's folders";
  const text = hasSystemPicker
    ? "Android's system folder picker hides Downloads and other shared folders. Grant All Files Access to browse them directly."
    : 'A TV has no system folder picker. Grant All Files Access and SyncUp can browse the folders on this device itself.';
  return (
    <View style={styles.permBanner}>
      <Text style={styles.permBannerTitle}>{title}</Text>
      <Text style={styles.permBannerText}>{text}</Text>
      <Focusable style={styles.permBannerBtn} onPress={onGrant}>
        <Text style={styles.permBannerBtnText}>Grant All Files Access</Text>
      </Focusable>
    </View>
  );
}

export function FolderLocationField({ location, externalHint, sandboxHint }: FieldProps) {
  const { path, isExternal, hasAllFilesAccess } = location;
  let hint = 'Pick any folder on your device, or tap below to use app storage.';
  if (isExternal) hint = externalHint;
  else if (path) hint = sandboxHint;
  const offerAccess = isAndroid && !hasAllFilesAccess && !path;
  const offerSystemPicker = isAndroid && hasSystemPicker && hasAllFilesAccess && !isExternal;
  return (
    <>
      <Focusable
        style={[styles.pickerBtn, !path && styles.pickerBtnEmpty]}
        onPress={location.pickDeviceFolder}
      >
        <Text style={[styles.pickerBtnText, !path && styles.pickerBtnTextEmpty]} numberOfLines={2}>
          {location.displayPath || 'Pick a folder on this device…'}
        </Text>
        <Text style={styles.pickerArrow}>›</Text>
      </Focusable>
      <Text style={styles.hint}>{hint}</Text>
      {offerAccess && <AllFilesAccessBanner onGrant={location.requestAllFilesAccess} />}
      {offerSystemPicker && (
        <Focusable style={styles.altBtn} onPress={location.pickWithSystemPicker}>
          <Text style={styles.altBtnText}>Pick a cloud or SD-card folder (SAF)</Text>
        </Focusable>
      )}
      <Focusable
        style={styles.altBtn}
        onPress={isExternal ? location.clear : location.openSandboxPicker}
        disabled={!isExternal && !location.foldersRoot}
      >
        <Text style={styles.altBtnText}>Use app storage instead</Text>
      </Focusable>
    </>
  );
}

/** The full-screen pickers; they sit beside the form, not inside it. */
export function FolderLocationPickers({ location }: { location: FolderLocation }) {
  return (
    <>
      <FolderPicker
        visible={location.sandboxPickerOpen}
        rootPath={location.foldersRoot}
        initialPath={location.path || location.foldersRoot}
        onCancel={location.closePickers}
        onPick={location.chooseAppStorage}
      />
      {isAndroid && (
        <AndroidLocalBrowser
          visible={location.deviceBrowserOpen}
          onCancel={location.closePickers}
          onPick={location.onDeviceBrowserPick}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  pickerBtn: {
    backgroundColor: colors.card,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pickerBtnEmpty: { borderStyle: 'dashed' },
  pickerBtnText: { color: colors.text, fontSize: 14, flex: 1, fontFamily: 'Menlo' },
  pickerBtnTextEmpty: { color: colors.textDim, fontStyle: 'italic', fontFamily: undefined },
  pickerArrow: { color: colors.textDim, fontSize: 20 },
  hint: { color: colors.textDim, fontSize: 11, marginTop: 6, marginBottom: 16 },
  altBtn: {
    marginTop: 4,
    marginBottom: 12,
    paddingVertical: 8,
  },
  altBtnText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '500',
  },
  permBanner: {
    backgroundColor: colors.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginTop: 4,
    marginBottom: 12,
    gap: 8,
  },
  permBannerTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  permBannerText: {
    color: colors.textDim,
    fontSize: 12,
    lineHeight: 17,
  },
  permBannerBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  permBannerBtnText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
});
