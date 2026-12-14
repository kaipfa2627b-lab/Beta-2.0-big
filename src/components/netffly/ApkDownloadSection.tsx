import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileArchive,
  Loader2,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { downloadProtectedArchive } from '../../lib/downloadHelper';

export interface ApkStatus {
  available: boolean;
  downloadUrl: string | null;
  fileName?: string;
  version?: string;
  minAndroid?: string;
  changelog?: string;
  sizeBytes?: number;
  sha256?: string;
  uploadedAt?: number;
}

interface ApkDownloadSectionProps {
  apkStatus: ApkStatus;
  loadingStatus: boolean;
  onStatusChanged: () => Promise<void>;
}

function formatMb(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ApkDownloadSection: React.FC<ApkDownloadSectionProps> = ({
  apkStatus,
  loadingStatus,
  onStatusChanged,
}) => {
  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [versionInput, setVersionInput] = useState('1.0.9');
  const [minAndroidInput, setMinAndroidInput] = useState('Android 9.0+');
  const [changelogInput, setChangelogInput] = useState(
    'Direktes Android-Release für Smartphone und Tablet.'
  );
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleCopySha = async () => {
    if (!apkStatus.sha256) return;
    try {
      await navigator.clipboard.writeText(apkStatus.sha256);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  const handleApkFile = async (file: File) => {
    setUploadError(null);
    setUploadSuccess(null);

    if (!file.name.toLowerCase().endsWith('.apk')) {
      setUploadError('Bitte wähle eine gültige .apk-Datei aus.');
      return;
    }

    setUploading(true);
    try {
      const buffer = await file.arrayBuffer();
      const res = await fetch('/api/apk/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          'x-apk-filename': file.name,
          'x-apk-version': versionInput.trim() || '1.0.9',
          'x-apk-min-android': minAndroidInput.trim() || 'Android 9.0+',
          'x-apk-changelog': encodeURIComponent(
            changelogInput.trim() || 'Direktes Android-Release.'
          ),
        },
        body: buffer,
      });

      const ct = res.headers.get('content-type') || '';
      const raw = await res.text();
      let data: { error?: string } = {};
      if (ct.includes('application/json')) {
        try {
          data = JSON.parse(raw) as { error?: string };
        } catch {
          // non-JSON response
        }
      }
      if (!res.ok || !ct.includes('application/json')) {
        throw new Error(
          data.error ||
            'APK-Upload benötigt den Node/Express-Server (auf statischem Webhosting wie Netlify nicht aktiv).'
        );
      }

      await onStatusChanged();
      setShowUploadPanel(false);
      setUploadSuccess(
        `${file.name} wurde erfolgreich gespeichert und steht ab sofort zum direkten Download bereit.`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Fehler beim Hochladen der APK-Datei.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteApk = async () => {
    setRemoving(true);
    setUploadError(null);
    setUploadSuccess(null);
    try {
      const res = await fetch('/api/apk', { method: 'DELETE' });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        throw new Error('Konnte APK nicht entfernen.');
      }
      await onStatusChanged();
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Fehler beim Entfernen der APK.'
      );
    } finally {
      setRemoving(false);
    }
  };

  return (
    <section
      id="installation"
      className="py-20 sm:py-28 border-t border-zinc-800/80"
    >
      <div className="max-w-6xl mx-auto px-5 sm:px-8">
        <div className="max-w-2xl mb-12">
          <div className="text-xs font-medium text-rose-400 mb-3">
            Android-Paket & Installation
          </div>
          <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white text-balance">
            Direkter APK-Download ohne Umwege
          </h2>
          <p className="mt-3 text-base text-zinc-400 leading-relaxed">
            Lade die signierte Installationsdatei direkt auf dein Android-Smartphone oder
            Tablet. Nach dem Download lässt sich Netffly in drei Schritten einrichten.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Real APK Download Box & Owner Release Uploader */}
          <div className="lg:col-span-7 rounded-2xl bg-zinc-900/70 border border-zinc-800 p-6 sm:p-8 space-y-6">
            <input
              ref={fileInputRef}
              type="file"
              accept=".apk,application/vnd.android.package-archive"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleApkFile(f);
                e.currentTarget.value = '';
              }}
            />

            {loadingStatus ? (
              <div className="py-10 flex items-center gap-3 text-sm text-zinc-400">
                <Loader2 className="w-5 h-5 animate-spin text-rose-500" />
                <span>Release-Status wird geprüft...</span>
              </div>
            ) : apkStatus.available && apkStatus.downloadUrl ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs text-zinc-400 font-mono-tabular">
                      <span>Version {apkStatus.version}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatMb(apkStatus.sizeBytes)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{apkStatus.minAndroid}</span>
                    </div>
                    <h3 className="text-xl font-semibold text-white">
                      {apkStatus.fileName || 'netffly.apk'}
                    </h3>
                    {apkStatus.changelog && (
                      <p className="text-sm text-zinc-400">{apkStatus.changelog}</p>
                    )}
                  </div>
                </div>

                {/* Real SHA-256 Checksum */}
                {apkStatus.sha256 && (
                  <div className="pt-4 border-t border-zinc-800/80">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-xs text-zinc-400 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        <span>SHA-256 Prüfsumme</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleCopySha}
                        className="text-xs text-zinc-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedHash ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Kopiert</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Kopieren</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="font-mono-tabular text-xs text-zinc-300 bg-zinc-950 border border-zinc-800 rounded-xl px-3.5 py-2.5 break-all">
                      {apkStatus.sha256}
                    </div>
                  </div>
                )}

                {/* Download CTA & Owner Management */}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    disabled={downloading}
                    onClick={async () => {
                      if (!apkStatus.downloadUrl) return;
                      setUploadError(null);
                      setDownloading(true);
                      const result = await downloadProtectedArchive(
                        apkStatus.downloadUrl,
                        apkStatus.fileName || 'netffly.apk'
                      );
                      setDownloading(false);
                      if (!result.ok && result.error) {
                        setUploadError(result.error);
                      }
                    }}
                    className="min-h-[46px] px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    {downloading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>
                      {downloading
                        ? 'APK wird geladen…'
                        : `APK herunterladen (${formatMb(apkStatus.sizeBytes)})`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowUploadPanel((v) => !v)}
                    className="min-h-[46px] px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Neue Version hochladen</span>
                  </button>

                  <button
                    type="button"
                    disabled={removing}
                    onClick={handleDeleteApk}
                    aria-label="APK entfernen"
                    className="min-h-[46px] px-3.5 rounded-xl border border-zinc-800 hover:border-rose-500/50 text-zinc-400 hover:text-rose-400 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Entfernen</span>
                  </button>
                </div>
              </>
            ) : (
              /* Honest state when no compiled .apk binary has been uploaded yet */
              <div className="space-y-5">
                <div className="flex items-start gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-rose-500/12 text-rose-400 flex items-center justify-center shrink-0">
                    <FileArchive className="w-5 h-5" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-lg font-semibold text-white">
                      APK-Paket für Besucher hinterlegen
                    </h3>
                    <p className="text-sm text-zinc-400 leading-relaxed">
                      Auf dem Server ist aktuell noch keine kompilierte{' '}
                      <span className="font-mono-tabular text-zinc-200">netffly.apk</span>{' '}
                      hinterlegt. Lade hier deine fertige Android-APK hoch — danach prüft der
                      Server automatisch die ZIP/APK-Signatur, berechnet den SHA-256-Hash und
                      schaltet den direkten Download-Button sofort frei.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowUploadPanel(true)}
                    className="min-h-[46px] px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Netffly.apk jetzt hochladen</span>
                  </button>
                </div>
              </div>
            )}

            {uploadSuccess && (
              <div className="rounded-xl bg-emerald-950/60 border border-emerald-800/70 px-4 py-3 text-xs text-emerald-200 flex items-start gap-2.5">
                <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                <span>{uploadSuccess}</span>
              </div>
            )}

            {uploadError && (
              <div className="rounded-xl bg-rose-950/60 border border-rose-800/70 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{uploadError}</span>
              </div>
            )}

            {/* Release Upload Form */}
            {showUploadPanel && (
              <div className="pt-5 border-t border-zinc-800 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5">
                      App-Version
                    </label>
                    <input
                      type="text"
                      value={versionInput}
                      onChange={(e) => setVersionInput(e.target.value)}
                      placeholder="1.0.9"
                      className="w-full h-11 px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white font-mono-tabular focus:outline-none focus:border-rose-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5">
                      Mindestanforderung
                    </label>
                    <input
                      type="text"
                      value={minAndroidInput}
                      onChange={(e) => setMinAndroidInput(e.target.value)}
                      placeholder="Android 9.0+"
                      className="w-full h-11 px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-rose-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">
                    Release-Hinweis
                  </label>
                  <input
                    type="text"
                    value={changelogInput}
                    onChange={(e) => setChangelogInput(e.target.value)}
                    placeholder="Neuer Video-Player, Offline-Cache und Tablet-Modus"
                    className="w-full h-11 px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-rose-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] px-5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {uploading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>APK wird geprüft & gespeichert...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4" />
                        <span>.apk-Datei auswählen</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowUploadPanel(false)}
                    className="min-h-[44px] px-4 rounded-xl text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
                  >
                    Abbrechen
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right: 3-Step Sideloading Guide */}
          <div className="lg:col-span-5 space-y-6">
            <div className="rounded-2xl bg-zinc-900/40 border border-zinc-800/80 p-6 sm:p-7 space-y-6">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
                <Smartphone className="w-4 h-4 text-rose-400" />
                <span>In 3 Schritten unter Android installieren</span>
              </div>

              <ol className="space-y-5">
                <li className="space-y-1">
                  <div className="text-sm font-semibold text-white">
                    01. APK-Datei herunterladen
                  </div>
                  <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                    Tippe auf „APK herunterladen“ und speichere die Datei im Download-Ordner
                    deines Android-Geräts.
                  </p>
                </li>
                <li className="pt-4 border-t border-zinc-800/80 space-y-1">
                  <div className="text-sm font-semibold text-white">
                    02. Unbekannte Apps zulassen
                  </div>
                  <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                    Öffne die heruntergeladene Datei. Falls Android fragt, erlaube einmalig
                    die Installation aus deinem Browser oder Dateimanager.
                  </p>
                </li>
                <li className="pt-4 border-t border-zinc-800/80 space-y-1">
                  <div className="text-sm font-semibold text-white">
                    03. Prüfen & starten
                  </div>
                  <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                    Nach der Installation erscheint Netffly direkt auf deinem Startbildschirm.
                    Optional kannst du vorher den SHA-256-Hash abgleichen.
                  </p>
                </li>
              </ol>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
