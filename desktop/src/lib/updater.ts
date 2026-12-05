import { check, Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { getVersion } from '@tauri-apps/api/app';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  fetchMultiVersionReleaseNotes,
  type ReleaseNoteGroup,
} from './releaseNotes';

const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac');

export type UpdaterState =
  | { status: 'idle' }
  | { status: 'checking' }
  | {
      status: 'available';
      version: string;
      body?: string;
      date?: string;
      releaseNotes: ReleaseNoteGroup[];
      omittedReleaseCount: number;
    }
  | { status: 'downloading'; progress: number; version: string }
  | {
      status: 'ready';
      version: string;
      body?: string;
      date?: string;
      releaseNotes: ReleaseNoteGroup[];
      omittedReleaseCount: number;
    }
  | { status: 'installing'; version: string }
  | { status: 'error'; message: string; version?: string };

type Listener = (state: UpdaterState) => void;

let currentState: UpdaterState = { status: 'idle' };
let pendingUpdate: Update | null = null;
let readyUpdate: Update | null = null;
let installCompleted = false;
let cachedReleaseNotes: ReleaseNoteGroup[] = [];
let cachedOmittedReleaseCount = 0;
const listeners = new Set<Listener>();

function notify(state: UpdaterState) {
  currentState = state;
  listeners.forEach((fn) => {
    try {
      fn(state);
    } catch (e) {
      console.error('[AutoUpdater] Listener error:', e);
    }
  });
}

export function subscribeUpdater(fn: Listener) {
  listeners.add(fn);
  fn(currentState);
  return () => {
    listeners.delete(fn);
  };
}

const INITIAL_DELAY_MS = 3000;
const PERIODIC_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours

let initialized = false;
let checkTimer: ReturnType<typeof setTimeout> | null = null;
let onlineListenerAttached = false;

function scheduleNextCheck(delayMs: number = PERIODIC_CHECK_INTERVAL_MS) {
  if (checkTimer) {
    clearTimeout(checkTimer);
  }
  checkTimer = setTimeout(async () => {
    checkTimer = null;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      scheduleNextCheck(PERIODIC_CHECK_INTERVAL_MS);
      return;
    }
    await checkForUpdates();
    if (checkTimer === null && initialized) {
      scheduleNextCheck(PERIODIC_CHECK_INTERVAL_MS);
    }
  }, delayMs);
}

function handleOnline() {
  if (currentState.status === 'idle') {
    scheduleNextCheck(3000);
  }
}

/**
 * Stops periodic update checks and cleans up listeners.
 */
function stopAutoUpdater() {
  if (checkTimer) {
    clearTimeout(checkTimer);
    checkTimer = null;
  }
  if (onlineListenerAttached && typeof window !== 'undefined') {
    window.removeEventListener('online', handleOnline);
    onlineListenerAttached = false;
  }
  initialized = false;
}

/**
 * Initializes the background updater:
 * 1. Waits 3 seconds after boot so app launch is instant.
 * 2. Checks update endpoint quietly.
 * 3. Schedules recurring checks every 4 hours while running.
 */
export function initAutoUpdater(): () => void {
  if (initialized) return stopAutoUpdater;
  initialized = true;

  if (!onlineListenerAttached && typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    onlineListenerAttached = true;
  }

  scheduleNextCheck(INITIAL_DELAY_MS);
  return stopAutoUpdater;
}

/**
 * Checks for updates manually or on background boot
 */
