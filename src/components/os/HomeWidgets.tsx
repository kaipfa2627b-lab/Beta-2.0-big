import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Camera,
  Check,
  CheckSquare,
  Clock,
  Columns2,
  Download,
  FileUp,
  Folder,
  Loader2,
  Maximize2,
  PenTool,
  Plus,
  RotateCcw,
  ScanLine,
  Send,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  askAiTutor,
  buildAiTutorContextPayload,
  loadAiTutorHistory,
  saveAiTutorHistory,
} from '../../lib/aiTutorClient';
import { normalizeHexColor } from '../../lib/colors';
import { renderNotebookPageToDataUrl } from '../../lib/collegeblockRenderer';
import { loadOrRenderPageImage } from '../../lib/pdfRenderer';
import { getLiveScheduleStatus, WEEKDAYS_FULL } from '../../lib/scheduleUtils';
import {
  type BackupImportSummary,
  getBookPageImage,
  getDismissedMappeSuggestions,
  saveHomework,
} from '../../lib/storage';
import type {
  AiTutorMessage,
  AppId,
  BookRecord,
  HomeworkItem,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
} from '../../types/os';
import { addDaysIsoDate, formatDueDateLabel } from '../apps/HausaufgabenApp';
import { computeMissingScheduleMappen, formatMappeTitle } from '../apps/MeinOrdnerApp';
import { PWAInstallButton } from './PWAInstallButton';

const SCANNER_HERO_IMG = '/src/assets/images/worksheet_scanner_hero_1796931379995.jpg';

interface HomeWidgetsProps {
  books: BookRecord[];
  activeBookId: string | null;
  notebooks: Notebook[];
  activeNotebookId: string | null;
  latestPages: NotebookPage[];
  scheduleEntries: ScheduleEntry[];
  mappen: OrdnerMappe[];
  scannedDocs: ScannedDocRecord[];
  homeworks: HomeworkItem[];
  now: Date;
  isPhoneLayout: boolean;
  liveSyncState?: 'connected' | 'reconnecting' | 'offline' | 'unreachable';
  supabaseSchemaMissing?: boolean;
  syncChannel?: string;
  pairedDeviceLabel?: string | null;
  onOpenApp: (app: AppId) => void;
  onOpenSplitStudy: () => void;
  onHomeworksChanged: () => Promise<void>;
  onCloudSyncHomework?: (item: HomeworkItem) => Promise<void>;
  onResetAllStorage?: () => Promise<void>;
  onExportBackup?: () => Promise<void>;
  onImportBackup?: (file: File) => Promise<BackupImportSummary>;
}

function toSecondsOfDay(date: Date): number {
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
}

