export interface ServerTimeSyncState {
  isSynced: boolean;
  offsetMs: number;
  lastSyncedAt: number | null;
  source: string;
}

const REMOTE_SERVER_TIME_URL = 'https://exam-timetable-drab.vercel.app/api/server-time';
const RESYNC_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ACCEPTABLE_RTT_MS = 5000;

let syncState: ServerTimeSyncState = {
  isSynced: false,
  offsetMs: 0,
  lastSyncedAt: null,
  source: '로컬 시계',
};

const listeners = new Set<(state: ServerTimeSyncState) => void>();
let inFlightSync: Promise<ServerTimeSyncState> | null = null;

function notifyListeners() {
  const snapshot = { ...syncState };
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {}
  });
}

function applyOffset(serverTimeMs: number, rttMs: number, source: string, isSecondResolution: boolean = false) {
  if (!Number.isFinite(serverTimeMs) || serverTimeMs < 1700000000000) return false;
  if (rttMs > MAX_ACCEPTABLE_RTT_MS) return false;
  // HTTP Date header only has 1-second resolution, so add 500ms midpoint compensation
  const midpointAdjustment = isSecondResolution ? 500 : 0;
  const estimatedServerNow = serverTimeMs + midpointAdjustment + rttMs / 2;
  const nextOffset = Math.round(estimatedServerNow - Date.now());
  syncState = {
    isSynced: true,
    offsetMs: nextOffset,
    lastSyncedAt: Date.now(),
    source,
  };
  notifyListeners();
  return true;
}

/**
 * Returns a Date adjusted to synchronized server time (or local clock if offline).
 */
export function getSyncedNow(): Date {
  return new Date(Date.now() + syncState.offsetMs);
}

export function getServerTimeSyncState(): ServerTimeSyncState {
  return { ...syncState };
}

export function subscribeServerTimeSync(listener: (state: ServerTimeSyncState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function fetchJsonServerTime(url: string, sourceLabel: string, timeoutMs = 4000): Promise<boolean> {
  if (typeof fetch === 'undefined') return false;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const t0 = performance.now();
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${sep}t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    const t1 = performance.now();
    if (!res.ok) return false;

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await res.json();
      if (typeof data?.serverTimeMs === 'number') {
        return applyOffset(data.serverTimeMs, Math.max(0, t1 - t0), sourceLabel, false);
      }
      if (typeof data?.dateTime === 'string') {
        // timeapi.io fallback (Asia/Seoul ISO string without offset -> append +09:00 if needed)
        const raw = data.dateTime;
        const parsed = Date.parse(raw.includes('Z') || raw.includes('+') ? raw : `${raw}+09:00`);
        if (Number.isFinite(parsed)) {
          return applyOffset(parsed, Math.max(0, t1 - t0), sourceLabel, false);
        }
      }
    }

    const dateHeader = res.headers.get('date');
    if (dateHeader) {
      const parsedHeader = Date.parse(dateHeader);
      if (Number.isFinite(parsedHeader)) {
        return applyOffset(parsedHeader, Math.max(0, t1 - t0), sourceLabel, true);
      }
    }
    return false;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Synchronizes local clock offset against server time.
 * Uses Electron IPC (no CORS) when packaged, or same-origin/Vercel API in browser.
 */
export async function syncServerTime(): Promise<ServerTimeSyncState> {
  if (inFlightSync) return inFlightSync;

  inFlightSync = (async () => {
    try {
      // 1. Electron desktop app: fetch via main process (Node HTTPS, zero CORS issues)
      if (typeof window !== 'undefined' && window.electronUpdater?.getServerTime) {
        const res = await window.electronUpdater.getServerTime();
        if (res?.ok && typeof res.serverTimeMs === 'number') {
          const applied = applyOffset(
            res.serverTimeMs,
            typeof res.rttMs === 'number' ? res.rttMs : 0,
            res.source || '표준시 서버',
            Boolean(res.isSecondResolution)
          );
          if (applied) return getServerTimeSyncState();
        }
      }

      // 2. Web app on non-localhost: prefer same-origin /api/server-time first
      const isLocalHost =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

      if (!isLocalHost && typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
        const okSameOrigin = await fetchJsonServerTime('/api/server-time', 'Vercel 서버 표준시');
        if (okSameOrigin) return getServerTimeSyncState();
      }

      // 3. Remote Vercel server-time endpoint (CORS enabled, millisecond precision)
      const okRemote = await fetchJsonServerTime(REMOTE_SERVER_TIME_URL, 'Vercel 서버 표준시');
      if (okRemote) return getServerTimeSyncState();

      // 4. Public KST time API fallback
      const okTimeApi = await fetchJsonServerTime(
        'https://timeapi.io/api/time/current/zone?timeZone=Asia/Seoul',
        '외부 표준시 서버'
      );
      if (okTimeApi) return getServerTimeSyncState();
    } catch {
      // Keep current offset / fallback to local clock silently
    }
    return getServerTimeSyncState();
  })().finally(() => {
    inFlightSync = null;
  });

  return inFlightSync;
}

/**
 * Starts periodic server time sync (immediate + every 10 minutes + on network reconnect).
 */
export function startServerTimeSync(): () => void {
  syncServerTime();

  const intervalId = setInterval(() => {
    syncServerTime();
  }, RESYNC_INTERVAL_MS);

  const handleOnline = () => {
    syncServerTime();
  };

  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      if (!syncState.lastSyncedAt || Date.now() - syncState.lastSyncedAt > 5 * 60 * 1000) {
        syncServerTime();
      }
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return () => {
    clearInterval(intervalId);
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}
