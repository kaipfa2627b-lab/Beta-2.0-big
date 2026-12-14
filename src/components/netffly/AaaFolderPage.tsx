import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileArchive,
  FolderOpen,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { downloadProtectedArchive } from '../../lib/downloadHelper';

interface AaaFileItem {
  name: string;
  sizeBytes: number;
  sha256: string;
  updatedAt: number;
  downloadUrl: string;
}

interface AaaFolderPageProps {
  onBackHome: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateDe(ts: number): string {
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

export const AaaFolderPage: React.FC<AaaFolderPageProps> = ({ onBackHome }) => {
  const [files, setFiles] = useState<AaaFileItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [downloadingName, setDownloadingName] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadFiles = useCallback(async () => {
    try {
      const res = await fetch('/api/aaa/files');
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as { files?: AaaFileItem[] };
        setFiles(data.files ?? []);
      }
    } catch {
      // ignore fetch error on static hosts
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  const handleUploadFiles = async (selected: FileList | File[]) => {
    const list = Array.from(selected);
    if (list.length === 0) return;

    setErrorMsg(null);
    setSuccessMsg(null);
    setUploading(true);

    try {
      for (const file of list) {
        if (!file.name.toLowerCase().endsWith('.apk')) {
          throw new Error(`„${file.name}“ ist keine gültige .apk-Datei.`);
        }
        const buffer = await file.arrayBuffer();
        const res = await fetch('/api/aaa/upload', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/vnd.android.package-archive',
            'x-apk-filename': file.name,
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
              'APK-Upload benötigt den Node/Express-Server (auf statischem Webhosting wie Netlify deaktiviert).'
          );
        }
      }

      await loadFiles();
      setSuccessMsg(
        list.length === 1
          ? `„${list[0].name}“ wurde im Ordner /aaa gespeichert.`
          : `${list.length} APK-Dateien wurden im Ordner /aaa gespeichert.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload fehlgeschlagen.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (name: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/aaa/files/${encodeURIComponent(name)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await loadFiles();
      } else {
        setErrorMsg(`„${name}“ konnte nicht entfernt werden.`);
      }
    } catch {
      setErrorMsg(`„${name}“ konnte nicht entfernt werden.`);
    }
  };

  const handleCopyFolderUrl = async () => {
    const url = `${window.location.origin}/aaa`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadItem = async (url: string, fileName: string) => {
    setErrorMsg(null);
    setDownloadingName(fileName);
    const result = await downloadProtectedArchive(url, fileName);
    setDownloadingName(null);
    if (!result.ok && result.error) {
      setErrorMsg(result.error);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".apk,application/vnd.android.package-archive"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleUploadFiles(e.target.files);
          e.currentTarget.value = '';
        }}
      />

      {/* Top Bar — 3-Zone Contract */}
      <header className="sticky top-0 z-40 h-16 bg-zinc-950/90 backdrop-blur-md border-b border-zinc-800/80">
        <div className="max-w-5xl mx-auto h-full px-5 sm:px-8 flex items-center justify-between gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onBackHome();
            }}
            className="text-xl font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Netffly
          </a>

          <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-zinc-400">
            <button
              type="button"
              onClick={onBackHome}
              className="hover:text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Zur Hauptseite</span>
            </button>
            <button
              type="button"
              disabled={downloadingName === 'lernos-android-apks-builder.zip'}
              onClick={() =>
                void handleDownloadItem(
                  '/aaa/lernos-android-apks-builder.zip',
                  'lernos-android-apks-builder.zip'
                )
              }
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              3-APK Build-ZIP
            </button>
          </nav>

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>APK in /aaa hochladen</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-5 sm:px-8 py-12 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-rose-400 font-mono-tabular">
              <FolderOpen className="w-4 h-4" />
              <span>/aaa</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-white">
              Download-Ordner aaa
            </h1>
            <p className="text-sm sm:text-base text-zinc-400 max-w-2xl">
              Alle im Server-Ordner <span className="font-mono-tabular text-zinc-200">/aaa</span>{' '}
              abgelegten APK-Dateien stehen hier direkt für Smartphone und Tablet zum
              Download bereit.
            </p>
          </div>

          <button
            type="button"
            onClick={handleCopyFolderUrl}
            className="min-h-[40px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedUrl ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>Ordner-Link kopiert</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Link /aaa kopieren</span>
              </>
            )}
          </button>
        </div>

        {/* Upload Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files) void handleUploadFiles(e.dataTransfer.files);
          }}
          className={`rounded-2xl border border-dashed p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-4 transition-colors ${
            dragOver
              ? 'border-rose-500 bg-rose-950/20'
              : 'border-zinc-800 bg-zinc-900/40'
          }`}
        >
          <div className="space-y-1 text-center sm:text-left">
            <div className="text-sm font-semibold text-white">
              APKs in den Ordner /aaa ablegen
            </div>
            <p className="text-xs text-zinc-400">
              Ziehe deine Dateien (<span className="font-mono-tabular">LernOS-Scanner.apk</span>,{' '}
              <span className="font-mono-tabular">LernOS-Tablet.apk</span>,{' '}
              <span className="font-mono-tabular">LernOS-Handy.apk</span>) hierher oder
              wähle sie manuell aus.
            </p>
          </div>

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[42px] px-5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {uploading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Speichert in /aaa...</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                <span>.apk-Dateien auswählen</span>
              </>
            )}
          </button>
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

        {/* Files List in /aaa */}
        <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between text-xs text-zinc-400">
            <span>Dateien in /aaa</span>
            <span className="font-mono-tabular">
              {files.length} {files.length === 1 ? 'APK-Datei' : 'APK-Dateien'} + Build-ZIP
            </span>
          </div>

          <div className="divide-y divide-zinc-800/80">
            {/* Always-available 3-APK Build ZIP inside /aaa */}
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-center shrink-0">
                  <FileArchive className="w-5 h-5 text-rose-400" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate font-mono-tabular">
                    lernos-android-apks-builder.zip
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    Enthält Gradle-Projekt + GitHub-Actions-Workflow für Scanner, Tablet & Handy
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={downloadingName === 'lernos-android-apks-builder.zip'}
                onClick={() =>
                  void handleDownloadItem(
                    '/aaa/lernos-android-apks-builder.zip',
                    'lernos-android-apks-builder.zip'
                  )
                }
                className="min-h-[40px] px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {downloadingName === 'lernos-android-apks-builder.zip' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Build-ZIP laden</span>
              </button>
            </div>

            {loading ? (
              <div className="px-5 py-8 flex items-center gap-2.5 text-xs text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-rose-500" />
                <span>Ordner /aaa wird geladen...</span>
              </div>
            ) : files.length === 0 ? (
              <div className="px-5 py-8 text-xs text-zinc-400">
                Noch keine kompilierten <span className="font-mono-tabular text-zinc-200">.apk</span>-Dateien
                im Ordner <span className="font-mono-tabular text-zinc-200">/aaa</span> abgelegt.
              </div>
            ) : (
              files.map((file) => (
                <div
                  key={file.name}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-semibold text-white truncate font-mono-tabular">
                      {file.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400 font-mono-tabular">
                      <span>{formatSize(file.sizeBytes)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDateDe(file.updatedAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-[260px]">
                        SHA-256: {file.sha256.slice(0, 16)}…
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={downloadingName === file.name}
                      onClick={() => void handleDownloadItem(file.downloadUrl, file.name)}
                      className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      {downloadingName === file.name ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>{downloadingName === file.name ? 'Lädt…' : 'Download'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(file.name)}
                      aria-label={`${file.name} aus /aaa löschen`}
                      className="min-h-[40px] px-3 rounded-xl border border-zinc-800 hover:border-rose-500/50 text-zinc-400 hover:text-rose-400 text-xs cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
