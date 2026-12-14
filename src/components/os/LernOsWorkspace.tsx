import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  CheckSquare,
  Columns2,
  Folder,
  Home,
  Monitor,
  Moon,
  PenTool,
  ScanLine,
  Smartphone,
  Sparkles,
  Sun,
  Tablet,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ArbeitsblattScannerApp,
  type LiveSyncConnectionState,
} from '../apps/ArbeitsblattScannerApp';
import { CollegeblockApp } from '../apps/CollegeblockApp';
import { FachbuchApp } from '../apps/FachbuchApp';
import { HausaufgabenApp } from '../apps/HausaufgabenApp';
import { KiTutorApp } from '../apps/KiTutorApp';
import { MeinOrdnerApp } from '../apps/MeinOrdnerApp';
import { StundenplanApp } from '../apps/StundenplanApp';
import { HomeWidgets } from './HomeWidgets';
import { OsWindow } from './OsWindow';
import { useOnlineStatus } from '../../hooks/usePWAInstall';
import {
  getApiUrl,
  isApiReachable,
  isEmbeddedApkHost,
  probeActiveApiBase,
  REMOTE_LERNOS_URL,
  setCustomApiBase,
} from '../../lib/apiBase';
import {
  checkSupabaseSchemaStatus,
  deleteHomeworkInCloud,
  deleteMappeInCloud,
  fetchLiveDocsFromSupabase,
  fetchLivePairsFromSupabase,
  fetchLiveTimetableFromSupabase,
  publishLiveDocToSupabase,
  publishLiveTimetableToSupabase,
  respondLivePairInSupabase,
  subscribeCloudHomeworks,
  subscribeCloudMappen,
  subscribeCloudScannedDocs,
  subscribeCloudSchedule,
  subscribeSupabaseLiveChannel,
  syncScheduleToCloud,
  upsertHomeworkToCloud,
  upsertMappeToCloud,
  upsertScannedDocToCloud,
  upsertUserProfile,
} from '../../lib/cloudSync';
import {
  clearAccessToken,
  emailSignIn,
  emailSignUp,
  formatGoogleAuthError,
  googleSignIn,
  initAuth,
  logout,
} from '../../lib/googleAuth';
import {
  type CloudUser,
  ensureSupabaseInitialized,
  isSupabaseConfigured,
} from '../../lib/supabase';
import { getLiveScheduleStatus } from '../../lib/scheduleUtils';
import {
  deleteScannedDoc,
  ensureCleanZeroStateMigration,
  exportLernPaketBackup,
  getAllBooks,
  getAllHomeworks,
  getAllMappen,
  getAllNotebookPages,
  getAllNotebooks,
  getAllScannedDocs,
  getSyncChannelCode,
  getTimetable,
  importLernPaketBackup,
  loadOsSettings,
  replaceTimetableEntries,
  resetAllLernOsStorage,
  saveHomework,
  saveMappe,
  saveOsSettings,
  saveScannedDoc,
  type BackupImportSummary,
} from '../../lib/storage';
import type {
  AppId,
  BookRecord,
  DeviceMode,
  HomeworkItem,
  LivePairRequest,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
  ThemeMode,
} from '../../types/os';

const LIGHT_WALLPAPER = '/src/assets/images/os_wallpaper_light_1796930751277.jpg';
const DARK_WALLPAPER = '/src/assets/images/os_wallpaper_dark_1796930751911.jpg';
const TIMETABLE_UPDATED_AT_KEY = 'lernos_timetable_updated_at_v1';
const CURRENT_APP_VERSION = '1.0.9';

interface LernOsWorkspaceProps {
  initialMode?: 'scanner' | 'tablet' | 'smartphone' | 'auto';
  onExitToPortal?: () => void;
}