function hhmmToSeconds(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return ((h || 0) * 60 + (m || 0)) * 60;
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const HomeWidgets: React.FC<HomeWidgetsProps> = ({
  books,
  activeBookId,
  notebooks,
  activeNotebookId,
  latestPages,
  scheduleEntries,
  mappen,
  scannedDocs,
  homeworks,
  now,
  isPhoneLayout,
  liveSyncState = 'reconnecting',
  supabaseSchemaMissing = false,
  syncChannel,
  pairedDeviceLabel,
  onOpenApp,
  onOpenSplitStudy,
  onHomeworksChanged,
  onCloudSyncHomework,
  onResetAllStorage,
  onExportBackup,
  onImportBackup,
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  // Hidden utility drawer ("verstecken" from top bar)
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const optionsMenuRef = useRef<HTMLDivElement>(null);

  // Live 1-second clock for running timeline ("Zeitleiste die Abläuft")
  const [liveNow, setLiveNow] = useState<Date>(() => now);
  useEffect(() => {
    setLiveNow(new Date());
    const id = window.setInterval(() => setLiveNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Close options popover on outside click
  useEffect(() => {
    if (!showOptionsMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        optionsMenuRef.current &&
        !optionsMenuRef.current.contains(e.target as Node)
      ) {
        setShowOptionsMenu(false);
        setConfirmReset(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [showOptionsMenu]);

  const activeBook = books.find((b) => b.id === activeBookId) ?? books[0] ?? null;
  const activeNotebook =
    notebooks.find((n) => n.id === activeNotebookId) ?? notebooks[0] ?? null;
  const latestScan = scannedDocs[0] ?? null;

  // Actual last opened page image for Fachbuch ("Letzte Seite als Bild")
  const [bookLastPageUrl, setBookLastPageUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    if (!activeBook) {
      setBookLastPageUrl(null);
      return;
    }

    const loadLastPage = async () => {
      try {
        let blob = await getBookPageImage(activeBook.id, activeBook.lastPage);
        if (!blob) {
          blob = await loadOrRenderPageImage(activeBook.id, activeBook.lastPage);
        }
        if (!active) return;
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          setBookLastPageUrl(objectUrl);
        } else {
          setBookLastPageUrl(activeBook.coverDataUrl ?? null);
        }
      } catch {
        if (active) setBookLastPageUrl(activeBook.coverDataUrl ?? null);
      }
    };

    void loadLastPage();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeBook]);

  // Latest Collegeblock page + guaranteed rendered image preview ("Letzte Seite als Bild")
  const latestNotebookPage = useMemo(() => {
    if (!activeNotebook) return latestPages[0] ?? null;
    const forActive = latestPages.filter((p) => p.notebookId === activeNotebook.id);
    return forActive[0] ?? latestPages[0] ?? null;
  }, [activeNotebook, latestPages]);

  const notebookPreviewImageUrl = useMemo(() => {
    if (latestNotebookPage?.thumbnailDataUrl) {
      return latestNotebookPage.thumbnailDataUrl;
    }
    if (typeof document === 'undefined') return null;
    const fallbackPage: NotebookPage = latestNotebookPage ?? {
      id: 'preview_blank',
      notebookId: activeNotebook?.id || 'nb',
      pageNumber: 1,
      title: activeNotebook?.name || 'Linierte Mitschrift',
      dateLabel: new Intl.DateTimeFormat('de-DE').format(now),
      paperType: 'liniert',
      paperTone: 'weiss',
      strokes: [],
      updatedAt: Date.now(),
    };
    try {
      return renderNotebookPageToDataUrl(fallbackPage, {
        mimeType: 'image/jpeg',
        quality: 0.85,
        scale: 0.45,
      });
    } catch {
      return null;
    }
  }, [activeNotebook?.id, activeNotebook?.name, latestNotebookPage, now]);

  const liveSchedule = useMemo(
    () => getLiveScheduleStatus(scheduleEntries, liveNow),
    [scheduleEntries, liveNow]
  );

  // Compute running timeline state ("Zeitleiste die Abläuft")
  const timelineState = useMemo(() => {
    const entries = liveSchedule.todayEntries;
    if (entries.length === 0) return null;

    const nowSec = toSecondsOfDay(liveNow);
    const dayStartSec = hhmmToSeconds(entries[0].startTime);
    const dayEndSec = Math.max(
      dayStartSec + 60,
      hhmmToSeconds(entries[entries.length - 1].endTime)
    );
    const totalDaySpan = dayEndSec - dayStartSec;
    const dayProgressPct = liveSchedule.isWeekend
      ? 0
      : Math.min(100, Math.max(0, ((nowSec - dayStartSec) / totalDaySpan) * 100));

    const current = liveSchedule.currentLesson;
    let currentProgressPct = 0;
    let currentRemainingSec = 0;
    let currentElapsedMin = 0;
    if (current && !liveSchedule.isWeekend) {
      const s = hhmmToSeconds(current.startTime);
      const e = Math.max(s + 60, hhmmToSeconds(current.endTime));
      currentProgressPct = Math.min(100, Math.max(0, ((nowSec - s) / (e - s)) * 100));
      currentRemainingSec = Math.max(0, e - nowSec);
      currentElapsedMin = Math.max(0, Math.floor((nowSec - s) / 60));
    }

    const next = liveSchedule.nextLesson;
    let nextStartsInSec = 0;
    if (next && !liveSchedule.isWeekend) {
      nextStartsInSec = Math.max(0, hhmmToSeconds(next.startTime) - nowSec);
    }

    return {
      entries,
      nowSec,
      dayStartSec,
      dayEndSec,
      totalDaySpan,
      dayProgressPct,
      currentProgressPct,
      currentRemainingSec,
      currentElapsedMin,
      nextStartsInSec,
    };
  }, [liveNow, liveSchedule]);

  const missingMappen = useMemo(
    () =>
      computeMissingScheduleMappen(
        scheduleEntries,
        mappen,
        getDismissedMappeSuggestions()
      ),
    [scheduleEntries, mappen]
  );

  // KI-Lernassistent inline widget state
  const [aiMessages, setAiMessages] = useState<AiTutorMessage[]>(() =>
    loadAiTutorHistory()
  );
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const aiListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (aiListRef.current) {
      aiListRef.current.scrollTop = aiListRef.current.scrollHeight;
    }
  }, [aiMessages.length, aiLoading]);

  const aiContextPayload = useMemo(
    () =>
      buildAiTutorContextPayload({
        scheduleEntries,
        homeworks,
        mappen,
        activeBook,
        now: liveNow,
      }),
    [activeBook, homeworks, liveNow, mappen, scheduleEntries]
  );

  const aiQuickPrompts = useMemo(() => {
    const list: string[] = [];
    if (liveSchedule.currentLesson) {
      list.push(`Erkläre mir kurz: ${liveSchedule.currentLesson.subject}`);
    } else if (liveSchedule.nextLesson) {
      list.push(`Worum geht es in ${liveSchedule.nextLesson.subject}?`);
    }
    const openHw = homeworks.find((h) => !h.completed);
    if (openHw) {
      list.push(`Hilfe zu: ${openHw.title}`);
    }
    if (list.length < 2) {
      list.push('Vitalzeichen-Normwerte kurz erklären');
      list.push('Pflegeplanung 6 Schritte merken');
    }
    return list.slice(0, 3);
  }, [homeworks, liveSchedule.currentLesson, liveSchedule.nextLesson]);

  const handleSendAiQuestion = async (rawQ: string) => {
    const q = rawQ.trim();
    if (!q || aiLoading) return;
    setAiError(null);
    const userMsg: AiTutorMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: q,
      createdAt: Date.now(),
    };
    const nextWithUser = [...aiMessages, userMsg];
    setAiMessages(nextWithUser);
    saveAiTutorHistory(nextWithUser);
    setAiInput('');
    setAiLoading(true);

    try {
      const answer = await askAiTutor({
        question: q,
        history: aiMessages,
        context: aiContextPayload,
      });
      const aiMsg: AiTutorMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: answer,
        createdAt: Date.now(),
      };
      const nextAll = [...nextWithUser, aiMsg];
      setAiMessages(nextAll);
      saveAiTutorHistory(nextAll);
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'KI-Antwort konnte nicht geladen werden.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  // Hausaufgaben quick-add & toggle state
  const [quickHwTitle, setQuickHwTitle] = useState('');
  const [quickHwSaving, setQuickHwSaving] = useState(false);

  const openHomeworks = useMemo(
    () => homeworks.filter((h) => !h.completed),
    [homeworks]
  );

  const handleQuickAddHomework = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickHwTitle.trim();
    if (!title || quickHwSaving) return;
    setQuickHwSaving(true);
    try {
      const currentSubj =
        liveSchedule.currentLesson?.subject ||
        liveSchedule.nextLesson?.subject ||
        mappen[0]?.subject ||
        'Allgemein';
      const currentCe = liveSchedule.currentLesson?.ce || liveSchedule.nextLesson?.ce;
      const color =
        liveSchedule.currentLesson?.color ||
        liveSchedule.nextLesson?.color ||
        mappen[0]?.color ||
        '#0284C7';
      const nowTs = Date.now();
      const item: HomeworkItem = {
        id: `hw_${nowTs}_${Math.random().toString(36).slice(2, 6)}`,
        title: title.slice(0, 200),
        subject: currentSubj.slice(0, 120),
        ce: currentCe ? currentCe.slice(0, 60) : undefined,
        dueDate: addDaysIsoDate(1, liveNow),
        priority: 'normal',
        completed: false,
        color: normalizeHexColor(color),
        createdAt: nowTs,
        updatedAt: nowTs,
      };
      await saveHomework(item);
      await onHomeworksChanged();
      setQuickHwTitle('');
      if (onCloudSyncHomework) {
        void onCloudSyncHomework(item);
      }
    } finally {
      setQuickHwSaving(false);
    }
  };

  const handleToggleHomework = async (hw: HomeworkItem) => {
    const updated: HomeworkItem = {
      ...hw,
      completed: !hw.completed,
      updatedAt: Date.now(),
    };
    await saveHomework(updated);
    await onHomeworksChanged();
    if (onCloudSyncHomework) {
      void onCloudSyncHomework(updated);
    }
  };

  const dayIndex = liveNow.getDay();
  const todayLabel =
    dayIndex >= 1 && dayIndex <= 5 ? WEEKDAYS_FULL[dayIndex - 1] : 'Wochenende';

  return (
    <div className={isPhoneLayout ? 'p-4 space-y-4 pb-20' : 'p-6 lg:p-10 max-w-6xl mx-auto pb-28'}>
      {/* Quiet Greeting Header + Collapsible "Optionen" Menu (replaces cluttered top buttons) */}
      <div className="mb-5 sm:mb-7 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
            Dein Lern-Arbeitsplatz
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Fachbuch, Collegeblock, Zeitleiste, KI-Assistent, Hausaufgaben und Scanner direkt griffbereit.
          </p>
        </div>

        <div className="relative shrink-0" ref={optionsMenuRef}>
          <input
            ref={backupInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.currentTarget.value = '';
              if (!f || !onImportBackup) return;
              setBackupBusy(true);
              setBackupFeedback(null);
              try {
                const res = await onImportBackup(f);
                setBackupFeedback({
                  ok: true,
                  text: `Backup geladen: ${res.mappenCount} Mappen, ${res.pagesCount} Blockseiten, ${res.timetableCount} Stunden, ${res.docsCount} Scans${res.homeworksCount ? `, ${res.homeworksCount} Aufgaben` : ''}.`,
                });
                setShowOptionsMenu(false);
              } catch (err) {
                setBackupFeedback({
                  ok: false,
                  text:
                    err instanceof Error
                      ? err.message
                      : 'Backup konnte nicht eingelesen werden.',
                });
              } finally {
                setBackupBusy(false);
              }
            }}
          />

          <button
            type="button"
            onClick={() => setShowOptionsMenu((v) => !v)}
            aria-expanded={showOptionsMenu}
            aria-label="Optionen, Backup & Installation"
            className="min-h-[40px] px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900/85 hover:bg-white dark:hover:bg-slate-800 border border-slate-200/90 dark:border-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Optionen</span>
          </button>

          {showOptionsMenu && (
            <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-3 z-50 space-y-2">
              <div className="flex items-center justify-between px-1 pb-1 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Werkzeuge & Sicherung
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowOptionsMenu(false);
                    setConfirmReset(false);
                  }}
                  aria-label="Menü schließen"
                  className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <PWAInstallButton compact={false} />

                {!isPhoneLayout && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowOptionsMenu(false);
                      onOpenSplitStudy();
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium flex items-center gap-2 cursor-pointer"
                  >
                    <Columns2 className="w-4 h-4" />
                    <span>Split-Screen: Buch + Block</span>
                  </button>
                )}

                {onExportBackup && (
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={async () => {
                      setBackupBusy(true);
                      setBackupFeedback(null);
                      try {
                        await onExportBackup();
                        setBackupFeedback({
                          ok: true,
                          text: 'Lernpaket-Backup heruntergeladen.',
                        });
                        setShowOptionsMenu(false);
                      } catch {
                        setBackupFeedback({
                          ok: false,
                          text: 'Backup konnte nicht erstellt werden.',
                        });
                      } finally {
                        setBackupBusy(false);
                      }
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <span>Backup sichern</span>
                  </button>
                )}

                {onImportBackup && (
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() => backupInputRef.current?.click()}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Backup laden</span>
                  </button>
                )}

                {onResetAllStorage &&
                  (confirmReset ? (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-2">
                      <div className="text-xs text-rose-700 dark:text-rose-200 font-medium">
                        Wirklich alle lokalen Daten auf 0 setzen?
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isResetting}
                          onClick={async () => {
                            setIsResetting(true);
                            try {
                              await onResetAllStorage();
                            } finally {
                              setIsResetting(false);
                              setConfirmReset(false);
                              setShowOptionsMenu(false);
                            }
                          }}
                          className="flex-1 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {isResetting ? 'Löscht…' : 'Ja, löschen'}
                        </button>
                        <button
                          type="button"
                          disabled={isResetting}
                          onClick={() => setConfirmReset(false)}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs cursor-pointer"
                        >
                          Nein
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-rose-600 dark:hover:text-rose-400 text-xs font-medium flex items-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Auf 0 zurücksetzen</span>
                    </button>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {backupFeedback && (
        <div
          className={`mb-4 rounded-xl px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 border ${
            backupFeedback.ok
              ? 'bg-emerald-50/95 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50/95 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {backupFeedback.ok ? (
              <Check className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{backupFeedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setBackupFeedback(null)}
            className="text-xs font-medium underline cursor-pointer shrink-0"
          >
            OK
          </button>
        </div>
      )}

      {/* Core OS Dashboard Grid */}
      <div
        className={
          isPhoneLayout
            ? 'grid grid-cols-1 gap-4'
            : 'grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch'
        }
      >
        {/* WIDGET 1: FACHBUCH ("Letzte Seite als Bild") */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Fachbuch
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {activeBook
                      ? `${activeBook.title} · Seite ${activeBook.lastPage}/${activeBook.pageCount}`
                      : '0 Bücher · PDF dauerhaft sichern'}
                  </div>
                </div>
              </div>
              {activeBook && (
                <span className="text-xs font-mono-tabular font-semibold text-sky-600 dark:text-sky-400 shrink-0">
                  S. {activeBook.lastPage}
                </span>
              )}
            </div>

            {activeBook ? (
              <button
                type="button"
                onClick={() => onOpenApp('fachbuch')}
                className="w-full text-left group mb-4 cursor-pointer"
              >
                <div className="relative aspect-16/10 w-full overflow-hidden rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center">
                  {bookLastPageUrl ? (
                    <img
                      src={bookLastPageUrl}
                      alt={`${activeBook.title} — Seite ${activeBook.lastPage}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  ) : (
                    <BookOpen className="w-8 h-8 text-slate-400" />
                  )}
                </div>
                <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  <span>Letzte Seite: {activeBook.lastPage} von {activeBook.pageCount}</span>
                  <span>
                    {Math.round(
                      (activeBook.lastPage / Math.max(1, activeBook.pageCount)) * 100
                    )}%
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full mt-1.5 overflow-hidden">
                  <div
                    className="h-full bg-sky-600 rounded-full transition-all"
                    style={{
                      width: `${Math.round(
                        (activeBook.lastPage / Math.max(1, activeBook.pageCount)) * 100
                      )}%`,
                    }}
                  />
                </div>
              </button>
            ) : (
              <div className="aspect-16/10 w-full rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center p-5 text-center mb-4">
                <FileUp className="w-7 h-7 text-sky-600 dark:text-sky-400 mb-2" />
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-xs">
                  Lade dein Fachbuch einmalig als PDF hoch. Die zuletzt gelesene Seite erscheint hier direkt als großes Vorschaubild.
                </p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('fachbuch')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>{activeBook ? 'Weiterlesen' : 'PDF hochladen & öffnen'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 2: COLLEGEBLOCK ("Letzte Seite als Bild") */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <PenTool className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Collegeblock
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {activeNotebook?.name || 'Liniert'} · {latestNotebookPage ? `Seite ${latestNotebookPage.pageNumber}` : 'Neue Seite'}
                  </div>
                </div>
              </div>
              <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 capitalize shrink-0">
                {latestNotebookPage?.paperType || 'liniert'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => onOpenApp('collegeblock')}
              className="w-full text-left group mb-4 cursor-pointer"
            >
              <div className="relative aspect-16/10 w-full overflow-hidden rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center">
                {notebookPreviewImageUrl ? (
                  <img
                    src={notebookPreviewImageUrl}
                    alt={latestNotebookPage?.title || 'Letzte Collegeblock-Seite'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                ) : (
                  <PenTool className="w-8 h-8 text-slate-400" />
                )}
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-medium truncate">
                  {latestNotebookPage?.title || 'Linierte Mitschrift'}
                </span>
                <span className="text-slate-500 dark:text-slate-400 font-mono-tabular shrink-0">
                  {latestNotebookPage?.strokes.length
                    ? `${latestNotebookPage.strokes.length} Stiftzüge`
                    : 'Bereit für Stift'}
                </span>
              </div>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('collegeblock')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Schreiben & Zeichnen</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 3: STUNDENPLAN ("Zeitleiste die Abläuft") */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <CalendarDays className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Stundenplan · Zeitleiste
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {todayLabel} · {liveSchedule.todayEntries.length} Stunden
                  </div>
                </div>
              </div>
              <span className="text-xs font-mono-tabular font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                {new Intl.DateTimeFormat('de-DE', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                }).format(liveNow)}
              </span>
            </div>

            {!timelineState ? (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 text-center mb-4">
                Keine Stunden eingetragen.
              </div>
            ) : (
              <div className="space-y-3 mb-4">
                {/* Live Running Status Header */}
                {liveSchedule.currentLesson ? (
                  <div className="p-3 rounded-xl bg-sky-50/85 dark:bg-sky-950/35 border border-sky-200/90 dark:border-sky-800/70">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                          <span>Läuft gerade</span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                          {liveSchedule.currentLesson.ce
                            ? `${liveSchedule.currentLesson.ce} · ${liveSchedule.currentLesson.subject}`
                            : liveSchedule.currentLesson.subject}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-base font-mono-tabular font-bold text-sky-700 dark:text-sky-300">
                          -{formatCountdown(timelineState.currentRemainingSec)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                          {liveSchedule.currentLesson.startTime}–{liveSchedule.currentLesson.endTime}
                        </div>
                      </div>
                    </div>
                    <div className="w-full h-2 rounded-full bg-sky-200/70 dark:bg-slate-800 mt-2.5 overflow-hidden">
                      <div
                        className="h-full bg-sky-600 dark:bg-sky-400 rounded-full transition-all duration-1000"
                        style={{ width: `${timelineState.currentProgressPct}%` }}
                      />
                    </div>
                  </div>
                ) : liveSchedule.nextLesson && !liveSchedule.isWeekend ? (
                  <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>Nächste Stunde</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                        {liveSchedule.nextLesson.ce
                          ? `${liveSchedule.nextLesson.ce} · ${liveSchedule.nextLesson.subject}`
                          : liveSchedule.nextLesson.subject}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono-tabular font-bold text-amber-700 dark:text-amber-300">
                        in {formatCountdown(timelineState.nextStartsInSec)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                        ab {liveSchedule.nextLesson.startTime}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {liveSchedule.isWeekend
                        ? 'Wochenende · Vorschau auf Montag'
                        : 'Schultag beendet'}
                    </span>
                    <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                      {timelineState.entries[0]?.startTime}–
                      {timelineState.entries[timelineState.entries.length - 1]?.endTime}
                    </span>
                  </div>
                )}

                {/* Horizontal Day Timeline Bar */}
                <div>
                  <div className="relative h-3.5 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 overflow-hidden">
                    {timelineState.entries.map((entry) => {
                      const s = hhmmToSeconds(entry.startTime);
                      const e = Math.max(s + 60, hhmmToSeconds(entry.endTime));
                      const leftPct =
                        ((s - timelineState.dayStartSec) / timelineState.totalDaySpan) * 100;
                      const widthPct = ((e - s) / timelineState.totalDaySpan) * 100;
                      const isDone = !liveSchedule.isWeekend && timelineState.nowSec >= e;
                      return (
                        <div
                          key={entry.id}
                          title={`${entry.subject} (${entry.startTime}–${entry.endTime})`}
                          className="absolute top-0 bottom-0"
                          style={{
                            left: `${Math.max(0, leftPct)}%`,
                            width: `${Math.max(2, widthPct)}%`,
                            backgroundColor: entry.color,
                            opacity: isDone ? 0.35 : 0.9,
                          }}
                        />
                      );
                    })}
                    {!liveSchedule.isWeekend &&
                      timelineState.nowSec >= timelineState.dayStartSec &&
                      timelineState.nowSec <= timelineState.dayEndSec && (
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-slate-950 dark:bg-white shadow-[0_0_6px_rgba(15,23,42,0.6)] z-10"
                          style={{ left: `${timelineState.dayProgressPct}%` }}
                        />
                      )}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] font-mono-tabular text-slate-400 dark:text-slate-500">
                    <span>{timelineState.entries[0].startTime}</span>
                    <span>
                      {timelineState.entries[timelineState.entries.length - 1].endTime}
                    </span>
                  </div>
                </div>

                {/* Vertical Lesson Steps along Timeline */}
                <div className="space-y-1.5">
                  {timelineState.entries.slice(0, 4).map((entry) => {
                    const s = hhmmToSeconds(entry.startTime);
                    const e = hhmmToSeconds(entry.endTime);
                    const isCurrent = liveSchedule.currentLesson?.id === entry.id;
                    const isPast = !liveSchedule.isWeekend && timelineState.nowSec >= e;
                    const startsInMin = Math.max(1, Math.ceil((s - timelineState.nowSec) / 60));

                    return (
                      <div
                        key={entry.id}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                          isCurrent
                            ? 'bg-sky-50/90 dark:bg-sky-950/35 text-slate-900 dark:text-white font-semibold'
                            : isPast
                            ? 'text-slate-400 dark:text-slate-500'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isCurrent ? 'animate-pulse' : ''
                            }`}
                            style={{
                              backgroundColor: entry.color,
                              opacity: isPast ? 0.45 : 1,
                            }}
                          />
                          <span className={`truncate ${isPast ? 'line-through' : ''}`}>
                            {entry.ce ? `${entry.ce} · ${entry.subject}` : entry.subject}
                          </span>
                        </div>
                        <span className="font-mono-tabular shrink-0 text-[11px]">
                          {isCurrent
                            ? `${Math.round(timelineState.currentProgressPct)}%`
                            : isPast
                            ? 'Vorbei'
                            : !liveSchedule.isWeekend && s > timelineState.nowSec && startsInMin <= 180
                            ? `in ${startsInMin} Min`
                            : entry.startTime}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('stundenplan')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Stundenplan öffnen</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 4: KI-LERNASSISTENT ("KI für alle möglichen Fragen") */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    KI-Assistent
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    Für alle Fragen · Fach, Pflege, Schule & Aufgaben
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenApp('ki')}
                title="KI-Assistent im Vollbild öffnen"
                aria-label="KI-Assistent vergrößern"
                className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>

            {/* Compact Chat Output / Starter Prompts */}
            <div
              ref={aiListRef}
              className="h-44 overflow-y-auto os-scroll rounded-xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 p-3 space-y-2 mb-3"
            >
              {aiMessages.length === 0 ? (
                <div className="space-y-2">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Stell mir jede Frage — ich erkläre Themen verständlich und kenne deinen aktuellen Plan.
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {aiQuickPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void handleSendAiQuestion(prompt)}
                        className="text-left px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-violet-400 text-xs text-slate-700 dark:text-slate-200 truncate cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                aiMessages.slice(-6).map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-xl px-3 py-1.5 text-xs leading-relaxed whitespace-pre-wrap select-text ${
                        m.role === 'user'
                          ? 'bg-slate-900 dark:bg-violet-600 text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700'
                      }`}
                    >
                      {m.text}
                    </div>
                  </div>
                ))
              )}

              {aiLoading && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600 dark:text-violet-400" />
                  <span>Antwort wird erstellt…</span>
                </div>
              )}

              {aiError && (
                <div className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{aiError}</span>
                </div>
              )}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendAiQuestion(aiInput);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={aiInput}
              onChange={(e) => setAiInput(e.target.value)}
              placeholder="Frage an die KI eingeben…"
              className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
            <button
              type="submit"
              disabled={aiLoading || !aiInput.trim()}
              aria-label="Frage absenden"
              className="min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Fragen</span>
            </button>
          </form>
        </div>

        {/* WIDGET 5: HAUSAUFGABEN ("+ Hausaufgaben") */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                  <CheckSquare className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Hausaufgaben
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {openHomeworks.length} offen · {homeworks.length - openHomeworks.length} erledigt
                  </div>
                </div>
              </div>
            </div>

            {/* Inline Quick-Add */}
            <form onSubmit={handleQuickAddHomework} className="flex items-center gap-2 mb-3">
              <input
                type="text"
                value={quickHwTitle}
                onChange={(e) => setQuickHwTitle(e.target.value)}
                placeholder="Schnell hinzufügen (z. B. S. 42 lesen)…"
                className="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <button
                type="submit"
                disabled={!quickHwTitle.trim() || quickHwSaving}
                aria-label="Hausaufgabe schnell hinzufügen"
                className="h-9 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </form>

            <div className="space-y-2 mb-4">
              {openHomeworks.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 text-center">
                  {homeworks.length === 0
                    ? 'Noch keine Hausaufgaben offen.'
                    : 'Alle Hausaufgaben erledigt.'}
                </div>
              ) : (
                openHomeworks.slice(0, 3).map((hw) => {
                  const due = formatDueDateLabel(hw.dueDate, liveNow);
                  return (
                    <div
                      key={hw.id}
                      className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800/60 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => void handleToggleHomework(hw)}
                        aria-label={`${hw.title} abhaken`}
                        className="w-5 h-5 rounded-md border-2 border-slate-300 dark:border-slate-600 hover:border-sky-600 bg-white dark:bg-slate-900 flex items-center justify-center shrink-0 cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {hw.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {hw.ce ? `${hw.ce} · ${hw.subject}` : hw.subject}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-mono-tabular shrink-0 ${
                          due.urgency === 'overdue'
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : due.urgency === 'today'
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {due.urgency === 'today'
                          ? 'Heute'
                          : due.urgency === 'soon'
                          ? 'Morgen'
                          : hw.dueDate.slice(5).split('-').reverse().join('.')}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('hausaufgaben')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Alle Hausaufgaben verwalten</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 6: MEIN ORDNER (CE-Mappen) */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Folder className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Mein Ordner
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {mappen.length} {mappen.length === 1 ? 'CE-Mappe' : 'CE-Mappen'}
                    {missingMappen.length > 0 && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="text-sky-600 dark:text-sky-400 font-medium">
                          {missingMappen.length} Stundenplan-Vorschlag
                          {missingMappen.length > 1 ? 'e' : ''}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2 mb-4">
              {missingMappen.length > 0 && (
                <div className="px-3 py-2 rounded-xl bg-sky-50/90 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/80 text-xs text-sky-900 dark:text-sky-100">
                  Neues Fach im Stundenplan: <strong>{missingMappen[0].subject}</strong> (
                  {missingMappen[0].teacher}) — Mappe anlegen?
                </div>
              )}

              {mappen.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 text-center">
                  Mappen im Format „CE - Lehrer“ anlegen.
                </div>
              ) : (
                mappen.slice(0, 3).map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800/60 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-sm shrink-0"
                        style={{ backgroundColor: m.color }}
                      />
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {formatMappeTitle(m.ce, m.teacher)}
                      </span>
                    </div>
                    <span className="text-slate-500 dark:text-slate-400 font-mono-tabular shrink-0">
                      {m.notes.length} Eintr.
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('ordner')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Mein Ordner öffnen</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 7: ARBEITSBLATT SCANNEN & GOOGLE DOCS LIVE-SPIEGEL */}
        <div
          className={`rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 shadow-sm ${
            isPhoneLayout ? '' : 'md:col-span-2'
          }`}
        >
          <div
            className={
              isPhoneLayout
                ? 'flex flex-col gap-4'
                : 'grid grid-cols-1 md:grid-cols-12 gap-5 items-center'
            }
          >
            <div className={isPhoneLayout ? '' : 'md:col-span-5'}>
              <div className="relative aspect-16/10 w-full overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-800">
                {!heroImgFailed ? (
                  <img
                    src={SCANNER_HERO_IMG}
                    alt="Arbeitsblatt scannen und auf Tablet als Google Docs bearbeiten"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400">
                    <Camera className="w-8 h-8" />
                    <span className="text-xs">Arbeitsblatt-Scanner</span>
                  </div>
                )}
              </div>
            </div>

            <div className={isPhoneLayout ? 'space-y-3' : 'md:col-span-7 flex flex-col justify-between gap-4'}>
              <div>
                <div className="flex items-center gap-2.5 mb-2.5">
                  <div className="w-9 h-9 rounded-xl bg-teal-500/12 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                    <ScanLine className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                      Arbeitsblatt scannen
                    </h2>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {scannedDocs.length > 0
                        ? `${scannedDocs.length} ${scannedDocs.length === 1 ? 'Dokument' : 'Dokumente'} · Google Docs Live-Spiegel`
                        : '0 Dokumente · Foto → Google Docs → Live auf Tablet'}
                    </div>
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Fotografiere oder lade ein Arbeitsblatt hoch. Es wird automatisch als
                  bearbeitbares Dokument in dein Google Docs übernommen und 1:1 live vom Handy
                  auf dein Tablet gespiegelt.
                </p>

                <div className="mt-3 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        liveSyncState === 'connected'
                          ? 'bg-emerald-500'
                          : liveSyncState === 'reconnecting'
                          ? 'bg-amber-500 animate-pulse'
                          : 'bg-rose-500'
                      }`}
                    />
                    <span className="font-mono-tabular text-slate-700 dark:text-slate-200 truncate">
                      Live-Kanal: {syncChannel || 'PFA-26-27B'}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {pairedDeviceLabel
                      ? `Gekoppelt: ${pairedDeviceLabel}`
                      : liveSyncState === 'connected'
                      ? 'Empfangsbereit'
                      : supabaseSchemaMissing
                      ? 'Supabase-Schema ausführen (im Scanner)'
                      : liveSyncState === 'unreachable'
                      ? 'Cloud / Server nicht verbunden'
                      : liveSyncState === 'offline'
                      ? 'Offline'
                      : 'Verbinde…'}
                  </span>
                </div>

                {latestScan && (
                  <div className="mt-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-900 dark:text-white truncate">
                      Zuletzt: {latestScan.title}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 shrink-0">
                      {latestScan.googleDocUrl ? 'Google Docs verknüpft' : latestScan.subject}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onOpenApp('scanner')}
                  className="flex-1 min-w-[180px] min-h-[44px] px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>Arbeitsblatt scannen & öffnen</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
