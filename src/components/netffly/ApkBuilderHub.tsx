import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FolderOpen,
  Loader2,
  ScanLine,
  Smartphone,
  Tablet,
  Trash2,
  Upload,
} from 'lucide-react';
import { downloadProtectedArchive } from '../../lib/downloadHelper';
import { REMOTE_LERNOS_URL } from '../../lib/apiBase';
import type { ApkStatus } from './ApkDownloadSection';

export type LernOsTarget = 'scanner' | 'tablet' | 'handy';

interface TargetMeta {
  id: LernOsTarget;
  title: string;
  packageId: string;
  fileName: string;
  description: string;
  icon: React.ReactNode;
}

const LERNOS_TARGETS: TargetMeta[] = [
  {
    id: 'scanner',
    title: '01. Scanner App',
    packageId: 'de.lernos.scanner',
    fileName: 'LernOS-Scanner.apk',
    description:
      'Öffnet direkt die Smartphone-Kamera & Bildanalyse für Arbeitsblätter mit Live-Spiegelung.',
    icon: <ScanLine className="w-5 h-5 text-teal-400" />,
  },
  {
    id: 'tablet',
    title: '02. Tablet App',
    packageId: 'de.lernos.tablet',
    fileName: 'LernOS-Tablet.apk',
    description:
      'Vollbild-Arbeitsplatz mit randlosem Fachbuch, Collegeblock, Split-Screen, Ordner und Plan.',
    icon: <Tablet className="w-5 h-5 text-sky-400" />,
  },
  {
    id: 'handy',
    title: '03. Handy App',
    packageId: 'de.lernos.handy',
    fileName: 'LernOS-Handy.apk',
    description:
      'Daumenfreundliche Smartphone-Ansicht für Stundenplan, CE-Mappen, Scanner und Notizen.',
    icon: <Smartphone className="w-5 h-5 text-zinc-200" />,
  },
];

interface ApkBuilderHubProps {
  statuses: Record<LernOsTarget, ApkStatus>;
  onStatusChanged: () => Promise<void>;
  onOpenAaaFolder: () => void;
  onOpenLernOsMode: (target: LernOsTarget) => void;
}