export async function checkForUpdates() {
  if (
    currentState.status === 'checking' ||
    currentState.status === 'downloading' ||
    currentState.status === 'installing'
  ) {
    return null;
  }
  if ((currentState.status === 'ready' || installCompleted) && (readyUpdate || installCompleted)) {
    return null;
  }
  if (currentState.status === 'available' && pendingUpdate) {
    return pendingUpdate;
  }

  try {
    notify({ status: 'checking' });
    const update = await check();

    if (!update) {
      notify({ status: 'idle' });
      return null;
    }

    pendingUpdate = update;
    let currentVersion = update.currentVersion;
    if (!currentVersion) {
      try {
        currentVersion = await getVersion();
      } catch {
        currentVersion = '';
      }
    }
    const { releaseNotes, omittedReleaseCount } = await fetchMultiVersionReleaseNotes(
      currentVersion,
      update.version,
      { date: update.date, body: update.body }
    );
    cachedReleaseNotes = releaseNotes;
    cachedOmittedReleaseCount = omittedReleaseCount;

    notify({
      status: 'available',
      version: update.version,
      body: update.body,
      date: update.date,
      releaseNotes,
      omittedReleaseCount,
    });
    return update;
  } catch (err) {
    console.error('[AutoUpdater] Check failed:', err);
    notify({ status: 'idle' });
    return null;
  } finally {
    if (initialized) {
      scheduleNextCheck(PERIODIC_CHECK_INTERVAL_MS);
    }
  }
}

/**
 * Starts downloading the available update payload with streaming progress
 */
export async function startDownload() {
  if (!pendingUpdate || currentState.status === 'downloading' || currentState.status === 'ready') {
    return;
  }

  const update = pendingUpdate;
  notify({ status: 'downloading', progress: 0, version: update.version });

  let downloadedBytes = 0;
  let totalBytes = 0;

  try {
    await update.download((event) => {
      if (event.event === 'Started') {
        totalBytes = event.data.contentLength ?? 0;
      } else if (event.event === 'Progress') {
        downloadedBytes += event.data.chunkLength;
        const pct = totalBytes > 0 ? Math.round((downloadedBytes / totalBytes) * 100) : 0;
        notify({ status: 'downloading', progress: pct, version: update.version });
      } else if (event.event === 'Finished') {
        notify({ status: 'downloading', progress: 100, version: update.version });
      }
    });

    readyUpdate = update;
    pendingUpdate = null;
    installCompleted = false;
    notify({
      status: 'ready',
      version: update.version,
      body: update.body,
      date: update.date,
      releaseNotes: cachedReleaseNotes,
      omittedReleaseCount: cachedOmittedReleaseCount,
    });

    // On Windows/Linux, if the user doesn't click "Restart to update",
    // install the downloaded payload cleanly when the window is closed
    if (!isMac) {
      try {
        const appWindow = getCurrentWindow();
        await appWindow.onCloseRequested(async (event) => {
          if (readyUpdate) {
            event.preventDefault();
            try {
              await readyUpdate.install();
            } catch (err) {
              console.error('[AutoUpdater] Failed to install on exit:', err);
            }
          }
        });
      } catch (err) {
        console.warn('[AutoUpdater] Failed to attach onCloseRequested listener:', err);
      }
    }
  } catch (err) {
    console.error('[AutoUpdater] Download failed:', err);
    notify({
      status: 'available',
      version: update.version,
      body: update.body,
      date: update.date,
      releaseNotes: cachedReleaseNotes,
      omittedReleaseCount: cachedOmittedReleaseCount,
    });
  }
}

/**
 * Triggered when user explicitly clicks the restart / reload button
 */
export async function applyUpdateNow() {
  if ((!readyUpdate && !installCompleted) || currentState.status === 'installing') {
    return;
  }

  const version =
    readyUpdate?.version ??
    (currentState.status === 'error' ? currentState.version : undefined) ??
    '';

  notify({ status: 'installing', version });

  try {
    if (!installCompleted && readyUpdate) {
      await readyUpdate.install();
      installCompleted = true;
    }
    await relaunch();
  } catch (err) {
    console.error('[AutoUpdater] Failed to apply update and relaunch:', err);
    const message = err instanceof Error ? err.message : String(err);
    notify({ status: 'error', message, version: version || undefined });
  }
}

export function canRetryInstall(): boolean {
  return Boolean(readyUpdate || installCompleted);
}
