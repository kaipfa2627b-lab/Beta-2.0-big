import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Folder,
  ImageUp,
  Loader2,
  LogOut,
  Mail,
  Paperclip,
  RefreshCw,
  Save,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  UploadCloud,
  WifiOff,
  X,
} from 'lucide-react';
import SCHEMA_SQL from '../../../supabase/schema.sql?raw';
import { useOnlineStatus } from '../../hooks/usePWAInstall';
import {
  buildChromeScannerUrl,
  formatApiError,
  getActiveRemoteBase,
  getApiUrl,
  getCustomApiBase,
  isApiReachable,
  isEmbeddedApkHost,
} from '../../lib/apiBase';
import { exportMappeNoteAsPdf, exportMappeNoteAsWord } from '../../lib/docExport';
import {
  createGoogleDocFromScan,
  fetchGoogleDocContent,
  GoogleAuthExpiredError,
  listGoogleDocsFiles,
  updateGoogleDocContent,
} from '../../lib/googleDocs';
import {
  deleteLiveDocInSupabase,
  deleteScannedDocInCloud,
  publishLiveDocToSupabase,
  sendLivePairToSupabase,
  upsertScannedDocToCloud,
} from '../../lib/cloudSync';
import {
  type CloudUser,
  getSupabaseSqlEditorUrl,
  isSupabaseConfigured,
} from '../../lib/supabase';
import { deleteScannedDoc, saveMappe, saveScannedDoc, setSyncChannelCode } from '../../lib/storage';
import type {
  LivePairRequest,
  MappeNote,
  OrdnerMappe,
  ScannedDocRecord,
} from '../../types/os';
import { GoogleSignInButton } from '../os/GoogleSignInButton';
import { PWAInstallButton } from '../os/PWAInstallButton';

const HERO_IMAGE_PATH = '/src/assets/images/worksheet_scanner_hero_1796931379995.jpg';

export type LiveSyncConnectionState = 'connected' | 'reconnecting' | 'offline' | 'unreachable';

interface ArbeitsblattScannerAppProps {
  scannedDocs: ScannedDocRecord[];
  activeDocId: string | null;
  syncChannel: string;
  liveSyncState?: LiveSyncConnectionState;
  supabaseConfigured?: boolean;
  supabaseSchemaMissing?: boolean;
  googleUser: CloudUser | null;
  googleAccessToken: string | null;
  isSigningIn: boolean;
  authError: string | null;
  isPhoneLayout: boolean;
  dedicatedMobileMode: boolean;
  mappen?: OrdnerMappe[];
  pairRequests?: LivePairRequest[];
  pairedDeviceLabel?: string | null;
  onSelectDoc: (id: string | null) => void;
  onSyncChannelChange: (next: string) => void;
  onGoogleLogin: () => Promise<void>;
  onEmailLogin?: (email: string, password: string) => Promise<void>;
  onEmailRegister?: (
    email: string,
    password: string
  ) => Promise<{ needsEmailConfirmation: boolean }>;
  onGoogleLogout: () => Promise<void>;
  onGoogleTokenExpired: () => void;
  onClearAuthError: () => void;
  onDocsChanged: () => Promise<void>;
  onMappenChanged?: () => Promise<void>;
  onCloudSyncMappe?: (mappe: OrdnerMappe) => Promise<void>;
  onOpenOrdner?: () => void;
  onRespondPairRequest?: (req: LivePairRequest, accepted: boolean) => Promise<void>;
  onForceSyncPoll?: () => Promise<void>;
  onRecheckServer?: (customUrl?: string) => Promise<boolean>;
  onFlushPendingDocs?: () => Promise<{ synced: number; remaining: number }>;
  onToggleDedicatedMobileMode: () => void;
}

async function compressImageFile(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const maxDim = 1800;

  let source: ImageBitmap | HTMLImageElement;
  let origW = 0;
  let origH = 0;
  let objectUrlToRevoke: string | null = null;

  try {
    const bitmap = await createImageBitmap(file);
    source = bitmap;
    origW = bitmap.width;
    origH = bitmap.height;
  } catch {
    objectUrlToRevoke = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Bild konnte nicht dekodiert werden.'));
      el.src = objectUrlToRevoke!;
    });
    source = img;
    origW = img.naturalWidth || img.width;
    origH = img.naturalHeight || img.height;
  }

  let w = origW;
  let h = origH;
  if (w > maxDim || h > maxDim) {
    if (w >= h) {
      h = Math.round((h * maxDim) / w);
      w = maxDim;
    } else {
      w = Math.round((w * maxDim) / h);
      h = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if ('close' in source) source.close();
    if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);
    throw new Error('Bild konnte nicht verarbeitet werden.');
  }

  ctx.drawImage(source, 0, 0, w, h);
  if ('close' in source) source.close();
  if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
  canvas.width = 0;
  canvas.height = 0;
  return { dataUrl, mimeType: 'image/jpeg' };
}