function formatMb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ApkBuilderHub: React.FC<ApkBuilderHubProps> = ({
  statuses,
  onStatusChanged,
  onOpenAaaFolder,
  onOpenLernOsMode,
}) => {
  const [appUrl, setAppUrl] = useState(REMOTE_LERNOS_URL);
  const [uploadingTarget, setUploadingTarget] = useState<LernOsTarget | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [copiedUrlKey, setCopiedUrlKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingUploadTarget = useRef<LernOsTarget>('scanner');

  const zipDownloadHref = `/downloads/lernos-android-apks-builder.zip?appUrl=${encodeURIComponent(
    appUrl.trim()
  )}`;

  const triggerUpload = (target: LernOsTarget) => {
    pendingUploadTarget.current = target;
    fileInputRef.current?.click();
  };

  const handleUploadFile = async (file: File) => {
    const target = pendingUploadTarget.current;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!file.name.toLowerCase().endsWith('.apk')) {
      setErrorMsg('Bitte wähle eine gültige .apk-Datei aus.');
      return;
    }

    setUploadingTarget(target);
    try {
      const buffer = await file.arrayBuffer();
      const res = await fetch(`/api/apks/${target}/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          'x-apk-filename': file.name,
          'x-apk-version': '1.0.9',
          'x-apk-min-android': 'Android 7.0+',
          'x-apk-changelog': encodeURIComponent(`LernOS ${target} v1.0.9`),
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
          // non-JSON error body
        }
      }
      if (!res.ok || !ct.includes('application/json')) {
        throw new Error(
          data.error ||
            'APK-Upload benötigt den Node/Express-Server (auf statischem Webhosting wie Netlify nicht aktiv).'
        );
      }

      await onStatusChanged();
      setSuccessMsg(`${file.name} wurde für „${target}“ hinterlegt.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Fehler beim Hochladen der APK.'
      );
    } finally {
      setUploadingTarget(null);
    }
  };

  const handleRemove = async (target: LernOsTarget) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/apks/${target}`, { method: 'DELETE' });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        const raw = await res.text();
        let data: { error?: string } = {};
        if (ct.includes('application/json')) {
          try {
            data = JSON.parse(raw) as { error?: string };
          } catch {
            // ignore
          }
        }
        throw new Error(data.error || 'APK konnte nicht entfernt werden.');
      }
      await onStatusChanged();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'APK konnte nicht entfernt werden.'
      );
    }
  };

  const handleDownloadArchive = async (key: string, url: string, fileName: string) => {
    setErrorMsg(null);
    setDownloadingKey(key);
    const result = await downloadProtectedArchive(url, fileName);
    setDownloadingKey(null);
    if (!result.ok && result.error) {
      setErrorMsg(result.error);
    }
  };

  const handleCopyLink = async (target: LernOsTarget, downloadUrl: string) => {
    try {
      const absolute = `${window.location.origin}${downloadUrl}`;
      await navigator.clipboard.writeText(absolute);
      setCopiedUrlKey(target);
      window.setTimeout(() => setCopiedUrlKey((prev) => (prev === target ? null : prev)), 2000);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <section
      id="apk-paket"
      className="py-20 sm:py-24 border-t border-zinc-800/80"
    >
      <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-10">
        <input
          ref={fileInputRef}
          type="file"
          accept=".apk,application/vnd.android.package-archive"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleUploadFile(f);
            e.currentTarget.value = '';
          }}
        />

        {/* Header + ZIP Builder Bar */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
          <div className="lg:col-span-7 space-y-3">
            <div className="text-xs font-medium text-rose-400">
              Android Build-Paket · 3 eigenständige APKs
            </div>
            <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white text-balance">
              Fertiges Projekt für Scanner-, Tablet- und Handy-APK
            </h2>
            <p className="text-sm sm:text-base text-zinc-400 leading-relaxed max-w-2xl">
              Das Build-Paket enthält das komplette Android-Gradle-Projekt mit drei
              getrennten Flavors (eigene App-IDs für parallele Installation) sowie den
              fertigen GitHub-Actions-Workflow zum automatischen Signieren und Bauen aller
              drei APKs.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={onOpenAaaFolder}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-4 h-4 text-rose-400" />
                <span>Download-Ordner /aaa öffnen</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 p-5 space-y-3.5">
            <div>
              <label
                htmlFor="lernos-apk-url"
                className="block text-xs text-zinc-400 mb-1.5"
              >
                Ziel-URL der Web-App in den APKs
              </label>
              <input
                id="lernos-apk-url"
                type="url"
                value={appUrl}
                onChange={(e) => setAppUrl(e.target.value)}
                placeholder="https://..."
                className="w-full h-10 px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono-tabular text-zinc-200 focus:outline-none focus:border-rose-500"
              />
            </div>

            <button
              type="button"
              disabled={downloadingKey === 'zip'}
              onClick={() =>
                void handleDownloadArchive(
                  'zip',
                  zipDownloadHref,
                  'lernos-android-apks-builder.zip'
                )
              }
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {downloadingKey === 'zip' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileArchive className="w-4 h-4" />
              )}
              <span>
                {downloadingKey === 'zip'
                  ? 'ZIP wird geladen…'
                  : '3-APK Build-Paket (.zip) herunterladen'}
              </span>
            </button>

            <div className="text-[11px] text-zinc-400 leading-relaxed">
              Auf GitHub hochladen → Tab <strong className="text-zinc-200">Actions</strong>{' '}
              → <strong className="text-zinc-200">Run workflow</strong> → fertige{' '}
              <span className="font-mono-tabular text-zinc-300">.apk</span>-Dateien aus dem
              Artifact laden.
            </div>
          </div>
        </div>

        {successMsg && (
          <div className="rounded-xl bg-emerald-950/60 border border-emerald-800/70 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2.5">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-rose-950/60 border border-rose-800/70 px-4 py-3 text-xs text-rose-200 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* 3 App Cards: Scanner, Tablet, Handy */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {LERNOS_TARGETS.map((item) => {
            const st = statuses[item.id];
            const isUploading = uploadingTarget === item.id;

            return (
              <div
                key={item.id}
                className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-6 flex flex-col justify-between space-y-5"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-10 h-10 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-center shrink-0">
                      {item.icon}
                    </div>
                    <div className="text-right font-mono-tabular">
                      <div className="text-[11px] text-zinc-400">{item.packageId}</div>
                      <div className="text-[11px] text-zinc-500">v{st?.version || '1.0.9'}</div>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-base font-semibold text-white">{item.title}</h3>
                    <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 leading-relaxed">
                      {item.description}
                    </p>
                  </div>

                  {st?.available && st.sha256 ? (
                    <div className="pt-3 border-t border-zinc-800/80 space-y-1 text-xs">
                      <div className="flex items-center justify-between text-zinc-300 font-mono-tabular">
                        <span>{st.fileName || item.fileName}</span>
                        <span>{formatMb(st.sizeBytes)}</span>
                      </div>
                      <div className="text-[11px] font-mono-tabular text-zinc-500 truncate">
                        SHA-256: {st.sha256}
                      </div>
                    </div>
                  ) : (
                    <div className="pt-3 border-t border-zinc-800/80 text-xs text-zinc-500 font-mono-tabular">
                      Erzeugt {item.fileName} über Workflow
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {st?.available && st.downloadUrl ? (
                      <>
                        <button
                          type="button"
                          disabled={downloadingKey === item.id}
                          onClick={() =>
                            void handleDownloadArchive(
                              item.id,
                              st.downloadUrl!,
                              st.fileName || item.fileName
                            )
                          }
                          className="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                        >
                          {downloadingKey === item.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>{downloadingKey === item.id ? 'Lädt…' : 'APK laden'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyLink(item.id, st.downloadUrl!)}
                          aria-label={`${item.title} Download-Link kopieren`}
                          title="Direktlink kopieren"
                          className="min-h-[42px] px-3 rounded-xl border border-zinc-800 hover:border-zinc-600 text-zinc-300 hover:text-white text-xs inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedUrlKey === item.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedUrlKey === item.id ? 'Kopiert' : 'Link'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemove(item.id)}
                          aria-label={`${item.title} APK entfernen`}
                          className="min-h-[42px] px-3 rounded-xl border border-zinc-800 hover:border-rose-500/50 text-zinc-400 hover:text-rose-400 text-xs cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() => triggerUpload(item.id)}
                        className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {isUploading ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Wird hochgeladen...</span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-3.5 h-3.5" />
                            <span>Gebaute {item.fileName} ablegen</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenLernOsMode(item.id)}
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Im Browser öffnen</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
