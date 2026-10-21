import { check, Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { getCurrentWindow } from '@tauri-apps/api/window';

const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac');

export type UpdaterState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available'; version: string; body?: string }
  | { status: 'downloading'; progress: number; version: string }
  | { status: 'ready'; version: string; body?: string };

type Listener = (state: UpdaterState) => void;

let currentState: UpdaterState = { status: 'idle' };
let pendingUpdate: Update | null = null;
let readyUpdate: Update | null = null;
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

let initialized = false;

/**
 * Initializes the background updater:
 * 1. Waits 3 seconds after boot so app launch is instant.
 * 2. Checks update endpoint quietly.
 * 3. If an update exists, marks it available (does not download until user clicks).
 */
export async function initAutoUpdater() {
  if (initialized) return;
  initialized = true;

  // Grace delay so initial render and window startup are completely unimpeded
  await new Promise((r) => setTimeout(r, 3000));
  await checkForUpdates();
}

/**
 * Checks for updates manually or on background boot
 */
export async function checkForUpdates() {
  if (currentState.status === 'checking' || currentState.status === 'downloading') {
    return;
  }
  if (currentState.status === 'ready' && readyUpdate) {
    return;
  }

  try {
    notify({ status: 'checking' });
    const update = await check();

    if (!update) {
      notify({ status: 'idle' });
      return null;
    }

    pendingUpdate = update;
    notify({ status: 'available', version: update.version, body: update.body });
    return update;
  } catch (err) {
    console.error('[AutoUpdater] Check failed:', err);
    notify({ status: 'idle' });
    return null;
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
        readyUpdate = update;
        pendingUpdate = null;
        notify({ status: 'ready', version: update.version, body: update.body });
      }
    });

    if (!readyUpdate) {
      readyUpdate = update;
      pendingUpdate = null;
      notify({ status: 'ready', version: update.version, body: update.body });
    }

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
    notify({ status: 'available', version: update.version, body: update.body });
  }
}

/**
 * Triggered when user explicitly clicks the restart / reload button
 */
export async function applyUpdateNow() {
  if (!readyUpdate) return;
  try {
    await readyUpdate.install();
    await relaunch();
  } catch (err) {
    console.error('[AutoUpdater] Failed to apply update and relaunch:', err);
  }
}