export const LernOsWorkspace: React.FC<LernOsWorkspaceProps> = ({
  initialMode = 'auto',
  onExitToPortal,
}) => {
  const initialSettings = useMemo(() => loadOsSettings(), []);

  const [theme, setTheme] = useState<ThemeMode>(initialSettings.theme);
  const [deviceMode, setDeviceMode] = useState<DeviceMode>(() => {
    if (initialMode === 'tablet') return 'tablet';
    if (initialMode === 'smartphone' || initialMode === 'scanner') return 'smartphone';
    return initialSettings.deviceMode;
  });
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );

  const [dedicatedMobileMode, setDedicatedMobileMode] = useState<boolean>(
    initialMode === 'scanner'
  );
  const [activeApp, setActiveApp] = useState<AppId | null>(
    initialMode === 'scanner' ? 'scanner' : null
  );
  const [splitMode, setSplitMode] = useState<boolean>(false);

  const [books, setBooks] = useState<BookRecord[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(initialSettings.activeBookId);
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [activeNotebookId, setActiveNotebookId] = useState<string | null>(
    initialSettings.activeNotebookId
  );
  const [latestPages, setLatestPages] = useState<NotebookPage[]>([]);
  const [scheduleEntries, setScheduleEntries] = useState<ScheduleEntry[]>([]);
  const [mappen, setMappen] = useState<OrdnerMappe[]>([]);
  const [scannedDocs, setScannedDocs] = useState<ScannedDocRecord[]>([]);
  const [homeworks, setHomeworks] = useState<HomeworkItem[]>([]);
  const [aiPrefillQuestion, setAiPrefillQuestion] = useState<string | null>(null);
  const [activeScanDocId, setActiveScanDocId] = useState<string | null>(null);
  const [syncChannel, setSyncChannel] = useState<string>(() => getSyncChannelCode());
  const [liveIncomingBanner, setLiveIncomingBanner] = useState<ScannedDocRecord | null>(null);
  const [pairRequests, setPairRequests] = useState<LivePairRequest[]>([]);
  const [pairedDeviceLabel, setPairedDeviceLabel] = useState<string | null>(() => {
    try {
      return localStorage.getItem(`lernos_paired_device_${getSyncChannelCode().toLowerCase()}`);
    } catch {
      return null;
    }
  });
  const [updateNotice, setUpdateNotice] = useState<{
    latestVersion: string;
    downloadUrl: string;
  } | null>(null);

  const [apiBaseReady, setApiBaseReady] = useState<boolean>(false);
  const [supabaseReady, setSupabaseReady] = useState<boolean>(() => isSupabaseConfigured());
  const [supabaseSchemaMissing, setSupabaseSchemaMissing] = useState<boolean>(false);
  const [apiProbeVersion, setApiProbeVersion] = useState<number>(0);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [googleUser, setGoogleUser] = useState<CloudUser | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [now, setNow] = useState<Date>(() => new Date());
  const isOnline = useOnlineStatus();
  const [liveSyncState, setLiveSyncState] = useState<LiveSyncConnectionState>(() =>
    typeof navigator !== 'undefined' && navigator.onLine ? 'reconnecting' : 'offline'
  );

  const cloudPushedUidRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([probeActiveApiBase(), ensureSupabaseInitialized()])
      .then(async ([, sbClient]) => {
        if (!active) return;
        const sbConfigured = Boolean(sbClient);
        setSupabaseReady(sbConfigured);
        const reachable = isApiReachable();
        if (sbConfigured) {
          const schemaStatus = await checkSupabaseSchemaStatus();
          if (!active) return;
          setSupabaseSchemaMissing(schemaStatus.missingSchema);
          if (schemaStatus.missingSchema && !reachable) {
            setLiveSyncState(navigator.onLine ? 'unreachable' : 'offline');
          }
        }
        setApiBaseReady(true);
        if (!sbConfigured && !reachable) {
          setLiveSyncState(navigator.onLine ? 'unreachable' : 'offline');
          return;
        }
        if (isEmbeddedApkHost() && reachable) {
          try {
            const res = await fetch(getApiUrl('/api/app/version'), { cache: 'no-store' });
            if (res.ok) {
              const data = (await res.json()) as { webVersion?: string };
              if (active && data.webVersion && data.webVersion !== CURRENT_APP_VERSION) {
                setUpdateNotice({
                  latestVersion: data.webVersion,
                  downloadUrl: `${REMOTE_LERNOS_URL}/#apk-paket`,
                });
              }
            }
          } catch {
            // silent version check fallback
          }
        }
      })
      .finally(() => {
        if (active) setApiBaseReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    saveOsSettings({ theme });
  }, [theme]);

  useEffect(() => {
    saveOsSettings({ deviceMode });
  }, [deviceMode]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const refreshBooks = useCallback(async () => {
    const list = await getAllBooks();
    setBooks(list);
    setActiveBookId((prev) => {
      if (prev && list.some((b) => b.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, []);

  const refreshNotebooks = useCallback(async () => {
    const [nbList, allPages] = await Promise.all([getAllNotebooks(), getAllNotebookPages()]);
    setNotebooks(nbList);
    setLatestPages(allPages);
    setActiveNotebookId((prev) => {
      if (prev && nbList.some((n) => n.id === prev)) return prev;
      return nbList[0]?.id ?? null;
    });
  }, []);

  const refreshTimetable = useCallback(async () => {
    const list = await getTimetable();
    setScheduleEntries(list);
    return list;
  }, []);

  const refreshMappen = useCallback(async () => {
    const list = await getAllMappen();
    setMappen(list);
  }, []);

  const refreshScannedDocs = useCallback(async () => {
    const list = await getAllScannedDocs();
    setScannedDocs(list);
    setActiveScanDocId((prev) => {
      if (prev && list.some((d) => d.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, []);

  const refreshHomeworks = useCallback(async () => {
    const list = await getAllHomeworks();
    setHomeworks(list);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const initAndLoad = async () => {
      await ensureCleanZeroStateMigration();
      if (cancelled) return;
      await Promise.all([
        refreshBooks(),
        refreshNotebooks(),
        refreshTimetable(),
        refreshMappen(),
        refreshScannedDocs(),
        refreshHomeworks(),
      ]);
    };
    void initAndLoad();
    return () => {
      cancelled = true;
    };
  }, [
    refreshBooks,
    refreshHomeworks,
    refreshMappen,
    refreshNotebooks,
    refreshScannedDocs,
    refreshTimetable,
  ]);

  const handleResetAllStorage = useCallback(async () => {
    await resetAllLernOsStorage();
    try {
      localStorage.setItem(TIMETABLE_UPDATED_AT_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    setActiveBookId(null);
    setActiveNotebookId(null);
    setActiveScanDocId(null);
    setLiveIncomingBanner(null);
    await Promise.all([
      refreshBooks(),
      refreshNotebooks(),
      refreshTimetable(),
      refreshMappen(),
      refreshScannedDocs(),
      refreshHomeworks(),
    ]);
    if (googleUser?.uid && googleUser.emailVerified) {
      void syncScheduleToCloud(googleUser.uid, []);
    }
  }, [
    googleUser?.emailVerified,
    googleUser?.uid,
    refreshBooks,
    refreshHomeworks,
    refreshMappen,
    refreshNotebooks,
    refreshScannedDocs,
    refreshTimetable,
  ]);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setGoogleUser(user);
        setGoogleAccessToken(token);
        setAuthReady(true);
      },
      (user) => {
        setGoogleUser(user);
        setGoogleAccessToken(null);
        setAuthReady(true);
      }
    );
    return () => unsubscribe();
  }, []);

  const handleGoogleLogin = useCallback(async () => {
    try {
      setAuthError(null);
      setIsSigningIn(true);
      const res = await googleSignIn();
      if (res) {
        setGoogleUser(res.user);
        setGoogleAccessToken(res.accessToken);
      }
    } catch (err) {
      setAuthError(formatGoogleAuthError(err));
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const handleEmailLogin = useCallback(async (email: string, password: string) => {
    try {
      setAuthError(null);
      setIsSigningIn(true);
      const user = await emailSignIn(email, password);
      setGoogleUser(user);
    } catch (err) {
      setAuthError(formatGoogleAuthError(err));
      throw err;
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const handleEmailRegister = useCallback(
    async (
      email: string,
      password: string
    ): Promise<{ needsEmailConfirmation: boolean }> => {
      try {
        setAuthError(null);
        setIsSigningIn(true);
        const res = await emailSignUp(email, password);
        if (res.user && !res.needsEmailConfirmation) {
          setGoogleUser(res.user);
        }
        return { needsEmailConfirmation: res.needsEmailConfirmation };
      } catch (err) {
        setAuthError(formatGoogleAuthError(err));
        throw err;
      } finally {
        setIsSigningIn(false);
      }
    },
    []
  );

  const handleGoogleLogout = useCallback(async () => {
    setAuthError(null);
    await logout();
    cloudPushedUidRef.current = null;
    setGoogleUser(null);
    setGoogleAccessToken(null);
  }, []);

  const handleGoogleTokenExpired = useCallback(() => {
    clearAccessToken();
    setGoogleAccessToken(null);
    setAuthError(
      'Deine Google-Sitzung ist abgelaufen. Bitte melde dich erneut mit Google an.'
    );
  }, []);

  const effectiveSyncChannel = googleUser?.email ? googleUser.email.toLowerCase() : syncChannel;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(`lernos_paired_device_${effectiveSyncChannel.toLowerCase()}`);
      setPairedDeviceLabel(saved);
    } catch {
      setPairedDeviceLabel(null);
    }
  }, [effectiveSyncChannel]);

  const applyPairUpdate = useCallback(
    (incoming: LivePairRequest) => {
      setPairRequests((prev) => {
        const rest = prev.filter((p) => p.requestId !== incoming.requestId);
        return [incoming, ...rest].slice(0, 10);
      });
      if (incoming.status === 'accepted') {
        const label =
          incoming.responderDevice && incoming.responderDevice !== incoming.fromDevice
            ? `${incoming.deviceLabel} ↔ ${incoming.responderDevice}`
            : incoming.deviceLabel;
        setPairedDeviceLabel(label);
        try {
          localStorage.setItem(
            `lernos_paired_device_${effectiveSyncChannel.toLowerCase()}`,
            label
          );
        } catch {
          // ignore
        }
      }
    },
    [effectiveSyncChannel]
  );

  const handleRespondPairRequest = useCallback(
    async (req: LivePairRequest, accepted: boolean) => {
      const responderDevice = dedicatedMobileMode
        ? 'scanner'
        : deviceMode === 'smartphone' || (deviceMode === 'auto' && viewportWidth < 768)
        ? 'smartphone'
        : 'tablet';
      let updated: LivePairRequest | null = null;
      if (isSupabaseConfigured()) {
        try {
          updated = await respondLivePairInSupabase(
            effectiveSyncChannel,
            req.requestId,
            accepted,
            responderDevice
          );
        } catch {
          // fallback below
        }
      }
      if (isApiReachable()) {
        try {
          const res = await fetch(getApiUrl('/api/live-sync/pair/respond'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              channel: effectiveSyncChannel,
              requestId: req.requestId,
              accepted,
              responderDevice,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { request?: LivePairRequest };
            if (data.request) {
              updated = data.request;
            }
          }
        } catch {
          // best effort
        }
      }
      if (updated) {
        applyPairUpdate(updated);
      }
    },
    [applyPairUpdate, dedicatedMobileMode, deviceMode, effectiveSyncChannel, viewportWidth]
  );

  const mergeIncomingDoc = useCallback(
    async (payload: Partial<ScannedDocRecord>, notify: boolean) => {
      if (!payload.id || !payload.title) return;
      const existingList = await getAllScannedDocs();
      const existing = existingList.find((d) => d.id === payload.id);
      const incomingUpdatedAt = payload.updatedAt ?? Date.now();
      const upgradingFromScanning =
        existing?.syncStatus === 'scanning' && payload.syncStatus !== 'scanning';

      if (existing && existing.updatedAt >= incomingUpdatedAt && !upgradingFromScanning) {
        return;
      }

      const nextRecord: ScannedDocRecord = {
        id: payload.id,
        title: payload.title,
        subject: payload.subject || 'Allgemein',
        content: payload.content ?? existing?.content ?? '',
        googleDocId: payload.googleDocId ?? existing?.googleDocId,
        googleDocUrl: payload.googleDocUrl ?? existing?.googleDocUrl,
        imageDataUrl: payload.imageDataUrl ?? existing?.imageDataUrl,
        sourceDevice: payload.sourceDevice || existing?.sourceDevice || 'smartphone',
        syncStatus:
          payload.syncStatus ||
          (payload.googleDocId || existing?.googleDocId ? 'docs_linked' : 'synced'),
        createdAt: existing?.createdAt ?? incomingUpdatedAt,
        updatedAt: incomingUpdatedAt,
      };

      await saveScannedDoc(nextRecord);
      await refreshScannedDocs();

      const shouldBanner =
        notify &&
        !dedicatedMobileMode &&
        (!existing || existing.syncStatus !== 'scanning' || nextRecord.syncStatus !== 'scanning');
      if (shouldBanner) {
        setActiveScanDocId(nextRecord.id);
        setLiveIncomingBanner(nextRecord);
      }
    },
    [dedicatedMobileMode, refreshScannedDocs]
  );

  const mergeIncomingTimetable = useCallback(
    async (payload: { entries?: ScheduleEntry[]; updatedAt?: number }) => {
      if (!Array.isArray(payload.entries)) return;
      const incomingUpdatedAt = Number(payload.updatedAt) || 0;
      let localUpdatedAt = 0;
      try {
        localUpdatedAt = Number(localStorage.getItem(TIMETABLE_UPDATED_AT_KEY) || '0');
      } catch {
        localUpdatedAt = 0;
      }
      if (incomingUpdatedAt <= localUpdatedAt) return;

      await replaceTimetableEntries(payload.entries);
      try {
        localStorage.setItem(TIMETABLE_UPDATED_AT_KEY, String(incomingUpdatedAt));
      } catch {
        // ignore
      }
      await refreshTimetable();
    },
    [refreshTimetable]
  );

  const flushPendingLocalDocs = useCallback(async (): Promise<{
    synced: number;
    remaining: number;
  }> => {
    const list = await getAllScannedDocs();
    const pending = list.filter((d) => d.syncStatus === 'pending' || d.syncStatus === 'local');
    if (pending.length === 0) return { synced: 0, remaining: 0 };
    if (!effectiveSyncChannel || !isOnline) {
      return { synced: 0, remaining: pending.length };
    }

    const sbEnabled = isSupabaseConfigured();
    const apiEnabled = isApiReachable();

    let synced = 0;
    for (const docItem of pending) {
      const updatedDoc: ScannedDocRecord = {
        ...docItem,
        syncStatus: docItem.googleDocId ? 'docs_linked' : 'synced',
        updatedAt: Date.now(),
      };
      let ok = false;

      if (sbEnabled) {
        try {
          if (await publishLiveDocToSupabase(effectiveSyncChannel, updatedDoc)) {
            ok = true;
          }
        } catch {
          // keep trying express or next retry
        }
      }

      if (apiEnabled) {
        try {
          const res = await fetch(getApiUrl('/api/live-docs/publish'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: updatedDoc.id,
              channel: effectiveSyncChannel,
              title: updatedDoc.title,
              subject: updatedDoc.subject,
              content: updatedDoc.content,
              googleDocId: updatedDoc.googleDocId,
              googleDocUrl: updatedDoc.googleDocUrl,
              imageDataUrl: updatedDoc.imageDataUrl,
              sourceDevice: updatedDoc.sourceDevice,
              syncStatus: updatedDoc.syncStatus,
              updatedAt: updatedDoc.updatedAt,
            }),
          });
          if (res.ok) ok = true;
        } catch {
          // keep pending if nothing succeeded
        }
      }

      if (ok) {
        await saveScannedDoc(updatedDoc);
        if (googleUser?.uid && googleUser.emailVerified) {
          void upsertScannedDocToCloud(googleUser.uid, updatedDoc);
        }
        synced += 1;
      }
    }
    await refreshScannedDocs();
    return { synced, remaining: pending.length - synced };
  }, [
    effectiveSyncChannel,
    googleUser?.emailVerified,
    googleUser?.uid,
    isOnline,
    refreshScannedDocs,
  ]);

  const pollLiveSync = useCallback(async () => {
    if (!apiBaseReady || !effectiveSyncChannel) return;
    if (!isOnline) {
      setLiveSyncState('offline');
      return;
    }

    const sbConfigured = isSupabaseConfigured();

    if (!sbConfigured && !isApiReachable()) {
      await probeActiveApiBase();
      if (!isApiReachable()) {
        setLiveSyncState('unreachable');
        return;
      }
      setApiProbeVersion((v) => v + 1);
    }

    let anySuccess = false;

    if (sbConfigured) {
      try {
        const [sbDocs, sbTt, sbPairs] = await Promise.all([
          fetchLiveDocsFromSupabase(effectiveSyncChannel),
          fetchLiveTimetableFromSupabase(effectiveSyncChannel),
          fetchLivePairsFromSupabase(effectiveSyncChannel),
        ]);
        if (sbDocs !== null || sbTt !== null || sbPairs !== null) {
          anySuccess = true;
          setSupabaseSchemaMissing(false);
          setLiveSyncState('connected');
        } else {
          const schemaStatus = await checkSupabaseSchemaStatus();
          setSupabaseSchemaMissing(schemaStatus.missingSchema);
        }
        if (Array.isArray(sbDocs)) {
          for (const d of sbDocs) {
            await mergeIncomingDoc(d, false);
          }
        }
        if (sbTt && Array.isArray(sbTt.entries)) {
          await mergeIncomingTimetable(sbTt);
        }
        if (Array.isArray(sbPairs) && sbPairs.length > 0) {
          setPairRequests(sbPairs);
          const latestAccepted = sbPairs.find((r) => r.status === 'accepted');
          if (latestAccepted) {
            applyPairUpdate(latestAccepted);
          }
        }
      } catch {
        // continue to express fallback
      }
    }

    if (isApiReachable()) {
      try {
        const [docsRes, ttRes, pairRes] = await Promise.all([
          fetch(
            getApiUrl(
              `/api/live-docs/list?channel=${encodeURIComponent(effectiveSyncChannel)}`
            )
          ),
          fetch(
            getApiUrl(
              `/api/live-timetable/list?channel=${encodeURIComponent(effectiveSyncChannel)}`
            )
          ),
          fetch(
            getApiUrl(
              `/api/live-sync/pair/status?channel=${encodeURIComponent(effectiveSyncChannel)}`
            )
          ),
        ]);

        if (docsRes.ok || ttRes.ok || pairRes.ok) {
          anySuccess = true;
          setLiveSyncState('connected');
        }

        if (docsRes.ok) {
          const docsJson = (await docsRes.json()) as { docs?: Partial<ScannedDocRecord>[] };
          if (Array.isArray(docsJson.docs)) {
            for (const d of docsJson.docs) {
              await mergeIncomingDoc(d, false);
            }
          }
        }

        if (ttRes.ok) {
          const ttJson = (await ttRes.json()) as {
            entries?: ScheduleEntry[] | null;
            updatedAt?: number;
          };
          if (Array.isArray(ttJson.entries)) {
            await mergeIncomingTimetable({
              entries: ttJson.entries,
              updatedAt: ttJson.updatedAt,
            });
          }
        }

        if (pairRes.ok) {
          const pairJson = (await pairRes.json()) as { requests?: LivePairRequest[] };
          if (Array.isArray(pairJson.requests)) {
            setPairRequests(pairJson.requests);
            const latestAccepted = pairJson.requests.find((r) => r.status === 'accepted');
            if (latestAccepted) {
              applyPairUpdate(latestAccepted);
            }
          }
        }
      } catch {
        // ignore if supabase already succeeded
      }
    }

    if (!anySuccess && !isApiReachable()) {
      setLiveSyncState('unreachable');
    }
  }, [
    apiBaseReady,
    applyPairUpdate,
    effectiveSyncChannel,
    isOnline,
    mergeIncomingDoc,
    mergeIncomingTimetable,
  ]);

  const recheckServerConnection = useCallback(
    async (customUrl?: string): Promise<boolean> => {
      if (customUrl !== undefined) {
        setCustomApiBase(customUrl.trim() ? customUrl.trim() : null);
      }
      const [, sbClient] = await Promise.all([
        probeActiveApiBase(),
        ensureSupabaseInitialized(),
      ]);
      const sbConfigured = Boolean(sbClient);
      setSupabaseReady(sbConfigured);
      const reachable = isApiReachable();
      let schemaReady = false;
      if (sbConfigured) {
        const schemaStatus = await checkSupabaseSchemaStatus();
        setSupabaseSchemaMissing(schemaStatus.missingSchema);
        schemaReady = schemaStatus.ready;
      } else {
        setSupabaseSchemaMissing(false);
      }
      setApiProbeVersion((v) => v + 1);

      if (!navigator.onLine) {
        setLiveSyncState('offline');
        return false;
      }
      if (!schemaReady && !reachable) {
        setLiveSyncState('unreachable');
        return false;
      }

      setLiveSyncState('reconnecting');
      await pollLiveSync();
      return true;
    },
    [pollLiveSync]
  );

  // Persistent Supabase Realtime + Express SSE fallback + wake/visibility polling
  useEffect(() => {
    if (!apiBaseReady || !effectiveSyncChannel) return;
    if (!isOnline) {
      setLiveSyncState('offline');
      return;
    }

    const sbConfigured = supabaseReady || isSupabaseConfigured();
    const apiAvailable = isApiReachable();

    if (!sbConfigured && !apiAvailable) {
      setLiveSyncState('unreachable');
      const handleOnlineRetry = () => {
        void recheckServerConnection();
      };
      window.addEventListener('online', handleOnlineRetry);
      return () => {
        window.removeEventListener('online', handleOnlineRetry);
      };
    }

    setLiveSyncState('reconnecting');

    let unsubSupabase: (() => void) | null = null;
    if (sbConfigured) {
      unsubSupabase = subscribeSupabaseLiveChannel(effectiveSyncChannel, {
        onConnected: () => {
          setLiveSyncState('connected');
          void flushPendingLocalDocs();
          void pollLiveSync();
        },
        onDoc: (doc) => {
          void mergeIncomingDoc(doc, true);
        },
        onDocDeleted: (id) => {
          void deleteScannedDoc(id).then(() => refreshScannedDocs());
        },
        onTimetable: (payload) => {
          void mergeIncomingTimetable(payload);
        },
        onPair: (req) => {
          applyPairUpdate(req);
        },
      });
      void pollLiveSync();
    }

    let es: EventSource | null = null;
    if (apiAvailable) {
      const url = getApiUrl(
        `/api/live-docs/stream?channel=${encodeURIComponent(effectiveSyncChannel)}`
      );
      es = new EventSource(url);

      es.onopen = () => {
        setLiveSyncState('connected');
        void flushPendingLocalDocs();
        void pollLiveSync();
      };

      es.onerror = () => {
        if (!navigator.onLine) {
          setLiveSyncState('offline');
        } else if (!sbConfigured && isEmbeddedApkHost() && !isApiReachable()) {
          setLiveSyncState('unreachable');
        } else if (!sbConfigured) {
          setLiveSyncState('reconnecting');
        }
      };

      es.addEventListener('init', (evt) => {
        setLiveSyncState('connected');
        try {
          const docs = JSON.parse((evt as MessageEvent<string>).data) as Partial<ScannedDocRecord>[];
          if (Array.isArray(docs)) {
            docs.forEach((d) => {
              void mergeIncomingDoc(d, false);
            });
          }
        } catch {
          // ignore malformed payload
        }
      });

      es.addEventListener('doc-synced', (evt) => {
        try {
          const doc = JSON.parse((evt as MessageEvent<string>).data) as Partial<ScannedDocRecord>;
          void mergeIncomingDoc(doc, true);
        } catch {
          // ignore malformed payload
        }
      });

      es.addEventListener('doc-deleted', (evt) => {
        try {
          const payload = JSON.parse((evt as MessageEvent<string>).data) as { id?: string };
          if (payload.id) {
            void deleteScannedDoc(payload.id).then(() => refreshScannedDocs());
          }
        } catch {
          // ignore malformed payload
        }
      });

      es.addEventListener('timetable-init', (evt) => {
        try {
          const payload = JSON.parse((evt as MessageEvent<string>).data) as {
            entries?: ScheduleEntry[];
            updatedAt?: number;
          };
          void mergeIncomingTimetable(payload);
        } catch {
          // ignore malformed payload
        }
      });

      es.addEventListener('timetable-synced', (evt) => {
        try {
          const payload = JSON.parse((evt as MessageEvent<string>).data) as {
            entries?: ScheduleEntry[];
            updatedAt?: number;
          };
          void mergeIncomingTimetable(payload);
        } catch {
          // ignore malformed payload
        }
      });

      es.addEventListener('pair-init', (evt) => {
        try {
          const requests = JSON.parse((evt as MessageEvent<string>).data) as LivePairRequest[];
          if (Array.isArray(requests)) {
            setPairRequests(requests);
            const accepted = requests.find((r) => r.status === 'accepted');
            if (accepted) applyPairUpdate(accepted);
          }
        } catch {
          // ignore malformed payload
        }
      });

      es.addEventListener('pair-request', (evt) => {
        try {
          const req = JSON.parse((evt as MessageEvent<string>).data) as LivePairRequest;
          if (req?.requestId) applyPairUpdate(req);
        } catch {
          // ignore malformed payload
        }
      });

      es.addEventListener('pair-response', (evt) => {
        try {
          const req = JSON.parse((evt as MessageEvent<string>).data) as LivePairRequest;
          if (req?.requestId) applyPairUpdate(req);
        } catch {
          // ignore malformed payload
        }
      });
    }

    const onWakeOrFocus = () => {
      void flushPendingLocalDocs();
      void pollLiveSync();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        onWakeOrFocus();
      }
    };

    window.addEventListener('focus', onWakeOrFocus);
    window.addEventListener('online', onWakeOrFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    const pollInterval = window.setInterval(() => {
      if (!es || es.readyState !== EventSource.OPEN || !dedicatedMobileMode) {
        void pollLiveSync();
      }
    }, 6000);

    return () => {
      window.clearInterval(pollInterval);
      window.removeEventListener('focus', onWakeOrFocus);
      window.removeEventListener('online', onWakeOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (unsubSupabase) unsubSupabase();
      if (es) es.close();
    };
  }, [
    apiBaseReady,
    apiProbeVersion,
    applyPairUpdate,
    dedicatedMobileMode,
    effectiveSyncChannel,
    flushPendingLocalDocs,
    isOnline,
    mergeIncomingDoc,
    mergeIncomingTimetable,
    pollLiveSync,
    recheckServerConnection,
    refreshScannedDocs,
    supabaseReady,
  ]);

  // Authenticated Supabase Real-Time Sync (strictly gated on authReady + verified user)
  useEffect(() => {
    if (!authReady || !googleUser?.uid || !googleUser.emailVerified) return;
    const uid = googleUser.uid;
    let active = true;

    void upsertUserProfile(googleUser);

    const unsubDocs = subscribeCloudScannedDocs(uid, (cloudDocs) => {
      if (!active) return;
      void (async () => {
        const localDocs = await getAllScannedDocs();
        if (cloudDocs.length === 0 && localDocs.length > 0 && cloudPushedUidRef.current !== uid) {
          for (const d of localDocs) {
            await upsertScannedDocToCloud(uid, d);
          }
          return;
        }
        for (const cd of cloudDocs) {
          await mergeIncomingDoc(cd, false);
        }
      })();
    });

    const unsubSchedule = subscribeCloudSchedule(uid, (cloudEntries) => {
      if (!active) return;
      void (async () => {
        const localEntries = await getTimetable();
        if (
          cloudEntries.length === 0 &&
          localEntries.length > 0 &&
          cloudPushedUidRef.current !== uid
        ) {
          await syncScheduleToCloud(uid, localEntries);
          return;
        }
        if (cloudEntries.length > 0) {
          await replaceTimetableEntries(cloudEntries);
          await refreshTimetable();
        }
      })();
    });

    const unsubMappen = subscribeCloudMappen(uid, (cloudMappen) => {
      if (!active) return;
      void (async () => {
        const localMappen = await getAllMappen();
        if (
          cloudMappen.length === 0 &&
          localMappen.length > 0 &&
          cloudPushedUidRef.current !== uid
        ) {
          for (const m of localMappen) {
            await upsertMappeToCloud(uid, m);
          }
          cloudPushedUidRef.current = uid;
          return;
        }
        cloudPushedUidRef.current = uid;
        if (cloudMappen.length > 0) {
          const localById = new Map(localMappen.map((m) => [m.id, m]));
          let changed = false;
          for (const cm of cloudMappen) {
            const localMatch = localById.get(cm.id);
            const localNotesById = new Map(
              (localMatch?.notes ?? []).map((ln) => [ln.id, ln])
            );
            const mergedNotes = cm.notes.map((cn) => {
              const ln = localNotesById.get(cn.id);
              return {
                ...cn,
                imageDataUrl: cn.imageDataUrl ?? ln?.imageDataUrl,
                attachmentDataUrl: cn.attachmentDataUrl ?? ln?.attachmentDataUrl,
                attachmentType: cn.attachmentType ?? ln?.attachmentType,
                notebookName: cn.notebookName ?? ln?.notebookName,
                pageNumber: cn.pageNumber ?? ln?.pageNumber,
                attachmentName: cn.attachmentName ?? ln?.attachmentName,
              };
            });
            const mergedMappe: OrdnerMappe = {
              ...cm,
              notes: mergedNotes,
            };
            const isSame =
              localMatch &&
              localMatch.updatedAt >= mergedMappe.updatedAt &&
              localMatch.notes.length === mergedMappe.notes.length;
            if (!isSame) {
              await saveMappe(mergedMappe);
              changed = true;
            }
          }
          if (changed) {
            await refreshMappen();
          }
        }
      })();
    });

    const unsubHomeworks = subscribeCloudHomeworks(uid, (cloudHomeworks) => {
      if (!active) return;
      void (async () => {
        const localHws = await getAllHomeworks();
        if (
          cloudHomeworks.length === 0 &&
          localHws.length > 0 &&
          cloudPushedUidRef.current !== uid
        ) {
          for (const hw of localHws) {
            await upsertHomeworkToCloud(uid, hw);
          }
          return;
        }
        if (cloudHomeworks.length > 0) {
          const localById = new Map(localHws.map((h) => [h.id, h]));
          let changed = false;
          for (const ch of cloudHomeworks) {
            const lm = localById.get(ch.id);
            if (!lm || lm.updatedAt < ch.updatedAt) {
              await saveHomework(ch);
              changed = true;
            }
          }
          if (changed) {
            await refreshHomeworks();
          }
        }
      })();
    });

    return () => {
      active = false;
      unsubDocs();
      unsubSchedule();
      unsubMappen();
      unsubHomeworks();
    };
  }, [
    authReady,
    googleUser,
    mergeIncomingDoc,
    refreshHomeworks,
    refreshMappen,
    refreshTimetable,
  ]);

  const handleTimetableEntriesChanged = useCallback(async () => {
    const latest = await refreshTimetable();
    const updatedAt = Date.now();
    try {
      localStorage.setItem(TIMETABLE_UPDATED_AT_KEY, String(updatedAt));
    } catch {
      // ignore
    }

    if (effectiveSyncChannel && isOnline) {
      if (isSupabaseConfigured()) {
        try {
          await publishLiveTimetableToSupabase(
            effectiveSyncChannel,
            latest,
            dedicatedMobileMode ? 'smartphone' : 'tablet',
            updatedAt
          );
        } catch {
          // fallback below
        }
      }
      if (isApiReachable()) {
        try {
          await fetch(getApiUrl('/api/live-timetable/publish'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              channel: effectiveSyncChannel,
              entries: latest,
              sourceDevice: dedicatedMobileMode ? 'smartphone' : 'tablet',
              updatedAt,
            }),
          });
        } catch {
          // best effort live timetable broadcast
        }
      }
    }

    if (googleUser?.uid && googleUser.emailVerified) {
      try {
        await syncScheduleToCloud(googleUser.uid, latest);
      } catch (err) {
        console.error('Cloud schedule sync error:', err);
      }
    }
  }, [
    dedicatedMobileMode,
    effectiveSyncChannel,
    googleUser?.emailVerified,
    googleUser?.uid,
    isOnline,
    refreshTimetable,
  ]);

  const handleCloudSyncMappe = useCallback(
    async (mappe: OrdnerMappe) => {
      if (!googleUser?.uid || !googleUser.emailVerified) return;
      try {
        await upsertMappeToCloud(googleUser.uid, mappe);
      } catch (err) {
        console.error('Cloud mappe sync error:', err);
      }
    },
    [googleUser?.emailVerified, googleUser?.uid]
  );

  const handleCloudDeleteMappe = useCallback(
    async (id: string) => {
      if (!googleUser?.uid || !googleUser.emailVerified) return;
      try {
        await deleteMappeInCloud(googleUser.uid, id);
      } catch (err) {
        console.error('Cloud mappe delete error:', err);
      }
    },
    [googleUser?.emailVerified, googleUser?.uid]
  );

  const handleCloudSyncHomework = useCallback(
    async (hw: HomeworkItem) => {
      if (!googleUser?.uid || !googleUser.emailVerified) return;
      try {
        await upsertHomeworkToCloud(googleUser.uid, hw);
      } catch (err) {
        console.error('Cloud homework sync error:', err);
      }
    },
    [googleUser?.emailVerified, googleUser?.uid]
  );

  const handleCloudDeleteHomework = useCallback(
    async (id: string) => {
      if (!googleUser?.uid || !googleUser.emailVerified) return;
      try {
        await deleteHomeworkInCloud(googleUser.uid, id);
      } catch (err) {
        console.error('Cloud homework delete error:', err);
      }
    },
    [googleUser?.emailVerified, googleUser?.uid]
  );

  const handleExportBackup = useCallback(async () => {
    const payload = await exportLernPaketBackup();
    const dateStamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lernos-lernpaket-${dateStamp}.lernos-backup.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, []);

  const handleImportBackup = useCallback(
    async (file: File): Promise<BackupImportSummary> => {
      const raw = await file.text();
      const summary = await importLernPaketBackup(raw);
      const nextSettings = loadOsSettings();
      setTheme(nextSettings.theme);
      setDeviceMode(nextSettings.deviceMode);
      setSyncChannel(getSyncChannelCode());

      await Promise.all([
        refreshNotebooks(),
        refreshTimetable(),
        refreshMappen(),
        refreshScannedDocs(),
        refreshHomeworks(),
      ]);

      if (googleUser?.uid && googleUser.emailVerified) {
        const [latestTt, latestMappen, latestDocs, latestHws] = await Promise.all([
          getTimetable(),
          getAllMappen(),
          getAllScannedDocs(),
          getAllHomeworks(),
        ]);
        if (latestTt.length > 0) {
          void syncScheduleToCloud(googleUser.uid, latestTt);
        }
        for (const m of latestMappen) {
          void upsertMappeToCloud(googleUser.uid, m);
        }
        for (const d of latestDocs) {
          void upsertScannedDocToCloud(googleUser.uid, d);
        }
        for (const hw of latestHws) {
          void upsertHomeworkToCloud(googleUser.uid, hw);
        }
      }

      return summary;
    },
    [
      googleUser?.emailVerified,
      googleUser?.uid,
      refreshHomeworks,
      refreshMappen,
      refreshNotebooks,
      refreshScannedDocs,
      refreshTimetable,
    ]
  );

  const handleSelectBook = (id: string) => {
    setActiveBookId(id);
    saveOsSettings({ activeBookId: id });
  };

  const handleSelectNotebook = (id: string) => {
    setActiveNotebookId(id);
    saveOsSettings({ activeNotebookId: id });
  };

  const isActuallySmallScreen = viewportWidth < 768;
  const isPhoneLayout =
    deviceMode === 'smartphone' || (deviceMode === 'auto' && isActuallySmallScreen);
  const isPhonePreviewFrame = deviceMode === 'smartphone' && !isActuallySmallScreen;

  useEffect(() => {
    if (isPhoneLayout && splitMode) {
      setSplitMode(false);
    }
  }, [isPhoneLayout, splitMode]);

  const openApp = (app: AppId) => {
    setSplitMode(false);
    setActiveApp(app);
  };

  const openSplitStudy = () => {
    if (isPhoneLayout) {
      setActiveApp('fachbuch');
      return;
    }
    setActiveApp('fachbuch');
    setSplitMode(true);
  };

  const formattedClock = useMemo(
    () =>
      new Intl.DateTimeFormat('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(now),
    [now]
  );

  const formattedDate = useMemo(
    () =>
      new Intl.DateTimeFormat('de-DE', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
      }).format(now),
    [now]
  );

  const liveSchedule = useMemo(
    () => getLiveScheduleStatus(scheduleEntries, now),
    [scheduleEntries, now]
  );

  const wallpaperUrl = theme === 'dark' ? DARK_WALLPAPER : LIGHT_WALLPAPER;

  const currentDeviceRole: 'smartphone' | 'tablet' | 'scanner' = dedicatedMobileMode
    ? 'scanner'
    : isPhoneLayout
    ? 'smartphone'
    : 'tablet';

  const pendingIncomingPair = useMemo(
    () =>
      pairRequests.find(
        (r) =>
          r.status === 'pending' &&
          r.fromDevice !== currentDeviceRole &&
          (r.targetDevice === currentDeviceRole || currentDeviceRole === 'tablet')
      ) ?? null,
    [pairRequests, currentDeviceRole]
  );

  if (dedicatedMobileMode) {
    return (
      <div className="h-screen w-screen bg-slate-50 dark:bg-slate-950 flex flex-col overflow-hidden">
        {!isOnline && (
          <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2 shrink-0">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>Offline — Scans werden nach Wiederverbindung synchronisiert.</span>
          </div>
        )}
        {updateNotice && (
          <div className="px-4 py-2 bg-sky-600 text-white text-xs flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">
              Neue LernOS Version {updateNotice.latestVersion} verfügbar.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={updateNotice.downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="px-2.5 py-1 rounded-lg bg-white text-sky-700 font-semibold"
              >
                Update laden
              </a>
              <button
                type="button"
                onClick={() => setUpdateNotice(null)}
                aria-label="Hinweis schließen"
                className="p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {pendingIncomingPair && (
          <div className="px-4 py-2.5 bg-teal-50 dark:bg-teal-950/60 border-b border-teal-200 dark:border-teal-800 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span className="text-slate-800 dark:text-slate-100">
              Kopplungsanfrage von <strong>{pendingIncomingPair.deviceLabel}</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleRespondPairRequest(pendingIncomingPair, true)}
                className="px-3 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold cursor-pointer"
              >
                Bestätigen
              </button>
              <button
                type="button"
                onClick={() => void handleRespondPairRequest(pendingIncomingPair, false)}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Ablehnen
              </button>
            </div>
          </div>
        )}
        <div className="flex-1 min-h-0">
          <ArbeitsblattScannerApp
            scannedDocs={scannedDocs}
            activeDocId={activeScanDocId}
            syncChannel={syncChannel}
            liveSyncState={liveSyncState}
            supabaseConfigured={supabaseReady}
            supabaseSchemaMissing={supabaseSchemaMissing}
            googleUser={googleUser}
            googleAccessToken={googleAccessToken}
            isSigningIn={isSigningIn}
            authError={authError}
            isPhoneLayout={true}
            dedicatedMobileMode={true}
            mappen={mappen}
            pairRequests={pairRequests}
            pairedDeviceLabel={pairedDeviceLabel}
            onSelectDoc={setActiveScanDocId}
            onSyncChannelChange={setSyncChannel}
            onGoogleLogin={handleGoogleLogin}
            onEmailLogin={handleEmailLogin}
            onEmailRegister={handleEmailRegister}
            onGoogleLogout={handleGoogleLogout}
            onGoogleTokenExpired={handleGoogleTokenExpired}
            onClearAuthError={() => setAuthError(null)}
            onDocsChanged={refreshScannedDocs}
            onMappenChanged={refreshMappen}
            onCloudSyncMappe={handleCloudSyncMappe}
            onOpenOrdner={() => {
              setDedicatedMobileMode(false);
              setActiveApp('ordner');
            }}
            onRespondPairRequest={handleRespondPairRequest}
            onForceSyncPoll={pollLiveSync}
            onRecheckServer={recheckServerConnection}
            onFlushPendingDocs={flushPendingLocalDocs}
            onToggleDedicatedMobileMode={() => {
              setDedicatedMobileMode(false);
              setActiveApp('scanner');
            }}
          />
        </div>
      </div>
    );
  }

  const renderOsViewport = () => (
    <div
      className="relative flex flex-col w-full h-full overflow-hidden bg-slate-100 dark:bg-slate-950 select-none"
      style={{
        backgroundImage: `url(${wallpaperUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <div className="absolute inset-0 bg-white/35 dark:bg-slate-950/45 pointer-events-none" />

      {!isOnline && (
        <div className="relative z-40 px-4 py-1.5 bg-amber-50 dark:bg-amber-950/80 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-center gap-2 shrink-0">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Offline-Modus — lokale Inhalte bleiben gespeichert.</span>
        </div>
      )}

      {updateNotice && (
        <div className="relative z-40 px-4 py-1.5 bg-sky-600 text-white text-xs flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">
            LernOS Update v{updateNotice.latestVersion} bereit (aktuell v{CURRENT_APP_VERSION}).
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={updateNotice.downloadUrl}
              target="_blank"
              rel="noreferrer"
              className="px-2.5 py-1 rounded-md bg-white text-sky-700 font-semibold"
            >
              APK laden
            </a>
            <button
              type="button"
              onClick={() => setUpdateNotice(null)}
              aria-label="Update-Hinweis schließen"
              className="p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <header className="relative z-30 h-11 px-3 sm:px-5 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200/70 dark:border-slate-800/80 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {onExitToPortal && (
            <button
              type="button"
              onClick={onExitToPortal}
              title="Zurück zu Netffly / Download-Bereich"
              className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setActiveApp(null);
              setSplitMode(false);
            }}
            className="text-sm font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            LernOS
          </button>
          <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline whitespace-nowrap">
            {formattedDate}
          </span>
        </div>

        <button
          type="button"
          onClick={() => openApp('stundenplan')}
          className="min-w-0 text-xs text-slate-700 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 truncate transition-colors cursor-pointer"
        >
          {liveSchedule.currentLesson
            ? `${liveSchedule.currentLesson.subject} · ${liveSchedule.currentLesson.room || 'Läuft'}`
            : liveSchedule.nextLesson
            ? `Nächste: ${liveSchedule.nextLesson.subject} (${liveSchedule.nextLesson.startTime})`
            : formattedDate}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {!isActuallySmallScreen && (
            <div className="flex items-center bg-slate-200/70 dark:bg-slate-800 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setDeviceMode('auto')}
                title="Automatisch anpassen"
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  deviceMode === 'auto'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Auto</span>
              </button>
              <button
                type="button"
                onClick={() => setDeviceMode('tablet')}
                title="Tablet-Ansicht"
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  deviceMode === 'tablet'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Tablet className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Tablet</span>
              </button>
              <button
                type="button"
                onClick={() => setDeviceMode('smartphone')}
                title="Smartphone-Ansicht"
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  deviceMode === 'smartphone'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Phone</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Helles Design' : 'Dunkles Design'}
            className="w-8 h-8 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <span className="text-xs font-mono-tabular font-medium text-slate-800 dark:text-slate-200 pl-1">
            {formattedClock}
          </span>
        </div>
      </header>

      <main className="relative z-10 flex-1 min-h-0 overflow-hidden">
        {pendingIncomingPair && (
          <div className="absolute top-3 left-3 right-3 sm:left-auto sm:right-3 z-40 sm:max-w-sm rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-teal-300 dark:border-teal-700 shadow-lg px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                Kopplung: {pendingIncomingPair.deviceLabel}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Kanal {pendingIncomingPair.channel.toUpperCase()} bestätigen?
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleRespondPairRequest(pendingIncomingPair, true)}
                className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer"
              >
                Bestätigen
              </button>
              <button
                type="button"
                onClick={() => void handleRespondPairRequest(pendingIncomingPair, false)}
                className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs cursor-pointer"
              >
                Ablehnen
              </button>
            </div>
          </div>
        )}

        {liveIncomingBanner && activeApp !== 'scanner' && (
          <div className="absolute top-3 right-3 z-40 max-w-sm rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-teal-300 dark:border-teal-700 shadow-lg px-3.5 py-2.5 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
              <ScanLine className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                Live empfangen: {liveIncomingBanner.title}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {liveIncomingBanner.syncStatus === 'scanning'
                  ? 'Foto direkt da — Text wird erkannt…'
                  : liveIncomingBanner.googleDocUrl
                  ? 'Bereit als Google Docs'
                  : '1:1 auf Tablet gespiegelt'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveScanDocId(liveIncomingBanner.id);
                setLiveIncomingBanner(null);
                openApp('scanner');
              }}
              className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium shrink-0 cursor-pointer"
            >
              Öffnen
            </button>
            <button
              type="button"
              onClick={() => setLiveIncomingBanner(null)}
              aria-label="Hinweis schließen"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {activeApp === null && (
          <div className="h-full overflow-y-auto os-scroll">
            <HomeWidgets
              books={books}
              activeBookId={activeBookId}
              notebooks={notebooks}
              activeNotebookId={activeNotebookId}
              latestPages={latestPages}
              scheduleEntries={scheduleEntries}
              mappen={mappen}
              scannedDocs={scannedDocs}
              homeworks={homeworks}
              now={now}
              isPhoneLayout={isPhoneLayout}
              liveSyncState={liveSyncState}
              supabaseSchemaMissing={supabaseSchemaMissing}
              syncChannel={effectiveSyncChannel}
              pairedDeviceLabel={pairedDeviceLabel}
              onOpenApp={openApp}
              onOpenSplitStudy={openSplitStudy}
              onHomeworksChanged={refreshHomeworks}
              onCloudSyncHomework={handleCloudSyncHomework}
              onResetAllStorage={handleResetAllStorage}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
            />
          </div>
        )}

        {activeApp !== null && isPhoneLayout && (
          <div className="h-full pb-16">
            {activeApp === 'fachbuch' && (
              <FachbuchApp
                books={books}
                activeBookId={activeBookId}
                isPhoneLayout={true}
                onSelectBook={handleSelectBook}
                onBooksChanged={refreshBooks}
              />
            )}
            {activeApp === 'collegeblock' && (
              <CollegeblockApp
                notebooks={notebooks}
                activeNotebookId={activeNotebookId}
                mappen={mappen}
                isPhoneLayout={true}
                onSelectNotebook={handleSelectNotebook}
                onNotebooksChanged={refreshNotebooks}
                onMappenChanged={refreshMappen}
                onCloudSyncMappe={handleCloudSyncMappe}
                onOpenOrdner={() => openApp('ordner')}
              />
            )}
            {activeApp === 'scanner' && (
              <ArbeitsblattScannerApp
                scannedDocs={scannedDocs}
                activeDocId={activeScanDocId}
                syncChannel={syncChannel}
                liveSyncState={liveSyncState}
                supabaseConfigured={supabaseReady}
                supabaseSchemaMissing={supabaseSchemaMissing}
                googleUser={googleUser}
                googleAccessToken={googleAccessToken}
                isSigningIn={isSigningIn}
                authError={authError}
                isPhoneLayout={true}
                dedicatedMobileMode={false}
                mappen={mappen}
                pairRequests={pairRequests}
                pairedDeviceLabel={pairedDeviceLabel}
                onSelectDoc={setActiveScanDocId}
                onSyncChannelChange={setSyncChannel}
                onGoogleLogin={handleGoogleLogin}
                onEmailLogin={handleEmailLogin}
                onEmailRegister={handleEmailRegister}
                onGoogleLogout={handleGoogleLogout}
                onGoogleTokenExpired={handleGoogleTokenExpired}
                onClearAuthError={() => setAuthError(null)}
                onDocsChanged={refreshScannedDocs}
                onMappenChanged={refreshMappen}
                onCloudSyncMappe={handleCloudSyncMappe}
                onOpenOrdner={() => openApp('ordner')}
                onRespondPairRequest={handleRespondPairRequest}
                onForceSyncPoll={pollLiveSync}
                onRecheckServer={recheckServerConnection}
                onFlushPendingDocs={flushPendingLocalDocs}
                onToggleDedicatedMobileMode={() => setDedicatedMobileMode(true)}
              />
            )}
            {activeApp === 'ordner' && (
              <MeinOrdnerApp
                mappen={mappen}
                scheduleEntries={scheduleEntries}
                scannedDocs={scannedDocs}
                notebooks={notebooks}
                isPhoneLayout={true}
                onMappenChanged={refreshMappen}
                onCloudSyncMappe={handleCloudSyncMappe}
                onCloudDeleteMappe={handleCloudDeleteMappe}
                onOpenCollegeblock={() => openApp('collegeblock')}
              />
            )}
            {activeApp === 'stundenplan' && (
              <StundenplanApp
                entries={scheduleEntries}
                now={now}
                isPhoneLayout={true}
                onEntriesChanged={handleTimetableEntriesChanged}
                onOpenOrdner={() => openApp('ordner')}
              />
            )}
            {activeApp === 'hausaufgaben' && (
              <HausaufgabenApp
                homeworks={homeworks}
                scheduleEntries={scheduleEntries}
                mappen={mappen}
                isPhoneLayout={true}
                onHomeworksChanged={refreshHomeworks}
                onCloudSyncHomework={handleCloudSyncHomework}
                onCloudDeleteHomework={handleCloudDeleteHomework}
                onAskAiForHomework={(hw) => {
                  setAiPrefillQuestion(
                    `Hilf mir bitte bei dieser Hausaufgabe (${hw.ce ? `${hw.ce} · ` : ''}${hw.subject}): "${hw.title}"${hw.notes ? `. Hinweise: ${hw.notes}` : ''}`
                  );
                  openApp('ki');
                }}
              />
            )}
            {activeApp === 'ki' && (
              <KiTutorApp
                scheduleEntries={scheduleEntries}
                homeworks={homeworks}
                mappen={mappen}
                books={books}
                activeBookId={activeBookId}
                initialQuestion={aiPrefillQuestion}
                onInitialQuestionConsumed={() => setAiPrefillQuestion(null)}
                now={now}
              />
            )}
          </div>
        )}

        {activeApp === 'fachbuch' && !splitMode && !isPhoneLayout && (
          <div className="h-full w-full">
            <FachbuchApp
              books={books}
              activeBookId={activeBookId}
              isPhoneLayout={false}
              onSelectBook={handleSelectBook}
              onBooksChanged={refreshBooks}
              onClose={() => setActiveApp(null)}
            />
          </div>
        )}

        {activeApp !== null &&
          !(activeApp === 'fachbuch' && !splitMode) &&
          !isPhoneLayout && (
            <div className={splitMode ? 'h-full grid grid-cols-2' : 'h-full p-3 sm:p-4 pb-20'}>
              {splitMode ? (
                <>
                  <div className="h-full w-full overflow-hidden">
                    <FachbuchApp
                      books={books}
                      activeBookId={activeBookId}
                      isPhoneLayout={false}
                      onSelectBook={handleSelectBook}
                      onBooksChanged={refreshBooks}
                      onClose={() => {
                        setSplitMode(false);
                        setActiveApp('collegeblock');
                      }}
                    />
                  </div>

                  <div className="h-full p-3 pb-20">
                    <OsWindow
                      appId="collegeblock"
                      title="Collegeblock"
                      icon={<PenTool className="w-4 h-4" />}
                      isSplitActive={true}
                      canSplit={true}
                      onToggleSplit={() => setSplitMode(false)}
                      onMinimize={() => {
                        setSplitMode(false);
                        setActiveApp(null);
                      }}
                      onClose={() => {
                        setSplitMode(false);
                        setActiveApp('fachbuch');
                      }}
                    >
                      <CollegeblockApp
                        notebooks={notebooks}
                        activeNotebookId={activeNotebookId}
                        mappen={mappen}
                        isPhoneLayout={false}
                        onSelectNotebook={handleSelectNotebook}
                        onNotebooksChanged={refreshNotebooks}
                        onMappenChanged={refreshMappen}
                        onCloudSyncMappe={handleCloudSyncMappe}
                        onOpenOrdner={() => openApp('ordner')}
                      />
                    </OsWindow>
                  </div>
                </>
              ) : (
                <div className="h-full max-w-[1360px] mx-auto">
                  {activeApp === 'collegeblock' && (
                    <OsWindow
                      appId="collegeblock"
                      title="Collegeblock"
                      icon={<PenTool className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={true}
                      onToggleSplit={() => setSplitMode(true)}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <CollegeblockApp
                        notebooks={notebooks}
                        activeNotebookId={activeNotebookId}
                        mappen={mappen}
                        isPhoneLayout={false}
                        onSelectNotebook={handleSelectNotebook}
                        onNotebooksChanged={refreshNotebooks}
                        onMappenChanged={refreshMappen}
                        onCloudSyncMappe={handleCloudSyncMappe}
                        onOpenOrdner={() => openApp('ordner')}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'ordner' && (
                    <OsWindow
                      appId="ordner"
                      title="Mein Ordner"
                      icon={<Folder className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <MeinOrdnerApp
                        mappen={mappen}
                        scheduleEntries={scheduleEntries}
                        scannedDocs={scannedDocs}
                        notebooks={notebooks}
                        isPhoneLayout={false}
                        onMappenChanged={refreshMappen}
                        onCloudSyncMappe={handleCloudSyncMappe}
                        onCloudDeleteMappe={handleCloudDeleteMappe}
                        onOpenCollegeblock={() => openApp('collegeblock')}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'scanner' && (
                    <OsWindow
                      appId="scanner"
                      title="Arbeitsblatt-Scanner & Google Docs"
                      icon={<ScanLine className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <ArbeitsblattScannerApp
                        scannedDocs={scannedDocs}
                        activeDocId={activeScanDocId}
                        syncChannel={syncChannel}
                        liveSyncState={liveSyncState}
                        supabaseConfigured={supabaseReady}
                        supabaseSchemaMissing={supabaseSchemaMissing}
                        googleUser={googleUser}
                        googleAccessToken={googleAccessToken}
                        isSigningIn={isSigningIn}
                        authError={authError}
                        isPhoneLayout={false}
                        dedicatedMobileMode={false}
                        mappen={mappen}
                        pairRequests={pairRequests}
                        pairedDeviceLabel={pairedDeviceLabel}
                        onSelectDoc={setActiveScanDocId}
                        onSyncChannelChange={setSyncChannel}
                        onGoogleLogin={handleGoogleLogin}
                        onEmailLogin={handleEmailLogin}
                        onEmailRegister={handleEmailRegister}
                        onGoogleLogout={handleGoogleLogout}
                        onGoogleTokenExpired={handleGoogleTokenExpired}
                        onClearAuthError={() => setAuthError(null)}
                        onDocsChanged={refreshScannedDocs}
                        onMappenChanged={refreshMappen}
                        onCloudSyncMappe={handleCloudSyncMappe}
                        onOpenOrdner={() => openApp('ordner')}
                        onRespondPairRequest={handleRespondPairRequest}
                        onForceSyncPoll={pollLiveSync}
                        onRecheckServer={recheckServerConnection}
                        onFlushPendingDocs={flushPendingLocalDocs}
                        onToggleDedicatedMobileMode={() => setDedicatedMobileMode(true)}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'stundenplan' && (
                    <OsWindow
                      appId="stundenplan"
                      title="Stundenplan"
                      icon={<CalendarDays className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <StundenplanApp
                        entries={scheduleEntries}
                        now={now}
                        isPhoneLayout={false}
                        onEntriesChanged={handleTimetableEntriesChanged}
                        onOpenOrdner={() => openApp('ordner')}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'hausaufgaben' && (
                    <OsWindow
                      appId="hausaufgaben"
                      title="Hausaufgaben"
                      icon={<CheckSquare className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <HausaufgabenApp
                        homeworks={homeworks}
                        scheduleEntries={scheduleEntries}
                        mappen={mappen}
                        isPhoneLayout={false}
                        onHomeworksChanged={refreshHomeworks}
                        onCloudSyncHomework={handleCloudSyncHomework}
                        onCloudDeleteHomework={handleCloudDeleteHomework}
                        onAskAiForHomework={(hw) => {
                          setAiPrefillQuestion(
                            `Hilf mir bitte bei dieser Hausaufgabe (${hw.ce ? `${hw.ce} · ` : ''}${hw.subject}): "${hw.title}"${hw.notes ? `. Hinweise: ${hw.notes}` : ''}`
                          );
                          openApp('ki');
                        }}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'ki' && (
                    <OsWindow
                      appId="ki"
                      title="KI-Lernassistent"
                      icon={<Sparkles className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <KiTutorApp
                        scheduleEntries={scheduleEntries}
                        homeworks={homeworks}
                        mappen={mappen}
                        books={books}
                        activeBookId={activeBookId}
                        initialQuestion={aiPrefillQuestion}
                        onInitialQuestionConsumed={() => setAiPrefillQuestion(null)}
                        now={now}
                      />
                    </OsWindow>
                  )}
                </div>
              )}
            </div>
          )}
      </main>

      {isPhoneLayout ? (
        <nav
          aria-label="Smartphone OS Navigation"
          className="absolute bottom-0 left-0 right-0 z-30 h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-7 items-center px-0.5"
        >
          <button
            type="button"
            onClick={() => openApp('fachbuch')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeApp === 'fachbuch'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span className="text-[10px] font-medium">Buch</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('collegeblock')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeApp === 'collegeblock'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <PenTool className="w-4 h-4" />
            <span className="text-[10px] font-medium">Block</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('scanner')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeApp === 'scanner'
                ? 'text-teal-600 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <ScanLine className="w-4 h-4" />
            <span className="text-[10px] font-medium">Scan</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('ordner')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeApp === 'ordner'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Folder className="w-4 h-4" />
            <span className="text-[10px] font-medium">Ordner</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('stundenplan')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeApp === 'stundenplan'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <CalendarDays className="w-4 h-4" />
            <span className="text-[10px] font-medium">Plan</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('hausaufgaben')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeApp === 'hausaufgaben'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <CheckSquare className="w-4 h-4" />
            <span className="text-[10px] font-medium">Aufg.</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveApp(null)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeApp === null
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Home className="w-4 h-4" />
            <span className="text-[10px] font-medium">Widgets</span>
          </button>
        </nav>
      ) : (
        !(activeApp === 'fachbuch' && !splitMode) && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 max-w-[96vw] overflow-x-auto">
            <nav
              aria-label="Tablet OS Dock"
              className="flex items-center gap-1 px-2.5 py-2 rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-xl border border-slate-200/90 dark:border-slate-800 shadow-lg"
            >
              <DockButton
                active={activeApp === null}
                icon={<Home className="w-4 h-4" />}
                label="Widgets"
                onClick={() => {
                  setSplitMode(false);
                  setActiveApp(null);
                }}
              />
              <div className="w-px h-6 bg-slate-200 dark:bg-slate-700 mx-0.5" />
              <DockButton
                active={!splitMode && activeApp === 'fachbuch'}
                icon={<BookOpen className="w-4 h-4" />}
                label="Fachbuch"
                onClick={() => openApp('fachbuch')}
              />
              <DockButton
                active={!splitMode && activeApp === 'collegeblock'}
                icon={<PenTool className="w-4 h-4" />}
                label="Collegeblock"
                onClick={() => openApp('collegeblock')}
              />
              <DockButton
                active={activeApp === 'scanner'}
                icon={<ScanLine className="w-4 h-4" />}
                label="Scanner"
                onClick={() => openApp('scanner')}
              />
              <DockButton
                active={activeApp === 'ordner'}
                icon={<Folder className="w-4 h-4" />}
                label="Mein Ordner"
                onClick={() => openApp('ordner')}
              />
              <DockButton
                active={activeApp === 'stundenplan'}
                icon={<CalendarDays className="w-4 h-4" />}
                label="Stundenplan"
                onClick={() => openApp('stundenplan')}
              />
              <DockButton
                active={activeApp === 'hausaufgaben'}
                icon={<CheckSquare className="w-4 h-4" />}
                label="Hausaufgaben"
                onClick={() => openApp('hausaufgaben')}
              />
              <div className="w-px h-6 bg-slate-200 dark:bg-slate-700 mx-0.5" />
              <DockButton
                active={splitMode}
                icon={<Columns2 className="w-4 h-4" />}
                label="Split-Screen"
                onClick={openSplitStudy}
              />
            </nav>
          </div>
        )
      )}
    </div>
  );

  if (isPhonePreviewFrame) {
    return (
      <div className="h-screen w-screen bg-slate-200 dark:bg-slate-950 flex items-center justify-center p-4 overflow-hidden">
        <div className="w-full max-w-[412px] h-full max-h-[844px] rounded-[34px] border-[7px] border-slate-900 dark:border-slate-700 shadow-2xl overflow-hidden">
          {renderOsViewport()}
        </div>
      </div>
    );
  }

  return <div className="h-screen w-screen overflow-hidden">{renderOsViewport()}</div>;
};

const DockButton: React.FC<{
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}> = ({ active, icon, label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`min-h-[40px] px-3.5 rounded-xl text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
      active
        ? 'bg-sky-600 text-white shadow-xs'
        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
    }`}
  >
    {icon}
    <span>{label}</span>
  </button>
);