export const ArbeitsblattScannerApp: React.FC<ArbeitsblattScannerAppProps> = ({
  scannedDocs,
  activeDocId,
  syncChannel,
  liveSyncState = 'reconnecting',
  supabaseConfigured = isSupabaseConfigured(),
  supabaseSchemaMissing = false,
  googleUser,
  googleAccessToken,
  isSigningIn,
  authError,
  isPhoneLayout,
  dedicatedMobileMode,
  mappen = [],
  pairRequests = [],
  pairedDeviceLabel = null,
  onSelectDoc,
  onSyncChannelChange,
  onGoogleLogin,
  onEmailLogin,
  onEmailRegister,
  onGoogleLogout,
  onGoogleTokenExpired,
  onClearAuthError,
  onDocsChanged,
  onMappenChanged,
  onCloudSyncMappe,
  onOpenOrdner,
  onRespondPairRequest,
  onForceSyncPoll,
  onRecheckServer,
  onFlushPendingDocs,
  onToggleDedicatedMobileMode,
}) => {
  const isOnline = useOnlineStatus();
  const embeddedApk = isEmbeddedApkHost();
  const activeDoc = scannedDocs.find((d) => d.id === activeDocId) ?? scannedDocs[0] ?? null;

  const [editTitle, setEditTitle] = useState(activeDoc?.title ?? '');
  const [editSubject, setEditSubject] = useState(activeDoc?.subject ?? '');
  const [editContent, setEditContent] = useState(activeDoc?.content ?? '');

  const [scanning, setScanning] = useState(false);
  const [retryingOcr, setRetryingOcr] = useState(false);
  const [flushingQueue, setFlushingQueue] = useState(false);
  const [scanStatusText, setScanStatusText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const [channelInput, setChannelInput] = useState(syncChannel);
  const [syncingDrive, setSyncingDrive] = useState(false);

  // Device selection & confirmation pairing
  const [targetPairDevice, setTargetPairDevice] = useState<'tablet' | 'smartphone' | 'scanner'>(
    () => (dedicatedMobileMode || isPhoneLayout ? 'tablet' : 'scanner')
  );
  const [pairingBusy, setPairingBusy] = useState(false);
  const [syncBoxExpanded, setSyncBoxExpanded] = useState<boolean>(() => !isPhoneLayout);

  // APK server connection check & optional custom published URL
  const [recheckingServer, setRecheckingServer] = useState(false);
  const [showCustomServerUrl, setShowCustomServerUrl] = useState(false);
  const [customServerUrlInput, setCustomServerUrlInput] = useState(() => getCustomApiBase() || '');
  const [serverCheckFeedback, setServerCheckFeedback] = useState<string | null>(null);
  const [copiedSchema, setCopiedSchema] = useState(false);

  const [showEmailAuth, setShowEmailAuth] = useState(false);
  const [emailAuthMode, setEmailAuthMode] = useState<'login' | 'register'>('login');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');

  // Direct staple to Mappe
  const [showStapleModal, setShowStapleModal] = useState(false);
  const [selectedMappeId, setSelectedMappeId] = useState('');
  const [stapleBusy, setStapleBusy] = useState(false);

  // Explicit Confirmation Dialog state before mutating/updating Google Docs
  const [confirmGoogleSyncDoc, setConfirmGoogleSyncDoc] = useState<ScannedDocRecord | null>(
    null
  );
  const [mutatingGoogleDoc, setMutatingGoogleDoc] = useState(false);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setChannelInput(syncChannel);
  }, [syncChannel]);

  useEffect(() => {
    if (activeDoc) {
      setEditTitle(activeDoc.title);
      setEditSubject(activeDoc.subject);
      setEditContent(activeDoc.content);
    } else {
      setEditTitle('');
      setEditSubject('');
      setEditContent('');
    }
  }, [activeDoc?.id, activeDoc?.updatedAt]);

  const effectiveChannel = googleUser?.email ? googleUser.email.toLowerCase() : syncChannel;
  const hasSupabase = supabaseConfigured || isSupabaseConfigured();
  const supabaseSqlEditorUrl = getSupabaseSqlEditorUrl();

  const handleCopySchemaSql = async () => {
    try {
      await navigator.clipboard.writeText(SCHEMA_SQL);
      setCopiedSchema(true);
      window.setTimeout(() => setCopiedSchema(false), 2500);
    } catch {
      setErrorMsg('Konnte SQL nicht in die Zwischenablage kopieren.');
    }
  };

  const handleSubmitEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput.trim() || !passwordInput) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      if (emailAuthMode === 'register' && onEmailRegister) {
        const res = await onEmailRegister(emailInput.trim(), passwordInput);
        setShowEmailAuth(false);
        setPasswordInput('');
        setSuccessMsg(
          res.needsEmailConfirmation
            ? 'Konto erstellt! Bitte bestätige den Link in deiner E-Mail.'
            : 'Supabase-Konto erstellt und angemeldet.'
        );
      } else if (onEmailLogin) {
        await onEmailLogin(emailInput.trim(), passwordInput);
        setShowEmailAuth(false);
        setPasswordInput('');
        setSuccessMsg('Mit Supabase Cloud angemeldet.');
      }
    } catch {
      // authError state is handled by parent
    }
  };

  const publishLiveToChannel = async (doc: ScannedDocRecord): Promise<boolean> => {
    let ok = false;
    if (hasSupabase) {
      try {
        if (await publishLiveDocToSupabase(effectiveChannel, doc)) {
          ok = true;
        }
      } catch {
        // continue to Express fallback
      }
    }
    if (isApiReachable()) {
      try {
        const res = await fetch(getApiUrl('/api/live-docs/publish'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: doc.id,
            channel: effectiveChannel,
            title: doc.title,
            subject: doc.subject,
            content: doc.content,
            googleDocId: doc.googleDocId,
            googleDocUrl: doc.googleDocUrl,
            imageDataUrl: doc.imageDataUrl,
            sourceDevice: doc.sourceDevice,
            syncStatus: doc.syncStatus,
            updatedAt: doc.updatedAt,
          }),
        });
        if (res.ok) ok = true;
      } catch {
        // ignore if supabase already delivered
      }
    }
    return ok;
  };

  const syncDocToCloudIfSignedIn = async (doc: ScannedDocRecord) => {
    if (!googleUser?.uid || !googleUser.emailVerified) return;
    try {
      await upsertScannedDocToCloud(googleUser.uid, doc);
    } catch (err) {
      console.error('Cloud scan sync error:', err);
    }
  };

  const handleImageFile = async (file: File) => {
    if (!file || !file.type.startsWith('image/')) {
      setErrorMsg('Bitte wähle eine Bilddatei (JPG, PNG, HEIC, WebP) aus.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setScanning(true);
    setScanStatusText('Foto wird optimiert und sofort ans Tablet gesendet...');

    const docId = `scan_${Date.now()}`;
    const createdAt = Date.now();
    const baseTitle = file.name
      ? file.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Foto-Scan'
      : 'Foto-Scan';
    const deviceSource: 'smartphone' | 'tablet' =
      isPhoneLayout || dedicatedMobileMode ? 'smartphone' : 'tablet';

    try {
      const { dataUrl, mimeType } = await compressImageFile(file);

      // Phase 1: Immediately save & mirror photo to Tablet BEFORE OCR completes
      let docRecord: ScannedDocRecord = {
        id: docId,
        title: baseTitle,
        subject: 'Texterkennung läuft…',
        content: 'Foto wurde direkt übertragen. Die KI erkennt gerade den Inhalt…',
        imageDataUrl: dataUrl,
        sourceDevice: deviceSource,
        syncStatus: 'scanning',
        createdAt,
        updatedAt: Date.now(),
      };

      await saveScannedDoc(docRecord);
      await onDocsChanged();
      onSelectDoc(docRecord.id);

      const instantPublished = await publishLiveToChannel(docRecord);
      if (instantPublished) {
        setSuccessMsg('Foto sofort ans Tablet gesendet — KI erkennt Text...');
      }
      void syncDocToCloudIfSignedIn(docRecord);

      // Phase 2: Extract worksheet text via Gemini (when Express backend is available)
      let title = baseTitle;
      let subject = 'Allgemein';
      let content = '';
      let aiErrorMsg: string | null = null;
      let ocrNotice: string | null = null;

      if (isApiReachable()) {
        setScanStatusText('KI wandelt Arbeitsblatt in bearbeitbaren Text um...');
        try {
          const scanRes = await fetch(getApiUrl('/api/scan-worksheet'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: dataUrl,
              mimeType,
              fileName: file.name,
            }),
          });

          const ct = scanRes.headers.get('content-type') || '';
          const rawText = await scanRes.text();
          let scanJson: {
            title?: string;
            subject?: string;
            content?: string;
            ocrUnavailable?: boolean;
            notice?: string;
            error?: string;
          } = {};
          if (ct.includes('application/json')) {
            try {
              scanJson = JSON.parse(rawText) as typeof scanJson;
            } catch {
              throw new Error('Server-Antwort beim Scannen konnte nicht gelesen werden.');
            }
          } else {
            throw new Error('KI-Texterkennung auf diesem Host nicht aktiv.');
          }

          if (!scanRes.ok) {
            throw new Error(scanJson.error || 'Arbeitsblatt konnte nicht analysiert werden.');
          }

          title = scanJson.title?.trim() || baseTitle;
          subject = scanJson.subject?.trim() || 'Allgemein';
          content = scanJson.content?.trim() || '';
          if (scanJson.ocrUnavailable && scanJson.notice) {
            ocrNotice = scanJson.notice;
          }
        } catch (scanErr) {
          aiErrorMsg = formatApiError(scanErr, embeddedApk);
          content = docRecord.content;
        }
      } else {
        subject = 'Foto-Scan';
        content = '';
        ocrNotice = instantPublished
          ? 'Foto direkt über Supabase gesichert & gespiegelt — Text kannst du rechts direkt ergänzen.'
          : 'Foto lokal gespeichert — Text kannst du rechts direkt ergänzen.';
      }

      const finalDelivered = instantPublished;
      docRecord = {
        ...docRecord,
        title,
        subject: aiErrorMsg ? 'Foto-Scan' : subject,
        content: aiErrorMsg ? '' : content,
        syncStatus: finalDelivered ? 'synced' : 'local',
        updatedAt: Date.now(),
      };

      await saveScannedDoc(docRecord);
      const publishedPhase2 = await publishLiveToChannel(docRecord);
      const anyLiveDelivered = instantPublished || publishedPhase2;
      if (publishedPhase2 && docRecord.syncStatus === 'local') {
        docRecord = { ...docRecord, syncStatus: 'synced', updatedAt: Date.now() };
        await saveScannedDoc(docRecord);
      }
      await syncDocToCloudIfSignedIn(docRecord);
      await onDocsChanged();
      onSelectDoc(docRecord.id);

      let docsWarning: string | null = null;
      if (!aiErrorMsg && !ocrNotice && googleAccessToken) {
        setScanStatusText('Google Docs-Dokument wird erstellt...');
        try {
          const gDoc = await createGoogleDocFromScan(googleAccessToken, title, content);
          docRecord = {
            ...docRecord,
            googleDocId: gDoc.googleDocId,
            googleDocUrl: gDoc.googleDocUrl,
            syncStatus: 'docs_linked',
            updatedAt: Date.now(),
          };
          await saveScannedDoc(docRecord);
          await publishLiveToChannel(docRecord);
          await syncDocToCloudIfSignedIn(docRecord);
          await onDocsChanged();
        } catch (docsErr) {
          if (docsErr instanceof GoogleAuthExpiredError) {
            onGoogleTokenExpired();
          }
          docsWarning =
            docsErr instanceof Error
              ? docsErr.message
              : 'Google Doc konnte nicht automatisch erstellt werden.';
        }
      }

      if (aiErrorMsg) {
        setErrorMsg(
          anyLiveDelivered
            ? `Foto gesichert & gespiegelt, Texterkennung später erneut möglich: ${aiErrorMsg}`
            : `Foto lokal gespeichert. ${aiErrorMsg}`
        );
      } else if (ocrNotice) {
        setSuccessMsg(ocrNotice);
      } else if (docsWarning) {
        setErrorMsg(
          anyLiveDelivered
            ? `Arbeitsblatt lokal & live gespeichert, aber Google Docs fehlgeschlagen: ${docsWarning}`
            : `Arbeitsblatt lokal gespeichert, Google Docs fehlgeschlagen: ${docsWarning}`
        );
      } else {
        setSuccessMsg(
          docRecord.googleDocId
            ? 'Arbeitsblatt gescannt, als Google Docs erstellt und live auf deinem Tablet.'
            : anyLiveDelivered
            ? 'Foto & Text live an dein Tablet übertragen.'
            : 'Foto & Text lokal auf diesem Gerät gespeichert.'
        );
      }
    } catch (err) {
      setErrorMsg(formatApiError(err, embeddedApk));
    } finally {
      setScanning(false);
      setScanStatusText('');
    }
  };

  const handleSaveLocalEdits = async () => {
    if (!activeDoc) return;
    setErrorMsg(null);
    try {
      const updated: ScannedDocRecord = {
        ...activeDoc,
        title: editTitle.trim() || activeDoc.title,
        subject: editSubject.trim() || activeDoc.subject,
        content: editContent,
        syncStatus: activeDoc.googleDocId ? 'docs_linked' : 'synced',
        updatedAt: Date.now(),
      };
      await saveScannedDoc(updated);
      const liveOk = await publishLiveToChannel(updated);
      if (!liveOk && !updated.googleDocId) {
        await saveScannedDoc({ ...updated, syncStatus: 'local' });
      }
      await syncDocToCloudIfSignedIn(updated);
      await onDocsChanged();
      setSuccessMsg(
        liveOk
          ? 'Änderungen lokal gespeichert und live gespiegelt.'
          : 'Änderungen lokal auf diesem Gerät gespeichert (Live-Server nicht erreichbar).'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Änderungen konnten nicht gespeichert werden.'
      );
    }
  };

  const handleConfirmPushToGoogleDocs = async () => {
    if (!confirmGoogleSyncDoc || !googleAccessToken) return;
    setMutatingGoogleDoc(true);
    setErrorMsg(null);
    try {
      const updatedDoc: ScannedDocRecord = {
        ...confirmGoogleSyncDoc,
        title: editTitle.trim() || confirmGoogleSyncDoc.title,
        subject: editSubject.trim() || confirmGoogleSyncDoc.subject,
        content: editContent,
        updatedAt: Date.now(),
      };

      if (updatedDoc.googleDocId) {
        await updateGoogleDocContent(
          googleAccessToken,
          updatedDoc.googleDocId,
          updatedDoc.content
        );
      } else {
        const created = await createGoogleDocFromScan(
          googleAccessToken,
          updatedDoc.title,
          updatedDoc.content
        );
        updatedDoc.googleDocId = created.googleDocId;
        updatedDoc.googleDocUrl = created.googleDocUrl;
        updatedDoc.syncStatus = 'docs_linked';
      }

      await saveScannedDoc(updatedDoc);
      await publishLiveToChannel(updatedDoc);
      await syncDocToCloudIfSignedIn(updatedDoc);
      await onDocsChanged();
      setConfirmGoogleSyncDoc(null);
      setSuccessMsg('Änderungen in deinem Google Docs-Dokument gespeichert.');
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) {
        onGoogleTokenExpired();
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Docs konnte nicht aktualisiert werden.'
      );
      setConfirmGoogleSyncDoc(null);
    } finally {
      setMutatingGoogleDoc(false);
    }
  };

  const handlePullFromGoogleDocs = async () => {
    if (!activeDoc?.googleDocId || !googleAccessToken) return;
    setSyncingDrive(true);
    setErrorMsg(null);
    try {
      const remote = await fetchGoogleDocContent(googleAccessToken, activeDoc.googleDocId);
      const updated: ScannedDocRecord = {
        ...activeDoc,
        title: remote.title || activeDoc.title,
        content: remote.content,
        updatedAt: Date.now(),
      };
      await saveScannedDoc(updated);
      await onDocsChanged();
      setEditTitle(updated.title);
      setEditContent(updated.content);
      setSuccessMsg('Aktueller Stand aus Google Docs übernommen.');
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) {
        onGoogleTokenExpired();
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Docs konnte nicht abgerufen werden.'
      );
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleSyncDriveDocsList = async () => {
    if (!googleAccessToken) return;
    setSyncingDrive(true);
    setErrorMsg(null);
    try {
      const files = await listGoogleDocsFiles(googleAccessToken);
      for (const f of files.slice(0, 6)) {
        const exists = scannedDocs.some((d) => d.googleDocId === f.id);
        if (!exists) {
          const remote = await fetchGoogleDocContent(googleAccessToken, f.id);
          const imported: ScannedDocRecord = {
            id: `gdoc_${f.id}`,
            title: remote.title || f.name,
            subject: 'Google Docs',
            content: remote.content,
            googleDocId: f.id,
            googleDocUrl:
              f.webViewLink || `https://docs.google.com/document/d/${f.id}/edit`,
            sourceDevice: 'tablet',
            syncStatus: 'docs_linked',
            createdAt: Date.now(),
            updatedAt: f.modifiedTime ? new Date(f.modifiedTime).getTime() : Date.now(),
          };
          await saveScannedDoc(imported);
        }
      }
      await onDocsChanged();
      setSuccessMsg('Google Docs-Dokumente aktualisiert.');
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) {
        onGoogleTokenExpired();
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Drive Abruf fehlgeschlagen.'
      );
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleDeleteDoc = async (id: string) => {
    await deleteScannedDoc(id);
    if (hasSupabase) {
      try {
        await deleteLiveDocInSupabase(effectiveChannel, id);
      } catch {
        // best effort
      }
    }
    if (isApiReachable()) {
      try {
        await fetch(
          getApiUrl(
            `/api/live-docs/${encodeURIComponent(effectiveChannel)}/${encodeURIComponent(id)}`
          ),
          { method: 'DELETE' }
        );
      } catch {
        // best effort delete broadcast
      }
    }
    if (googleUser?.uid && googleUser.emailVerified) {
      try {
        await deleteScannedDocInCloud(googleUser.uid, id);
      } catch (err) {
        console.error('Cloud doc delete error:', err);
      }
    }
    if (activeDoc?.id === id) {
      onSelectDoc(null);
    }
    await onDocsChanged();
  };

  const currentDeviceRole: 'smartphone' | 'tablet' | 'scanner' = dedicatedMobileMode
    ? 'scanner'
    : isPhoneLayout
    ? 'smartphone'
    : 'tablet';

  const currentDeviceLabel =
    currentDeviceRole === 'scanner'
      ? 'LernOS Scanner'
      : currentDeviceRole === 'smartphone'
      ? 'LernOS Handy'
      : 'LernOS Tablet';

  const handleRequestPair = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setPairingBusy(true);
    try {
      const nextCode = googleUser ? effectiveChannel : setSyncChannelCode(channelInput);
      if (!googleUser) {
        setChannelInput(nextCode);
        onSyncChannelChange(nextCode);
      }
      const nowTs = Date.now();
      const pairReq: LivePairRequest = {
        requestId: `pair_${nowTs}_${Math.random().toString(36).slice(2, 6)}`,
        channel: nextCode.toLowerCase(),
        fromDevice: currentDeviceRole,
        targetDevice: targetPairDevice,
        deviceLabel: currentDeviceLabel,
        status: 'pending',
        createdAt: nowTs,
        updatedAt: nowTs,
      };

      let sent = false;
      if (hasSupabase) {
        try {
          if (await sendLivePairToSupabase(pairReq)) {
            sent = true;
          }
        } catch {
          // continue to express
        }
      }
      if (isApiReachable()) {
        try {
          const res = await fetch(getApiUrl('/api/live-sync/pair'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              channel: nextCode,
              fromDevice: currentDeviceRole,
              targetDevice: targetPairDevice,
              deviceLabel: currentDeviceLabel,
            }),
          });
          if (res.ok) sent = true;
        } catch {
          // handled below
        }
      }

      if (!sent) {
        throw new Error('Kopplungsanfrage konnte nicht gesendet werden.');
      }
      setSuccessMsg(
        `Kopplungsanfrage an ${
          targetPairDevice === 'tablet'
            ? 'Tablet'
            : targetPairDevice === 'scanner'
            ? 'Scanner'
            : 'Handy'
        } gesendet — dort bestätigen.`
      );
      if (onForceSyncPoll) {
        void onForceSyncPoll();
      }
    } catch (err) {
      setErrorMsg(formatApiError(err, embeddedApk));
    } finally {
      setPairingBusy(false);
    }
  };

  const handleRetryOcr = async () => {
    if (!activeDoc?.imageDataUrl) return;
    if (!isApiReachable()) {
      setErrorMsg(
        'Automatische KI-Texterkennung benötigt einen aktiven Backend-Server mit Gemini-Key. Foto und manueller Text werden weiterhin live über Supabase gespiegelt.'
      );
      return;
    }
    setRetryingOcr(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(getApiUrl('/api/scan-worksheet'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: activeDoc.imageDataUrl,
          mimeType: 'image/jpeg',
          fileName: activeDoc.title,
        }),
      });
      const ct = res.headers.get('content-type') || '';
      const rawText = await res.text();
      let scanJson: {
        title?: string;
        subject?: string;
        content?: string;
        ocrUnavailable?: boolean;
        notice?: string;
        error?: string;
      } = {};
      if (ct.includes('application/json')) {
        try {
          scanJson = JSON.parse(rawText) as typeof scanJson;
        } catch {
          throw new Error('Server-Antwort beim Scannen ungültig.');
        }
      } else {
        throw new Error('KI-Texterkennung auf diesem Host nicht verfügbar.');
      }
      if (!res.ok) {
        throw new Error(scanJson.error || 'Texterkennung fehlgeschlagen.');
      }
      if (scanJson.ocrUnavailable && scanJson.notice) {
        setSuccessMsg(scanJson.notice);
        return;
      }
      const updated: ScannedDocRecord = {
        ...activeDoc,
        title: scanJson.title?.trim() || activeDoc.title,
        subject: scanJson.subject?.trim() || activeDoc.subject,
        content: scanJson.content?.trim() || activeDoc.content,
        syncStatus: activeDoc.googleDocId ? 'docs_linked' : 'synced',
        updatedAt: Date.now(),
      };
      await saveScannedDoc(updated);
      const liveOk = await publishLiveToChannel(updated);
      await syncDocToCloudIfSignedIn(updated);
      await onDocsChanged();
      setEditTitle(updated.title);
      setEditSubject(updated.subject);
      setEditContent(updated.content);
      setSuccessMsg(
        liveOk
          ? 'Texterkennung erfolgreich abgeschlossen und live gespiegelt.'
          : 'Texterkennung abgeschlossen und lokal gespeichert.'
      );
    } catch (err) {
      setErrorMsg(formatApiError(err, embeddedApk));
    } finally {
      setRetryingOcr(false);
    }
  };

  const handleStapleToMappe = async (mappeId: string) => {
    if (!activeDoc) return;
    const target = mappen.find((m) => m.id === mappeId);
    if (!target) return;
    setStapleBusy(true);
    setErrorMsg(null);
    try {
      const note: MappeNote = {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        title: editTitle.trim() || activeDoc.title,
        content: editContent.trim() || `Fach: ${editSubject.trim() || activeDoc.subject}`,
        imageDataUrl: activeDoc.imageDataUrl,
        attachmentType: 'scan',
        createdAt: Date.now(),
      };
      const updatedMappe: OrdnerMappe = {
        ...target,
        notes: [note, ...target.notes],
        updatedAt: Date.now(),
      };
      await saveMappe(updatedMappe);
      if (onCloudSyncMappe) void onCloudSyncMappe(updatedMappe);
      if (onMappenChanged) await onMappenChanged();
      setShowStapleModal(false);
      setSuccessMsg(`In „${target.ce} - ${target.teacher}“ abgeheftet.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Konnte nicht in die Mappe geheftet werden.'
      );
    } finally {
      setStapleBusy(false);
    }
  };

  const pendingQueueDocs = scannedDocs.filter(
    (d) => d.syncStatus === 'pending' || d.syncStatus === 'local'
  );

  const handleFlushQueue = async () => {
    if (!onFlushPendingDocs || pendingQueueDocs.length === 0) return;
    setFlushingQueue(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await onFlushPendingDocs();
      if (result.synced > 0 && result.remaining === 0) {
        setSuccessMsg(`${result.synced} vorgemerkte(r) Scan(s) erfolgreich synchronisiert.`);
      } else if (result.synced > 0) {
        setSuccessMsg(
          `${result.synced} Scan(s) übertragen, ${result.remaining} noch in der Warteschlange.`
        );
      } else {
        setErrorMsg(
          formatApiError(new TypeError('Failed to fetch'), embeddedApk)
        );
      }
    } finally {
      setFlushingQueue(false);
    }
  };

  const activePendingRequest = pairRequests.find(
    (r) => r.status === 'pending' && r.fromDevice === currentDeviceRole
  );
  const incomingPairForMe = pairRequests.find(
    (r) => r.status === 'pending' && r.fromDevice !== currentDeviceRole
  );

  const chromeScannerHref = buildChromeScannerUrl(effectiveChannel);

  const handleRecheckServer = async (overrideUrl?: string) => {
    setRecheckingServer(true);
    setServerCheckFeedback(null);
    setErrorMsg(null);
    try {
      const ok = onRecheckServer ? await onRecheckServer(overrideUrl) : false;
      if (ok) {
        setSuccessMsg(
          hasSupabase
            ? 'Supabase Live-Sync verbunden.'
            : `Verbunden mit ${getActiveRemoteBase()}.`
        );
        setShowCustomServerUrl(false);
      } else {
        setServerCheckFeedback(
          hasSupabase
            ? 'Supabase-Tabellen noch nicht gefunden — bitte führe einmalig das SQL-Schema im Supabase SQL-Editor aus.'
            : 'Noch nicht erreichbar. Prüfe die Supabase-Verbindung oder öffne den Scanner im Browser.'
        );
      }
    } finally {
      setRecheckingServer(false);
    }
  };

  const liveStatusLabel =
    liveSyncState === 'connected'
      ? `Live verbunden · ${effectiveChannel}`
      : supabaseSchemaMissing
      ? `Supabase-Schema fehlt · ${effectiveChannel}`
      : liveSyncState === 'reconnecting'
      ? `Verbinde… · ${effectiveChannel}`
      : liveSyncState === 'unreachable'
      ? `Cloud/Server nicht verbunden · ${effectiveChannel}`
      : `Offline · ${effectiveChannel}`;

  const liveDotClass =
    liveSyncState === 'connected'
      ? 'bg-emerald-500'
      : liveSyncState === 'reconnecting'
      ? 'bg-amber-500 animate-pulse'
      : 'bg-rose-500';

  // ========================================================
  // DEDICATED PHONE SCANNER APP MODE (PWA / ?mode=scanner)
  // ========================================================
  if (dedicatedMobileMode) {
    return (
      <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImageFile(f);
            e.target.value = '';
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImageFile(f);
            e.target.value = '';
          }}
        />

        {/* Compact Top Header */}
        <div className="px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-900 dark:text-white truncate">
              LernOS Handy-Scanner
            </h1>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5 mt-0.5">
              <span className={`w-2 h-2 rounded-full shrink-0 ${liveDotClass}`} />
              <span>{liveStatusLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {(onForceSyncPoll || onRecheckServer) && (
              <button
                type="button"
                onClick={() =>
                  void (liveSyncState === 'unreachable' && onRecheckServer
                    ? handleRecheckServer()
                    : onForceSyncPoll?.())
                }
                title="Verbindung prüfen & sofort abgleichen"
                className="min-h-[40px] w-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center cursor-pointer"
              >
                <RefreshCw
                  className={`w-4 h-4 text-slate-700 dark:text-slate-300 ${
                    recheckingServer ? 'animate-spin' : ''
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleDedicatedMobileMode}
              className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Zu LernOS
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto os-scroll p-4 space-y-4">
          {/* High-craft Hero Visual */}
          <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            {!heroImgFailed ? (
              <img
                src={HERO_IMAGE_PATH}
                alt="Arbeitsblatt scannen und direkt auf dem Tablet als Dokument bearbeiten"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-44 object-cover block"
              />
            ) : (
              <div className="w-full h-36 bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                <Camera className="w-8 h-8" />
              </div>
            )}
            <div className="p-4">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                Foto machen · Sofort auf Tablet & Docs
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                Fotografiere dein Arbeitsblatt ab. Es wird automatisch als bearbeitbares
                Docs-Dokument erstellt und live an dein Tablet übertragen.
              </p>
            </div>
          </div>

          {/* Supabase Cloud Account & Google Docs Bar */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {googleUser ? (
                <div className="flex items-center justify-between w-full gap-2">
                  <div className="text-xs text-slate-700 dark:text-slate-300 truncate">
                    {googleAccessToken ? 'Google & Supabase:' : 'Supabase Cloud:'}{' '}
                    <strong>{googleUser.email}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={onGoogleLogout}
                    className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Abmelden</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    Cloud-Sync & Docs verbinden:
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {hasSupabase && (onEmailLogin || onEmailRegister) && (
                      <button
                        type="button"
                        onClick={() => setShowEmailAuth((v) => !v)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Mail className="w-3.5 h-3.5 shrink-0" />
                        <span>E-Mail Cloud-Login</span>
                      </button>
                    )}
                    {embeddedApk ? (
                      <a
                        href={chromeScannerHref}
                        target="_blank"
                        rel="noreferrer"
                        className="min-h-[40px] max-w-full px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center justify-center text-center gap-1.5 whitespace-normal"
                      >
                        <span>Google Docs (Chrome)</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    ) : (
                      <GoogleSignInButton onClick={onGoogleLogin} loading={isSigningIn} />
                    )}
                  </div>
                </div>
              )}
            </div>

            {showEmailAuth && !googleUser && hasSupabase && (
              <form
                onSubmit={(e) => void handleSubmitEmailAuth(e)}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
                  <span>
                    {emailAuthMode === 'login'
                      ? 'Mit Supabase-Konto anmelden'
                      : 'Neues Supabase-Konto erstellen'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setEmailAuthMode((m) => (m === 'login' ? 'register' : 'login'))
                    }
                    className="text-[11px] text-sky-600 dark:text-sky-400 underline cursor-pointer"
                  >
                    {emailAuthMode === 'login' ? 'Registrieren' : 'Schon registriert?'}
                  </button>
                </div>
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="E-Mail-Adresse"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Passwort (mind. 6 Zeichen)"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <button
                  type="submit"
                  disabled={isSigningIn}
                  className="w-full h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {isSigningIn
                    ? 'Verbinde…'
                    : emailAuthMode === 'login'
                    ? 'Anmelden'
                    : 'Konto erstellen'}
                </button>
              </form>
            )}

            <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <PWAInstallButton compact={true} />
                {!googleUser && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Sync-Code:
                    </span>
                    <input
                      type="text"
                      value={channelInput}
                      onChange={(e) => setChannelInput(e.target.value)}
                      onBlur={() => {
                        const next = setSyncChannelCode(channelInput);
                        setChannelInput(next);
                        onSyncChannelChange(next);
                      }}
                      aria-label="Sync-Code"
                      className="w-32 h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular uppercase"
                    />
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Zielgerät für Live-Koppelung:</span>
                  {pairedDeviceLabel && (
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium truncate max-w-[140px]">
                      {pairedDeviceLabel}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'tablet', label: 'Tablet', icon: <Tablet className="w-3.5 h-3.5" /> },
                      { id: 'smartphone', label: 'Handy', icon: <Smartphone className="w-3.5 h-3.5" /> },
                      { id: 'scanner', label: 'Scanner', icon: <Camera className="w-3.5 h-3.5" /> },
                    ] as const
                  ).map((dev) => (
                    <button
                      key={dev.id}
                      type="button"
                      onClick={() => setTargetPairDevice(dev.id)}
                      className={`h-9 rounded-xl text-xs font-medium flex items-center justify-center gap-1 cursor-pointer ${
                        targetPairDevice === dev.id
                          ? 'bg-teal-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {dev.icon}
                      <span>{dev.label}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={pairingBusy}
                  onClick={() => void handleRequestPair()}
                  className="w-full min-h-[38px] rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {pairingBusy
                    ? 'Sende Anfrage…'
                    : activePendingRequest
                    ? 'Warte auf Bestätigung… (erneut senden)'
                    : 'Gerät koppeln & bestätigen'}
                </button>
              </div>

              {hasSupabase && supabaseSchemaMissing && (
                <div className="mt-2 p-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2.5 text-xs">
                  <div className="font-semibold text-amber-900 dark:text-amber-100">
                    Supabase-Tabellen einmalig anlegen
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
                    Dein Supabase-Projekt ist verbunden, aber die Tabellen fehlen noch.
                    Kopiere das SQL-Schema, füge es im Supabase SQL-Editor ein und klicke
                    auf Run.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopySchemaSql()}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedSchema ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedSchema ? 'SQL kopiert' : 'SQL-Schema kopieren'}</span>
                    </button>
                    {supabaseSqlEditorUrl && (
                      <a
                        href={supabaseSqlEditorUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <span>SQL-Editor öffnen</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={recheckingServer}
                      onClick={() => void handleRecheckServer()}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${recheckingServer ? 'animate-spin' : ''}`}
                      />
                      <span>Erneut prüfen</span>
                    </button>
                  </div>
                </div>
              )}

              {embeddedApk && !supabaseSchemaMissing && (liveSyncState === 'unreachable' || showCustomServerUrl) && (
                <div className="mt-2 p-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2.5 text-xs">
                  <div className="font-semibold text-amber-900 dark:text-amber-100">
                    Cloud- & Live-Verbindung (Supabase / Server)
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
                    {hasSupabase
                      ? 'Supabase ist aktiv — falls dein Gerät offline oder im Schulnetz war, Verbindung neu prüfen oder in Chrome öffnen.'
                      : 'Supabase-Konfiguration fehlt noch — öffne LernOS im Browser oder prüfe die Verbindung.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={chromeScannerHref}
                      target="_blank"
                      rel="noreferrer"
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <span>In Chrome öffnen</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      disabled={recheckingServer}
                      onClick={() => void handleRecheckServer()}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${recheckingServer ? 'animate-spin' : ''}`}
                      />
                      <span>{recheckingServer ? 'Prüfe…' : 'Verbindung prüfen'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCustomServerUrl((v) => !v)}
                      className="text-[11px] font-medium text-amber-900 dark:text-amber-200 underline cursor-pointer"
                    >
                      {showCustomServerUrl ? 'URL ausblenden' : 'Eigene App-URL'}
                    </button>
                  </div>

                  {showCustomServerUrl && (
                    <div className="space-y-1.5 pt-1">
                      <input
                        type="url"
                        value={customServerUrlInput}
                        onChange={(e) => setCustomServerUrlInput(e.target.value)}
                        placeholder="https://deine-app.onrender.com"
                        className="w-full h-9 px-2.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={recheckingServer}
                          onClick={() => void handleRecheckServer(customServerUrlInput)}
                          className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          URL speichern & testen
                        </button>
                        {getCustomApiBase() && (
                          <button
                            type="button"
                            disabled={recheckingServer}
                            onClick={() => {
                              setCustomServerUrlInput('');
                              void handleRecheckServer('');
                            }}
                            className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-800 text-[11px] cursor-pointer"
                          >
                            Zurücksetzen
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {serverCheckFeedback && (
                    <div className="text-[11px] text-rose-700 dark:text-rose-300">
                      {serverCheckFeedback}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Status Feedback */}
          {!isOnline && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>Offline — Scans landen in der Warteschlange bis Internet besteht.</span>
            </div>
          )}

          {pendingQueueDocs.length > 0 && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2 text-amber-900 dark:text-amber-100 font-medium">
                <span>
                  Offline-Warteschlange · {pendingQueueDocs.length}{' '}
                  {pendingQueueDocs.length === 1 ? 'Scan' : 'Scans'} lokal
                </span>
              </div>
              {onFlushPendingDocs && (
                <button
                  type="button"
                  disabled={!isOnline || flushingQueue}
                  onClick={() => void handleFlushQueue()}
                  className="w-full min-h-[38px] px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${flushingQueue ? 'animate-spin' : ''}`} />
                  <span>
                    {flushingQueue ? 'Synchronisiere…' : 'Alle jetzt synchronisieren'}
                  </span>
                </button>
              )}
            </div>
          )}

          {authError && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-200 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span>{authError}</span>
                <button type="button" onClick={onClearAuthError} className="cursor-pointer shrink-0">
                  <X className="w-4 h-4" />
                </button>
              </div>
              {embeddedApk && (
                <a
                  href={chromeScannerHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-medium"
                >
                  <span>In Chrome für Google Login öffnen</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {scanning && (
            <div className="rounded-2xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 p-4 flex items-center gap-3 text-sm text-sky-900 dark:text-sky-100">
              <Loader2 className="w-5 h-5 animate-spin text-sky-600 shrink-0" />
              <span>{scanStatusText}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-200 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span className="leading-relaxed">{errorMsg}</span>
                <button
                  type="button"
                  onClick={() => setErrorMsg(null)}
                  className="cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {embeddedApk &&
                /chrome|browser|publish|veröffentlicht|server|erreichbar/i.test(errorMsg) && (
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={chromeScannerHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium"
                    >
                      <span>In Chrome öffnen</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    {onRecheckServer && (
                      <button
                        type="button"
                        disabled={recheckingServer}
                        onClick={() => void handleRecheckServer()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-700 text-rose-700 dark:text-rose-200 font-medium cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${recheckingServer ? 'animate-spin' : ''}`}
                        />
                        <span>Erneut prüfen</span>
                      </button>
                    )}
                  </div>
                )}
            </div>
          )}

          {successMsg && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                {successMsg}
              </span>
              <button
                type="button"
                onClick={() => setSuccessMsg(null)}
                className="cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Thumb-Zone Primary Camera & Upload Actions */}
          <div className="grid grid-cols-1 gap-3 pt-1">
            <button
              type="button"
              disabled={scanning}
              onClick={() => cameraInputRef.current?.click()}
              className="w-full min-h-[56px] px-5 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold flex items-center justify-center gap-2.5 shadow-md transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Camera className="w-5 h-5" />
              <span>Arbeitsblatt abfotografieren</span>
            </button>

            <button
              type="button"
              disabled={scanning}
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[48px] px-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <ImageUp className="w-4 h-4" />
              <span>Bilddatei auswählen</span>
            </button>
          </div>

          {/* Recent Mobile Scans */}
          {scannedDocs.length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Zuletzt gesendet ({scannedDocs.length})
              </div>
              {scannedDocs.slice(0, 5).map((doc) => (
                <div
                  key={doc.id}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectDoc(doc.id);
                      onToggleDedicatedMobileMode();
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {doc.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {doc.subject} · {doc.googleDocId ? 'Google Docs verknüpft' : 'Tippen zum Bearbeiten'}
                    </div>
                  </button>
                  {doc.googleDocUrl && (
                    <a
                      href={doc.googleDocUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="min-h-[38px] px-3 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 text-xs font-medium inline-flex items-center gap-1 shrink-0"
                    >
                      <span>Docs</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ========================================================
  // FULL TABLET / SMARTPHONE WORKSPACE SCANNER & DOCS MIRROR
  // ========================================================
  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative overflow-hidden">
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImageFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImageFile(f);
          e.target.value = '';
        }}
      />

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            disabled={scanning}
            onClick={() => cameraInputRef.current?.click()}
            className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Camera className="w-4 h-4" />
            <span>Abfotografieren</span>
          </button>

          <button
            type="button"
            disabled={scanning}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <ImageUp className="w-4 h-4" />
            <span>Bild hochladen</span>
          </button>

          <button
            type="button"
            onClick={onToggleDedicatedMobileMode}
            className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium hidden sm:flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Smartphone className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>Handy-Scanner-Ansicht</span>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {googleUser ? (
            <div className="flex items-center gap-2">
              {googleAccessToken && (
                <button
                  type="button"
                  disabled={syncingDrive}
                  onClick={handleSyncDriveDocsList}
                  title="Google Docs abrufen"
                  className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingDrive ? 'animate-spin' : ''}`} />
                  <span className="hidden md:inline">Docs syncen</span>
                </button>
              )}
              <button
                type="button"
                onClick={onGoogleLogout}
                title={`Angemeldet als ${googleUser.email}`}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden lg:inline truncate max-w-[140px]">
                  {googleUser.email}
                </span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {hasSupabase && (onEmailLogin || onEmailRegister) && (
                <button
                  type="button"
                  onClick={() => setShowEmailAuth((v) => !v)}
                  className="min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5 shrink-0" />
                  <span>Supabase Login</span>
                </button>
              )}
              {embeddedApk ? (
                <a
                  href={chromeScannerHref}
                  target="_blank"
                  rel="noreferrer"
                  className="min-h-[40px] max-w-full px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center justify-center text-center gap-1.5 whitespace-normal"
                >
                  <span>Google Docs (Chrome)</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              ) : (
                <GoogleSignInButton
                  onClick={onGoogleLogin}
                  loading={isSigningIn}
                  label="Google Docs verbinden"
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Status & Error Banners */}
      {scanning && (
        <div className="px-4 py-2.5 bg-sky-50 dark:bg-sky-950/60 border-b border-sky-200 dark:border-sky-800 flex items-center gap-2.5 text-xs font-medium text-sky-900 dark:text-sky-100 shrink-0">
          <Loader2 className="w-4 h-4 animate-spin text-sky-600 shrink-0" />
          <span>{scanStatusText}</span>
        </div>
      )}

      {authError && (
        <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-800 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-200 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <span>{authError}</span>
            {embeddedApk && (
              <a
                href={chromeScannerHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-medium"
              >
                <span>In Chrome öffnen</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
          <button type="button" onClick={onClearAuthError} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-800 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-200 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
            <span>{errorMsg}</span>
            {embeddedApk &&
              /chrome|browser|publish|veröffentlicht|server|erreichbar/i.test(errorMsg) && (
                <a
                  href={chromeScannerHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-medium shrink-0"
                >
                  <span>In Chrome öffnen</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="px-4 py-2.5 bg-emerald-50 dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-800 flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-200 shrink-0">
          <span className="flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            {successMsg}
          </span>
          <button type="button" onClick={() => setSuccessMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split Area: Left List / Upload + Right Live Docs Mirror */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left Sidebar: Scanned Docs List + PWA Handy-Sync Card */}
        <aside
          className={`${
            isPhoneLayout ? 'max-h-[46%] border-b' : 'lg:w-80 border-r'
          } border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 flex flex-col shrink-0 overflow-hidden`}
        >
          {/* Handy-Scanner App & Live Sync Box */}
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className={`w-2 h-2 rounded-full shrink-0 ${liveDotClass}`} />
                <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  Handy-zu-Tablet Live-Sync
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] font-mono-tabular text-sky-600 dark:text-sky-400 truncate max-w-[110px]">
                  {effectiveChannel}
                </span>
                {(onForceSyncPoll || onRecheckServer) && (
                  <button
                    type="button"
                    onClick={() =>
                      void (liveSyncState === 'unreachable' && onRecheckServer
                        ? handleRecheckServer()
                        : onForceSyncPoll?.())
                    }
                    title="Verbindung prüfen & jetzt abgleichen"
                    className="p-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${recheckingServer ? 'animate-spin' : ''}`} />
                  </button>
                )}
                {isPhoneLayout && (
                  <button
                    type="button"
                    onClick={() => setSyncBoxExpanded((v) => !v)}
                    className="px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    {syncBoxExpanded ? 'Weniger' : 'Koppeln'}
                  </button>
                )}
              </div>
            </div>

            {showEmailAuth && !googleUser && hasSupabase && (
              <form
                onSubmit={(e) => void handleSubmitEmailAuth(e)}
                className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5"
              >
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                  <span>
                    {emailAuthMode === 'login' ? 'Supabase Login' : 'Supabase Konto'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setEmailAuthMode((m) => (m === 'login' ? 'register' : 'login'))
                    }
                    className="text-sky-600 dark:text-sky-400 underline cursor-pointer"
                  >
                    {emailAuthMode === 'login' ? 'Neu registrieren' : 'Anmelden'}
                  </button>
                </div>
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="E-Mail"
                  className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Passwort (min. 6 Zeichen)"
                  className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <button
                  type="submit"
                  disabled={isSigningIn}
                  className="w-full h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {isSigningIn
                    ? 'Verbinde…'
                    : emailAuthMode === 'login'
                    ? 'Anmelden'
                    : 'Registrieren'}
                </button>
              </form>
            )}

            {hasSupabase && supabaseSchemaMissing && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2 text-[11px]">
                <div className="text-amber-900 dark:text-amber-100 font-semibold leading-snug">
                  Supabase-Tabellen fehlen noch — einmalig SQL-Schema ausführen:
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopySchemaSql()}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedSchema ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedSchema ? 'Kopiert' : 'SQL kopieren'}</span>
                  </button>
                  {supabaseSqlEditorUrl && (
                    <a
                      href={supabaseSqlEditorUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold inline-flex items-center gap-1"
                    >
                      <span>SQL-Editor</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={recheckingServer}
                    onClick={() => void handleRecheckServer()}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${recheckingServer ? 'animate-spin' : ''}`} />
                    <span>Prüfen</span>
                  </button>
                </div>
              </div>
            )}

            {embeddedApk && !supabaseSchemaMissing && liveSyncState === 'unreachable' && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2 text-[11px]">
                <div className="text-amber-900 dark:text-amber-100 font-medium leading-snug">
                  {hasSupabase
                    ? 'Verbindung wird geprüft — oder direkt in Chrome öffnen:'
                    : 'Supabase-Konfiguration fehlt — in Chrome öffnen oder Verbindung prüfen:'}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <a
                    href={chromeScannerHref}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-sky-600 text-white font-medium inline-flex items-center gap-1"
                  >
                    <span>In Chrome öffnen</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <button
                    type="button"
                    disabled={recheckingServer}
                    onClick={() => void handleRecheckServer()}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${recheckingServer ? 'animate-spin' : ''}`} />
                    <span>Prüfen</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCustomServerUrl((v) => !v)}
                    className="px-1.5 py-1 text-amber-900 dark:text-amber-200 underline cursor-pointer"
                  >
                    URL
                  </button>
                </div>
                {showCustomServerUrl && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={customServerUrlInput}
                      onChange={(e) => setCustomServerUrlInput(e.target.value)}
                      placeholder="https://deine-app.onrender.com"
                      className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-[11px] font-mono-tabular"
                    />
                    <button
                      type="button"
                      disabled={recheckingServer}
                      onClick={() => void handleRecheckServer(customServerUrlInput)}
                      className="h-8 px-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      OK
                    </button>
                  </div>
                )}
              </div>
            )}

            {syncBoxExpanded && (
              <>
                {!googleUser && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={channelInput}
                      onChange={(e) => setChannelInput(e.target.value)}
                      placeholder="Kopplungscode"
                      className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono-tabular uppercase"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = setSyncChannelCode(channelInput);
                        setChannelInput(next);
                        onSyncChannelChange(next);
                      }}
                      className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium cursor-pointer shrink-0"
                    >
                      Koppeln
                    </button>
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Gerät wählen:</span>
                    {pairedDeviceLabel && (
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium truncate max-w-[140px]">
                        {pairedDeviceLabel}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'tablet', label: 'Tablet' },
                        { id: 'smartphone', label: 'Handy' },
                        { id: 'scanner', label: 'Scanner' },
                      ] as const
                    ).map((dev) => (
                      <button
                        key={dev.id}
                        type="button"
                        onClick={() => setTargetPairDevice(dev.id)}
                        className={`h-8 rounded-lg text-[11px] font-medium cursor-pointer ${
                          targetPairDevice === dev.id
                            ? 'bg-teal-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {dev.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={pairingBusy}
                    onClick={() => void handleRequestPair()}
                    className="w-full h-8 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {pairingBusy
                      ? 'Verbinde…'
                      : activePendingRequest
                      ? 'Warte auf Bestätigung…'
                      : 'Gerät koppeln'}
                  </button>

                  {incomingPairForMe && onRespondPairRequest && (
                    <div className="p-2 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 space-y-1.5">
                      <div className="text-[11px] font-medium text-teal-900 dark:text-teal-100">
                        Anfrage: {incomingPairForMe.deviceLabel}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onRespondPairRequest(incomingPairForMe, true)}
                          className="flex-1 h-7 rounded bg-teal-600 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Bestätigen
                        </button>
                        <button
                          type="button"
                          onClick={() => void onRespondPairRequest(incomingPairForMe, false)}
                          className="px-2 h-7 rounded bg-white dark:bg-slate-800 text-[11px] cursor-pointer"
                        >
                          Nein
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <PWAInstallButton compact={true} />
              </>
            )}
          </div>

          {/* Scanned Docs List & Offline Queue */}
          <div className="flex-1 min-h-[84px] overflow-y-auto os-scroll p-3 space-y-2">
            {pendingQueueDocs.length > 0 && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-900 dark:text-amber-100">
                  <span>
                    Offline-Warteschlange ({pendingQueueDocs.length})
                  </span>
                  {onFlushPendingDocs && (
                    <button
                      type="button"
                      disabled={!isOnline || flushingQueue}
                      onClick={() => void handleFlushQueue()}
                      className="px-2 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${flushingQueue ? 'animate-spin' : ''}`}
                      />
                      <span>{flushingQueue ? 'Sendet…' : 'Alle syncen'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {scannedDocs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                Noch keine Arbeitsblätter gescannt.
              </p>
            ) : (
              scannedDocs.map((doc) => {
                const selected = activeDoc?.id === doc.id;
                return (
                  <div
                    key={doc.id}
                    className={`rounded-xl border p-2.5 transition-colors flex items-start justify-between gap-2 ${
                      selected
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectDoc(doc.id)}
                      className="flex items-start gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      {doc.imageDataUrl ? (
                        <img
                          src={doc.imageDataUrl}
                          alt={doc.title}
                          referrerPolicy="no-referrer"
                          className="w-10 h-12 object-cover rounded border border-slate-200 dark:border-slate-700 shrink-0 bg-white"
                        />
                      ) : (
                        <div className="w-10 h-12 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4 text-sky-600" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {doc.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {doc.subject} ·{' '}
                          {doc.sourceDevice === 'smartphone' ? 'Handy' : 'Tablet'}
                        </div>
                        {doc.googleDocId ? (
                          <div className="text-[11px] text-sky-600 dark:text-sky-400 mt-0.5">
                            Google Docs aktiv
                          </div>
                        ) : (doc.syncStatus === 'pending' || doc.syncStatus === 'local') ? (
                          <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
                            Lokal vorgemerkt (Warteschlange)
                          </div>
                        ) : null}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteDoc(doc.id)}
                      aria-label="Scan entfernen"
                      className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Area: High-Craft Showcase / Upload OR Live Docs Mirror Editor */}
        <div
          className="flex-1 overflow-y-auto overflow-x-hidden os-scroll p-3 sm:p-6"
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleImageFile(f);
          }}
        >
          {!activeDoc ? (
            <div className="max-w-3xl mx-auto space-y-5">
              {/* High-Craft Editorial Showcase Card */}
              <div className="rounded-2xl overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm grid grid-cols-1 md:grid-cols-2 items-stretch">
                <div className="relative min-h-[220px] bg-slate-100 dark:bg-slate-800">
                  {!heroImgFailed ? (
                    <img
                      src={HERO_IMAGE_PATH}
                      alt="Arbeitsblatt scannen mit Smartphone und direkt auf dem Tablet in Google Docs bearbeiten"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover block"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                      <UploadCloud className="w-10 h-10" />
                    </div>
                  )}
                </div>

                <div className="p-6 flex flex-col justify-center space-y-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white text-balance">
                    Arbeitsblatt scannen & direkt in Docs bearbeiten
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Fotografiere ein Arbeitsblatt mit dem Handy oder lade eine Bilddatei hoch.
                    LernOS überträgt alle Aufgaben und Lückentexte automatisch in ein
                    bearbeitbares Google Docs-Dokument und spiegelt es live auf dein Tablet.
                  </p>

                  <div
                    className={`rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
                      dragOver
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => cameraInputRef.current?.click()}
                        className="min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        <span>Foto aufnehmen</span>
                      </button>
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => fileInputRef.current?.click()}
                        className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ImageUp className="w-4 h-4" />
                        <span>Bild auswählen</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Live Docs Mirror Editor */
            <div className="max-w-5xl mx-auto space-y-4">
              {/* Mirror Action Bar */}
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 overflow-hidden">
                <div className="w-full sm:flex-1 sm:min-w-[220px] min-w-0 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="Dokumenttitel"
                    className="sm:col-span-2 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <input
                    type="text"
                    value={editSubject}
                    onChange={(e) => setEditSubject(e.target.value)}
                    placeholder="Fach"
                    className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
                  <button
                    type="button"
                    onClick={handleSaveLocalEdits}
                    className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 max-w-full cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    <span>Lokal & Live sichern</span>
                  </button>

                  {activeDoc.imageDataUrl && (
                    <button
                      type="button"
                      disabled={retryingOcr}
                      onClick={() => void handleRetryOcr()}
                      className={`min-h-[40px] px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 max-w-full cursor-pointer disabled:opacity-50 ${
                        !editContent.trim()
                          ? 'bg-amber-500 hover:bg-amber-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {retryingOcr ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {retryingOcr ? 'Erkennt Text…' : 'Texterkennung erneut starten'}
                      </span>
                    </button>
                  )}

                  {mappen.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMappeId(mappen[0]?.id ?? '');
                        setShowStapleModal(true);
                      }}
                      className="min-h-[40px] px-3.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium inline-flex items-center gap-1.5 max-w-full cursor-pointer"
                    >
                      <Paperclip className="w-3.5 h-3.5 shrink-0" />
                      <span>In Mappe heften</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      void exportMappeNoteAsPdf(
                        {
                          id: activeDoc.id,
                          title: editTitle.trim() || activeDoc.title,
                          content: editContent,
                          createdAt: activeDoc.updatedAt,
                          imageDataUrl: !editContent.trim() ? activeDoc.imageDataUrl : undefined,
                        },
                        editSubject.trim() || activeDoc.subject || 'Arbeitsblatt'
                      )
                    }
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      exportMappeNoteAsWord(
                        {
                          id: activeDoc.id,
                          title: editTitle.trim() || activeDoc.title,
                          content: editContent,
                          createdAt: activeDoc.updatedAt,
                        },
                        editSubject.trim() || activeDoc.subject || 'Arbeitsblatt'
                      )
                    }
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>.DOC</span>
                  </button>

                  {googleAccessToken ? (
                    <>
                      {activeDoc.googleDocId && (
                        <button
                          type="button"
                          disabled={syncingDrive}
                          onClick={handlePullFromGoogleDocs}
                          className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 max-w-full cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 shrink-0 ${syncingDrive ? 'animate-spin' : ''}`}
                          />
                          <span>Aus Docs laden</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setConfirmGoogleSyncDoc(activeDoc)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 max-w-full cursor-pointer"
                      >
                        <UploadCloud className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {activeDoc.googleDocId
                            ? 'In Google Docs aktualisieren'
                            : 'Als Google Doc erstellen'}
                        </span>
                      </button>

                      {activeDoc.googleDocUrl && (
                        <a
                          href={activeDoc.googleDocUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5 max-w-full"
                        >
                          <span>In Docs öffnen</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>
                      )}
                    </>
                  ) : embeddedApk ? (
                    <a
                      href={chromeScannerHref}
                      target="_blank"
                      rel="noreferrer"
                      className="min-h-[40px] max-w-full px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center justify-center text-center gap-1.5 whitespace-normal"
                    >
                      <span>Im Browser für Docs anmelden</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </a>
                  ) : (
                    <GoogleSignInButton
                      onClick={onGoogleLogin}
                      loading={isSigningIn}
                      label="Mit Google Docs verknüpfen"
                    />
                  )}
                </div>
              </div>

              {/* Side-by-Side Original Photo & Editable Docs Mirror */}
              <div
                className={`grid gap-4 ${
                  activeDoc.imageDataUrl && !isPhoneLayout
                    ? 'grid-cols-1 xl:grid-cols-2'
                    : 'grid-cols-1'
                }`}
              >
                {activeDoc.imageDataUrl && (
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex flex-col">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                      Original-Arbeitsblatt ({activeDoc.sourceDevice === 'smartphone' ? 'Handy-Scan' : 'Tablet-Scan'})
                    </div>
                    <img
                      src={activeDoc.imageDataUrl}
                      alt={activeDoc.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-auto max-h-[540px] object-contain rounded-xl bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                )}

                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col">
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Docs-Dokument (bearbeitbare Spiegelung)
                    </span>
                    <span className="text-[11px] font-mono-tabular text-slate-400">
                      {editContent.length} Zeichen
                    </span>
                  </div>
                  <textarea
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    rows={18}
                    placeholder="Inhalt des Arbeitsblatts bearbeiten..."
                    className="flex-1 w-full p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500 resize-y min-h-[380px]"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Explicit Confirmation Dialog before writing/updating Google Docs */}
      {confirmGoogleSyncDoc && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {confirmGoogleSyncDoc.googleDocId
                ? 'Google Docs-Dokument aktualisieren?'
                : 'Neues Google Docs-Dokument erstellen?'}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {confirmGoogleSyncDoc.googleDocId
                ? `Möchtest du den Inhalt von „${editTitle || confirmGoogleSyncDoc.title}“ in deinem Google Docs-Dokument wirklich überschreiben und aktualisieren?`
                : `Möchtest du das gescannte Arbeitsblatt „${editTitle || confirmGoogleSyncDoc.title}“ als neues Google Docs-Dokument in deinem Google Drive anlegen?`}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={mutatingGoogleDoc}
                onClick={() => setConfirmGoogleSyncDoc(null)}
                className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="button"
                disabled={mutatingGoogleDoc}
                onClick={handleConfirmPushToGoogleDocs}
                className="min-h-[42px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {mutatingGoogleDoc && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Bestätigen & Speichern</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Direct Staple Scan to Ordner Mappe Modal */}
      {showStapleModal && activeDoc && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Arbeitsblatt in Mappe heften
              </h3>
              <button
                type="button"
                onClick={() => setShowStapleModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5 max-h-56 overflow-y-auto os-scroll pr-1">
              {mappen.map((m) => {
                const selected = m.id === selectedMappeId;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMappeId(m.id)}
                    className={`w-full flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left cursor-pointer ${
                      selected
                        ? 'border-violet-500 bg-violet-50/70 dark:bg-violet-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: m.color }}
                      >
                        <Folder className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {m.ce} - {m.teacher}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {m.subject} · {m.notes.length} Eintr.
                        </div>
                      </div>
                    </div>
                    {selected && <Check className="w-4 h-4 text-violet-600 shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              {onOpenOrdner ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowStapleModal(false);
                    onOpenOrdner();
                  }}
                  className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  Mein Ordner öffnen
                </button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowStapleModal(false)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  disabled={!selectedMappeId || stapleBusy}
                  onClick={() => void handleStapleToMappe(selectedMappeId)}
                  className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>{stapleBusy ? 'Heftet…' : 'Einheften'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
