export const REMOTE_LERNOS_URL =
  'https://ais-dev-6e7ebjy336pvciy2ufqlfa-44014087917.europe-west1.run.app';

export const SHARED_LERNOS_URL =
  'https://ais-pre-6e7ebjy336pvciy2ufqlfa-44014087917.europe-west1.run.app';

const CUSTOM_API_BASE_KEY = 'lernos_api_base_override';

let activeRemoteBase = REMOTE_LERNOS_URL;
let lastProbeReachable = false;
let lastProbeIssue: 'auth_proxy' | 'offline' | 'unreachable' | null = null;

export function isEmbeddedApkHost(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.location.hostname === 'appassets.lernos.local'
  );
}

export function getActiveRemoteBase(): string {
  return activeRemoteBase;
}

export function isApiReachable(): boolean {
  return lastProbeReachable;
}

export function getLastProbeIssue(): 'auth_proxy' | 'offline' | 'unreachable' | null {
  return lastProbeIssue;
}

export function getCustomApiBase(): string | null {
  try {
    return localStorage.getItem(CUSTOM_API_BASE_KEY);
  } catch {
    return null;
  }
}

export function setCustomApiBase(url: string | null): void {
  try {
    if (!url || !url.trim()) {
      localStorage.removeItem(CUSTOM_API_BASE_KEY);
      activeRemoteBase = REMOTE_LERNOS_URL;
    } else {
      const cleaned = url.trim().replace(/\/+$/, '');
      if (/^https?:\/\/[^\s"'<>]+$/i.test(cleaned)) {
        localStorage.setItem(CUSTOM_API_BASE_KEY, cleaned);
        activeRemoteBase = cleaned;
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function buildChromeScannerUrl(channel?: string): string {
  const originUrl =
    !isEmbeddedApkHost() && typeof window !== 'undefined'
      ? window.location.origin
      : getCustomApiBase() || (lastProbeReachable ? activeRemoteBase : REMOTE_LERNOS_URL);
  const params = new URLSearchParams();
  params.set('mode', 'scanner');
  if (channel && channel.trim() && !channel.includes('@')) {
    params.set('channel', channel.trim().toUpperCase());
  }
  return `${originUrl}/?${params.toString()}`;
}

export function formatApiError(err: unknown, embeddedApk: boolean): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const isNetworkFailure =
    err instanceof TypeError ||
    /failed to fetch|networkerror|load failed|network request failed/i.test(raw);

  if (isNetworkFailure) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return 'Keine Internetverbindung auf diesem Gerät.';
    }
    if (embeddedApk) {
      return 'Backend-Server nicht erreichbar — Live-Sync läuft direkt über Supabase.';
    }
    return 'Server-Verbindung fehlgeschlagen. Bitte kurz prüfen und erneut versuchen.';
  }

  return raw || 'Unbekannter Verbindungsfehler.';
}

export async function probeActiveApiBase(): Promise<string> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    lastProbeReachable = false;
    lastProbeIssue = 'offline';
    return activeRemoteBase;
  }

  if (!isEmbeddedApkHost()) {
    const origin = typeof window !== 'undefined' ? window.location.origin : REMOTE_LERNOS_URL;
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 2500);
      const res = await fetch(`${origin}/api/health`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const json = (await res.json()) as { ok?: boolean };
        if (json.ok) {
          activeRemoteBase = origin;
          lastProbeReachable = true;
          lastProbeIssue = null;
          return origin;
        }
      }
    } catch {
      // Static web host (e.g. Netlify) without Express /api backend
    }
    activeRemoteBase = origin;
    lastProbeReachable = false;
    lastProbeIssue = null;
    return origin;
  }

  const customBase = getCustomApiBase();

  const candidates = [customBase, SHARED_LERNOS_URL, REMOTE_LERNOS_URL].filter(
    (v, i, arr): v is string => Boolean(v) && arr.indexOf(v) === i
  );

  let sawCorsOrRedirect = false;

  for (const base of candidates) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 4500);
      const res = await fetch(`${base}/api/health`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const json = (await res.json()) as { ok?: boolean };
        if (json.ok) {
          activeRemoteBase = base;
          lastProbeReachable = true;
          lastProbeIssue = null;
          return base;
        }
      } else if (res.status === 302 || res.status === 401 || res.status === 403 || res.redirected) {
        sawCorsOrRedirect = true;
      }
    } catch {
      sawCorsOrRedirect = true;
    }
  }

  lastProbeReachable = false;
  lastProbeIssue = sawCorsOrRedirect ? 'auth_proxy' : 'unreachable';
  return activeRemoteBase;
}

export function getApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (isEmbeddedApkHost()) {
    return `${activeRemoteBase}${normalized}`;
  }
  return normalized;
}
