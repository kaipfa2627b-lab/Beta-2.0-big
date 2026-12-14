export interface DownloadResult {
  ok: boolean;
  error?: string;
}

/**
 * Downloads an APK or ZIP via an authenticated same-origin fetch() and triggers
 * a local blob: download so mobile browsers (Android Chrome / DownloadManager)
 * never perform a cookie-less request that saves a Cloud Run Cookie-Check HTML page.
 */
export async function downloadProtectedArchive(
  url: string,
  fileName: string
): Promise<DownloadResult> {
  if (
    typeof window !== 'undefined' &&
    window.location.hostname === 'appassets.lernos.local'
  ) {
    return {
      ok: false,
      error:
        'Du befindest dich in der Offline-APK-Ansicht. Lade neue APKs direkt über die geöffnete Web-App im Browser herunter.',
    };
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();

    if (response.redirected && contentType.includes('text/html')) {
      return {
        ok: false,
        error:
          'Der Download wurde von einer Cookie-/Anmeldeprüfung blockiert. Bitte öffne die Web-App einmal direkt im normalen Browser-Tab und lade die Datei erneut.',
      };
    }

    if (!response.ok) {
      let msg = `Download fehlgeschlagen (HTTP ${response.status}).`;
      if (contentType.includes('application/json')) {
        try {
          const data = (await response.json()) as { error?: string };
          if (data.error) msg = data.error;
        } catch {
          // ignore parse error
        }
      }
      return { ok: false, error: msg };
    }

    if (contentType.includes('text/html')) {
      return {
        ok: false,
        error:
          'Der Server hat statt der APK-Datei eine HTML-Seite („Cookie check“) zurückgegeben. Bitte öffne die App im angemeldeten Browser-Tab und versuche es erneut.',
      };
    }

    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const hasPkHeader = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;

    if (!hasPkHeader) {
      return {
        ok: false,
        error:
          'Die geladene Datei ist keine gültige APK/ZIP-Datei (ungültige Signatur). Bitte lade sie über den Browser erneut.',
      };
    }

    const mimeType = fileName.toLowerCase().endsWith('.apk')
      ? 'application/vnd.android.package-archive'
      : 'application/zip';

    const blob = new Blob([buffer], { type: mimeType });
    const blobUrl = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    window.setTimeout(() => {
      URL.revokeObjectURL(blobUrl);
    }, 30000);

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Netzwerkfehler beim Herunterladen der Datei.',
    };
  }
}
