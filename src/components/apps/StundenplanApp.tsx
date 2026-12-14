import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Clock,
  Folder,
  ImageUp,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  ScanLine,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { getApiUrl } from '../../lib/apiBase';
import { normalizeHexColor, SUBJECT_COLOR_PALETTE } from '../../lib/colors';
import {
  getLiveScheduleStatus,
  getTodayScheduleDay,
  isWeekendToday,
  WEEKDAYS_FULL,
  WEEKDAYS_SHORT,
} from '../../lib/scheduleUtils';
import {
  clearTimetable,
  deleteTimetableEntry,
  loadDefaultPfaTimetable,
  saveTimetableEntry,
} from '../../lib/storage';
import type { ScheduleDay, ScheduleEntry } from '../../types/os';

const SUBJECT_COLORS = SUBJECT_COLOR_PALETTE;

function normalizeTimeString(raw: string): string | null {
  const cleaned = raw.trim().replace(/[.,]/g, ':');
  const colonMatch = cleaned.match(/^(\d{1,2}):(\d{1,2})$/);
  if (colonMatch) {
    const h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    return null;
  }

  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 4) {
    const h = Number(digits.slice(0, 2));
    const m = Number(digits.slice(2, 4));
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }
  if (digits.length === 3) {
    const h = Number(digits.slice(0, 1));
    const m = Number(digits.slice(1, 3));
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }
  if (digits.length >= 1 && digits.length <= 2) {
    const h = Number(digits);
    if (h >= 0 && h <= 23) {
      return `${String(h).padStart(2, '0')}:00`;
    }
  }
  return null;
}

function timeToMinutes(hhmm: string): number {
  const normalized = normalizeTimeString(hhmm);
  if (!normalized) return -1;
  const [h, m] = normalized.split(':').map(Number);
  return h * 60 + m;
}

function shiftTimeMinutes(hhmm: string, deltaMinutes: number, fallback = '08:00'): string {
  const mins = timeToMinutes(hhmm);
  const base = mins >= 0 ? mins : timeToMinutes(fallback);
  const next = Math.min(23 * 60 + 59, Math.max(0, base + deltaMinutes));
  return `${String(Math.floor(next / 60)).padStart(2, '0')}:${String(next % 60).padStart(2, '0')}`;
}

async function compressTimetableImage(
  file: File
): Promise<{ dataUrl: string; mimeType: string }> {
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

  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  canvas.width = 0;
  canvas.height = 0;
  return { dataUrl, mimeType: 'image/jpeg' };
}

interface StundenplanAppProps {
  entries: ScheduleEntry[];
  now: Date;
  isPhoneLayout: boolean;
  onEntriesChanged: () => Promise<void>;
  onOpenOrdner?: () => void;
}

export const StundenplanApp: React.FC<StundenplanAppProps> = ({
  entries,
  now,
  isPhoneLayout,
  onEntriesChanged,
  onOpenOrdner,
}) => {
  const [selectedDay, setSelectedDay] = useState<ScheduleDay>(() => getTodayScheduleDay(now));
  const [editingEntry, setEditingEntry] = useState<ScheduleEntry | null>(null);
  const [isNewModal, setIsNewModal] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmClearPlan, setConfirmClearPlan] = useState(false);

  // Timetable image scan state
  const [showScanModal, setShowScanModal] = useState(false);
  const [scanningPlan, setScanningPlan] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scannedEntries, setScannedEntries] = useState<ScheduleEntry[]>([]);
  const [savingScanned, setSavingScanned] = useState(false);
  const [dragOverScan, setDragOverScan] = useState(false);

  const scanCameraInputRef = useRef<HTMLInputElement>(null);
  const scanFileInputRef = useRef<HTMLInputElement>(null);

  const liveStatus = useMemo(() => getLiveScheduleStatus(entries, now), [entries, now]);
  const todayDay = getTodayScheduleDay(now);
  const weekend = isWeekendToday(now);

  const knownSubjects = useMemo(() => {
    const map = new Map<
      string,
      { subject: string; ce?: string; teacher: string; room: string; color: string }
    >();
    for (const e of entries) {
      const key = `${(e.ce || '').trim().toLowerCase()}::${e.subject.trim().toLowerCase()}`;
      if (!e.subject.trim()) continue;
      const existing = map.get(key);
      if (!existing || (!existing.teacher && e.teacher)) {
        map.set(key, {
          subject: e.subject.trim(),
          ce: e.ce?.trim(),
          teacher: e.teacher.trim(),
          room: e.room.trim(),
          color: e.color,
        });
      }
    }
    return Array.from(map.values());
  }, [entries]);

  const knownTeachers = useMemo(() => {
    const set = new Set<string>();
    for (const e of entries) {
      if (e.teacher.trim()) set.add(e.teacher.trim());
    }
    return Array.from(set);
  }, [entries]);

  const openCreateModal = (day: ScheduleDay) => {
    setIsNewModal(true);
    setFormError(null);
    setEditingEntry({
      id: `tt_${Date.now()}`,
      day,
      startTime: '08:00',
      endTime: '09:30',
      subject: '',
      ce: '',
      room: '',
      teacher: '',
      color: SUBJECT_COLORS[entries.length % SUBJECT_COLORS.length],
      note: '',
    });
  };

  const openEditModal = (entry: ScheduleEntry) => {
    setIsNewModal(false);
    setFormError(null);
    setEditingEntry({
      ...entry,
      startTime: normalizeTimeString(entry.startTime) || entry.startTime || '08:00',
      endTime: normalizeTimeString(entry.endTime) || entry.endTime || '09:30',
    });
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    if (!editingEntry.subject.trim()) {
      setFormError('Bitte gib ein Fach ein.');
      return;
    }

    const normStart = normalizeTimeString(editingEntry.startTime);
    const normEnd = normalizeTimeString(editingEntry.endTime);
    if (!normStart || !normEnd) {
      setFormError('Bitte gültige Uhrzeiten im Format HH:MM eingeben (z. B. 08:00).');
      return;
    }
    if (timeToMinutes(normEnd) <= timeToMinutes(normStart)) {
      setFormError('Die Endzeit muss nach der Beginnzeit liegen.');
      return;
    }

    setFormError(null);
    await saveTimetableEntry({
      ...editingEntry,
      startTime: normStart,
      endTime: normEnd,
      subject: editingEntry.subject.trim(),
      ce: editingEntry.ce?.trim() || undefined,
      room: editingEntry.room.trim(),
      teacher: editingEntry.teacher.trim(),
      color: normalizeHexColor(editingEntry.color, SUBJECT_COLORS[0]),
      note: editingEntry.note?.trim() || undefined,
    });
    setEditingEntry(null);
    await onEntriesChanged();
  };

  const handleDelete = async (id: string) => {
    await deleteTimetableEntry(id);
    setEditingEntry(null);
    await onEntriesChanged();
  };

  const handleScanTimetableFile = async (file: File) => {
    if (!file || !file.type.startsWith('image/')) {
      setScanError('Bitte wähle eine Bilddatei (JPG, PNG, HEIC, WebP) aus.');
      return;
    }

    setShowScanModal(true);
    setScanError(null);
    setScanningPlan(true);

    try {
      const { dataUrl, mimeType } = await compressTimetableImage(file);
      const res = await fetch(getApiUrl('/api/scan-timetable'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType,
          fileName: file.name,
        }),
      });

      const raw = await res.text();
      let json: { entries?: ScheduleEntry[]; error?: string } = {};
      try {
        json = JSON.parse(raw) as { entries?: ScheduleEntry[]; error?: string };
      } catch {
        throw new Error('Server-Antwort konnte nicht gelesen werden.');
      }

      if (!res.ok) {
        throw new Error(json.error || 'Stundenplan konnte nicht erkannt werden.');
      }

      const detected = (json.entries ?? []).map((item, idx) => ({
        ...item,
        id: item.id || `tt_scan_${Date.now()}_${idx}`,
        day: Math.min(4, Math.max(0, Number(item.day) || 0)) as ScheduleDay,
        startTime: normalizeTimeString(item.startTime) || '08:00',
        endTime: normalizeTimeString(item.endTime) || '09:30',
      }));

      if (detected.length === 0) {
        setScanError(
          'Auf dem Bild konnten keine Unterrichtsstunden erkannt werden. Bitte ein schärferes Foto wählen.'
        );
      } else {
        setScannedEntries(detected);
      }
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : 'Fehler beim Scannen des Stundenplans.'
      );
    } finally {
      setScanningPlan(false);
    }
  };

  const handleApplyScannedPlan = async (replaceExisting: boolean) => {
    if (scannedEntries.length === 0) return;
    setScanError(null);

    const prepared: Array<{
      entry: ScheduleEntry;
      normStart: string;
      normEnd: string;
      subject: string;
    }> = [];

    for (let i = 0; i < scannedEntries.length; i++) {
      const entry = scannedEntries[i];
      const subject = entry.subject.trim();
      if (!subject) {
        setScanError(`Zeile ${i + 1}: Bitte gib ein Fach ein oder entferne die leere Zeile.`);
        return;
      }
      const normStart = normalizeTimeString(entry.startTime);
      const normEnd = normalizeTimeString(entry.endTime);
      if (!normStart || !normEnd) {
        setScanError(
          `Zeile ${i + 1} (${subject}): Bitte gültige Uhrzeiten im Format HH:MM prüfen.`
        );
        return;
      }
      if (timeToMinutes(normEnd) <= timeToMinutes(normStart)) {
        setScanError(
          `Zeile ${i + 1} (${subject}): Die Endzeit (${normEnd}) muss nach der Beginnzeit (${normStart}) liegen.`
        );
        return;
      }
      prepared.push({ entry, normStart, normEnd, subject });
    }

    setSavingScanned(true);
    try {
      if (replaceExisting) {
        await clearTimetable();
      }
      for (let i = 0; i < prepared.length; i++) {
        const { entry, normStart, normEnd, subject } = prepared[i];
        await saveTimetableEntry({
          ...entry,
          id: `tt_scan_${Date.now()}_${i}`,
          startTime: normStart,
          endTime: normEnd,
          subject,
          room: entry.room.trim(),
          teacher: entry.teacher.trim(),
          ce: entry.ce?.trim() || undefined,
          note: entry.note?.trim() || undefined,
        });
      }
      setScannedEntries([]);
      setShowScanModal(false);
      await onEntriesChanged();
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : 'Stundenplan konnte nicht gespeichert werden.'
      );
    } finally {
      setSavingScanned(false);
    }
  };

  const dayEntries = useMemo(
    () =>
      entries
        .filter((e) => e.day === selectedDay)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [entries, selectedDay]
  );

  const weeklySummary = useMemo(() => {
    let totalMinutes = 0;
    for (const e of entries) {
      const s = timeToMinutes(e.startTime);
      const end = timeToMinutes(e.endTime);
      if (s >= 0 && end > s) {
        totalMinutes += end - s;
      }
    }
    const hours = (totalMinutes / 60).toFixed(1).replace('.0', '');
    return `${entries.length} Blöcke · ${hours} Std/Wo`;
  }, [entries]);

  const overlappingEntries = useMemo(() => {
    if (!editingEntry) return [];
    const s = timeToMinutes(editingEntry.startTime);
    const e = timeToMinutes(editingEntry.endTime);
    if (s < 0 || e <= s) return [];
    return entries.filter((item) => {
      if (item.id === editingEntry.id || item.day !== editingEntry.day) return false;
      const is = timeToMinutes(item.startTime);
      const ie = timeToMinutes(item.endTime);
      return is >= 0 && ie > is && s < ie && e > is;
    });
  }, [editingEntry, entries]);

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative overflow-hidden">
      <input
        ref={scanCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleScanTimetableFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={scanFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleScanTimetableFile(f);
          e.target.value = '';
        }}
      />

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              {isPhoneLayout ? WEEKDAYS_FULL[selectedDay] : 'Wochen-Stundenplan'}
            </span>
            {entries.length > 0 && (
              <span className="hidden sm:inline text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap">
                {weeklySummary}
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {liveStatus.currentLesson
              ? `Jetzt: ${liveStatus.currentLesson.subject} · bis ${liveStatus.currentLesson.endTime}`
              : liveStatus.nextLesson
              ? `${weekend ? 'Montag um' : 'Nächste Stunde:'} ${liveStatus.nextLesson.startTime} · ${liveStatus.nextLesson.subject}`
              : 'Heute keine weiteren Stunden'}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenOrdner && (
            <button
              type="button"
              onClick={onOpenOrdner}
              title="Mein Ordner öffnen"
              className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer hidden lg:inline-flex items-center gap-1.5"
            >
              <Folder className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>In Ordner</span>
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              await loadDefaultPfaTimetable();
              await onEntriesChanged();
            }}
            title="Kurs PFA 26-27 B Stundenplan laden"
            className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer hidden md:inline-flex items-center"
          >
            PFA 26-27 B Plan
          </button>

          <button
            type="button"
            onClick={() => {
              setScanError(null);
              setShowScanModal(true);
            }}
            className="min-h-[40px] px-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ScanLine className="w-4 h-4" />
            <span className={isPhoneLayout ? 'hidden sm:inline' : ''}>Plan scannen</span>
          </button>

          {entries.length > 0 &&
            (confirmClearPlan ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await clearTimetable();
                    setConfirmClearPlan(false);
                    await onEntriesChanged();
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium cursor-pointer"
                >
                  Alles leeren
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearPlan(false)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
                >
                  Abbrechen
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearPlan(true)}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium whitespace-nowrap cursor-pointer hidden sm:inline-flex items-center"
              >
                Plan leeren
              </button>
            ))}

          <button
            type="button"
            onClick={() => openCreateModal(selectedDay)}
            className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Stunde</span>
          </button>
        </div>
      </div>

      {/* Smartphone Layout */}
      {isPhoneLayout ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
            <div className="grid grid-cols-5 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              {WEEKDAYS_SHORT.map((label, idx) => {
                const day = idx as ScheduleDay;
                const isSelected = selectedDay === day;
                const isToday = !weekend && todayDay === day;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setSelectedDay(day)}
                    className={`min-h-[44px] rounded-lg text-xs font-medium flex flex-col items-center justify-center transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span>{label}</span>
                    {isToday && (
                      <span className="text-[10px] text-sky-600 dark:text-sky-400 leading-none mt-0.5">
                        Heute
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto os-scroll p-3 space-y-2.5">
            {dayEntries.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Keine Stunden für {WEEKDAYS_FULL[selectedDay]} eingetragen.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => openCreateModal(selectedDay)}
                    className="min-h-[44px] px-4 rounded-xl bg-sky-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Stunde hinzufügen</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScanError(null);
                      setShowScanModal(true);
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ScanLine className="w-4 h-4" />
                    <span>Stundenplan scannen</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await loadDefaultPfaTimetable();
                      await onEntriesChanged();
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>PFA 26-27 B Plan laden</span>
                  </button>
                </div>
              </div>
            ) : (
              dayEntries.map((entry) => {
                const isCurrent = liveStatus.currentLesson?.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => openEditModal(entry)}
                    className={`w-full text-left rounded-2xl border p-4 transition-colors cursor-pointer ${
                      isCurrent
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 active:bg-slate-50 dark:active:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs font-mono-tabular text-slate-500 dark:text-slate-400 mb-1">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: entry.color }}
                          />
                          <span>
                            {entry.startTime} – {entry.endTime}
                          </span>
                          {isCurrent && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-sans font-semibold text-sky-600 dark:text-sky-400">
                                Läuft gerade
                              </span>
                            </>
                          )}
                        </div>

                        <div className="text-base font-semibold text-slate-900 dark:text-white truncate">
                          {entry.ce ? `${entry.ce} · ${entry.subject}` : entry.subject}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                          {entry.room && <span>{entry.room}</span>}
                          {entry.room && entry.teacher && <span aria-hidden="true">·</span>}
                          {entry.teacher && <span>{entry.teacher}</span>}
                        </div>

                        {entry.note && (
                          <div className="text-xs text-slate-600 dark:text-slate-300 mt-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                            {entry.note}
                          </div>
                        )}
                      </div>

                      <Pencil className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : (
        /* Tablet / Desktop Layout: Full 5-Day Weekly Grid */
        <div className="flex-1 overflow-auto os-scroll p-4">
          <div className="grid grid-cols-5 gap-3 min-w-[780px]">
            {WEEKDAYS_FULL.map((dayName, idx) => {
              const day = idx as ScheduleDay;
              const isToday = !weekend && todayDay === day;
              const colEntries = entries
                .filter((e) => e.day === day)
                .sort((a, b) => a.startTime.localeCompare(b.startTime));

              return (
                <div
                  key={dayName}
                  className={`flex flex-col rounded-2xl border p-3 min-h-[420px] ${
                    isToday
                      ? 'border-sky-300 dark:border-sky-800 bg-sky-50/40 dark:bg-sky-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80'
                  }`}
                >
                  <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-200/80 dark:border-slate-800">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {dayName}
                      </div>
                      {isToday && (
                        <div className="text-[11px] font-medium text-sky-600 dark:text-sky-400">
                          Heute
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openCreateModal(day)}
                      title={`Stunde am ${dayName} hinzufügen`}
                      className="w-8 h-8 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-2 flex-1">
                    {colEntries.length === 0 ? (
                      <div className="text-xs text-slate-400 dark:text-slate-500 text-center py-8">
                        Frei
                      </div>
                    ) : (
                      colEntries.map((entry) => {
                        const isCurrent = liveStatus.currentLesson?.id === entry.id;
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => openEditModal(entry)}
                            className={`w-full text-left rounded-xl border p-2.5 transition-all hover:shadow-sm cursor-pointer ${
                              isCurrent
                                ? 'border-sky-500 bg-white dark:bg-slate-900 ring-2 ring-sky-500/20'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5 mb-1">
                              <div className="flex items-center gap-1.5 text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                                <span
                                  className="w-2 h-2 rounded-sm shrink-0"
                                  style={{ backgroundColor: entry.color }}
                                />
                                <span>
                                  {entry.startTime}–{entry.endTime}
                                </span>
                              </div>
                              {isCurrent && (
                                <span className="text-[10px] font-semibold text-sky-600 dark:text-sky-400">
                                  Jetzt
                                </span>
                              )}
                            </div>

                            <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {entry.ce ? `${entry.ce} · ${entry.subject}` : entry.subject}
                            </div>

                            {(entry.room || entry.teacher) && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                                {[entry.room, entry.teacher].filter(Boolean).join(' · ')}
                              </div>
                            )}

                            {entry.note && (
                              <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 line-clamp-2">
                                {entry.note}
                              </div>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Edit / Add Lesson Modal */}
      {editingEntry && (
        <div className="absolute inset-0 z-30 bg-slate-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveEntry}
            className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto os-scroll bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {isNewModal ? 'Neue Stunde eintragen' : 'Stunde bearbeiten'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isNewModal && knownSubjects.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Vorhandenes Fach übernehmen:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {knownSubjects.slice(0, 8).map((item) => (
                    <button
                      key={`${item.ce || ''}::${item.subject}`}
                      type="button"
                      onClick={() =>
                        setEditingEntry({
                          ...editingEntry,
                          subject: item.subject,
                          ce: item.ce || editingEntry.ce || '',
                          teacher: item.teacher || editingEntry.teacher,
                          room: item.room || editingEntry.room,
                          color: item.color,
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {item.ce ? `${item.ce} · ${item.subject}` : item.subject}
                      {item.teacher ? ` (${item.teacher})` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    CE (optional)
                  </label>
                  <input
                    type="text"
                    value={editingEntry.ce || ''}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, ce: e.target.value })
                    }
                    placeholder="z.B. CE 01"
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Fach
                  </label>
                  <input
                    type="text"
                    required
                    value={editingEntry.subject}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, subject: e.target.value })
                    }
                    placeholder="z.B. Mathematik"
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Wochentag
                </label>
                <div className="grid grid-cols-5 gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                  {WEEKDAYS_SHORT.map((dLabel, idx) => (
                    <button
                      key={dLabel}
                      type="button"
                      onClick={() =>
                        setEditingEntry({ ...editingEntry, day: idx as ScheduleDay })
                      }
                      className={`h-9 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        editingEntry.day === idx
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {dLabel}
                    </button>
                  ))}
                </div>
              </div>

              {/* Reliable Time Editing (works across Android WebView & Desktop) */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" /> Beginn (HH:MM)
                    </span>
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const nextStart = shiftTimeMinutes(editingEntry.startTime, -15);
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, startTime: nextStart });
                      }}
                      title="-15 Minuten"
                      className="h-11 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      -15
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      required
                      value={editingEntry.startTime}
                      onChange={(e) => {
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, startTime: e.target.value });
                      }}
                      onBlur={(e) => {
                        const norm = normalizeTimeString(e.target.value);
                        if (norm) {
                          setEditingEntry((prev) =>
                            prev ? { ...prev, startTime: norm } : prev
                          );
                        }
                      }}
                      placeholder="08:00"
                      className="w-full min-w-0 h-11 px-2.5 text-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nextStart = shiftTimeMinutes(editingEntry.startTime, 15);
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, startTime: nextStart });
                      }}
                      title="+15 Minuten"
                      className="h-11 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      +15
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Ende (HH:MM)
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const nextEnd = shiftTimeMinutes(editingEntry.endTime, -15, '09:30');
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, endTime: nextEnd });
                      }}
                      title="-15 Minuten"
                      className="h-11 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      -15
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      required
                      value={editingEntry.endTime}
                      onChange={(e) => {
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, endTime: e.target.value });
                      }}
                      onBlur={(e) => {
                        const norm = normalizeTimeString(e.target.value);
                        if (norm) {
                          setEditingEntry((prev) =>
                            prev ? { ...prev, endTime: norm } : prev
                          );
                        }
                      }}
                      placeholder="09:30"
                      className="w-full min-w-0 h-11 px-2.5 text-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nextEnd = shiftTimeMinutes(editingEntry.endTime, 15, '09:30');
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, endTime: nextEnd });
                      }}
                      title="+15 Minuten"
                      className="h-11 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      +15
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick duration chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                  Dauer ab Beginn:
                </span>
                {[45, 60, 90].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => {
                      const base = normalizeTimeString(editingEntry.startTime) || '08:00';
                      setFormError(null);
                      setEditingEntry({
                        ...editingEntry,
                        startTime: base,
                        endTime: shiftTimeMinutes(base, mins),
                      });
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 border border-slate-200 dark:border-slate-700 text-[11px] font-mono-tabular text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    +{mins} Min
                  </button>
                ))}
              </div>

              {overlappingEntries.length > 0 && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Zeitüberschneidung mit:{' '}
                    <strong>
                      {overlappingEntries
                        .map((o) => `${o.subject} (${o.startTime}–${o.endTime})`)
                        .join(', ')}
                    </strong>
                  </span>
                </div>
              )}

              {formError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" /> Raum
                    </span>
                  </label>
                  <input
                    type="text"
                    value={editingEntry.room}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, room: e.target.value })
                    }
                    placeholder="Raum 204"
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    <span className="inline-flex items-center gap-1">
                      <User className="w-3.5 h-3.5" /> Lehrer / Lehrkraft
                    </span>
                  </label>
                  <input
                    type="text"
                    list="lernos-known-teachers"
                    value={editingEntry.teacher}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, teacher: e.target.value })
                    }
                    placeholder="Hr. Weber"
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  {knownTeachers.length > 0 && (
                    <datalist id="lernos-known-teachers">
                      {knownTeachers.map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Notiz / Hausaufgabe
                </label>
                <input
                  type="text"
                  value={editingEntry.note || ''}
                  onChange={(e) =>
                    setEditingEntry({ ...editingEntry, note: e.target.value })
                  }
                  placeholder="z.B. Fachbuch S. 42"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Farbe ({SUBJECT_COLORS.length} Farben + frei wählbar)
                  </label>
                  <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 uppercase">
                    {normalizeHexColor(editingEntry.color, SUBJECT_COLORS[0])}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {SUBJECT_COLORS.map((hex) => {
                    const selected =
                      normalizeHexColor(editingEntry.color, SUBJECT_COLORS[0]) === hex.toUpperCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Farbe ${hex}`}
                        onClick={() => setEditingEntry({ ...editingEntry, color: hex })}
                        className={`w-7 h-7 rounded-full border-2 transition-transform cursor-pointer flex items-center justify-center ${
                          selected
                            ? 'scale-110 border-slate-900 dark:border-white ring-2 ring-sky-500/40'
                            : 'border-white/60 dark:border-slate-800 hover:scale-105'
                        }`}
                        style={{ backgroundColor: hex }}
                      >
                        {selected && <Check className="w-3.5 h-3.5 text-white drop-shadow" />}
                      </button>
                    );
                  })}

                  <label
                    title="Eigene Wunschfarbe wählen"
                    className="h-7 px-2.5 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-slate-600 shrink-0"
                      style={{
                        backgroundColor: normalizeHexColor(
                          editingEntry.color,
                          SUBJECT_COLORS[0]
                        ),
                      }}
                    />
                    <span>Frei</span>
                    <input
                      type="color"
                      value={normalizeHexColor(editingEntry.color, SUBJECT_COLORS[0])}
                      onChange={(e) =>
                        setEditingEntry({
                          ...editingEntry,
                          color: normalizeHexColor(e.target.value, SUBJECT_COLORS[0]),
                        })
                      }
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              {!isNewModal ? (
                <button
                  type="button"
                  onClick={() => handleDelete(editingEntry.id)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Löschen</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium cursor-pointer"
                >
                  Speichern
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Timetable Image Scan & Review Modal */}
      {showScanModal && (
        <div className="absolute inset-0 z-40 bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Stundenplan per Foto einlesen
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Fotografiere oder lade deinen Stundenplan hoch — Zeiten und Fächer werden automatisch erkannt.
                </p>
              </div>
              <button
                type="button"
                disabled={scanningPlan || savingScanned}
                onClick={() => setShowScanModal(false)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto os-scroll p-5 space-y-4">
              {scanError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-200 flex items-center justify-between gap-2">
                  <span>{scanError}</span>
                  <button
                    type="button"
                    onClick={() => setScanError(null)}
                    className="cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {scanningPlan ? (
                <div className="rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-8 flex flex-col items-center justify-center gap-3 text-center">
                  <Loader2 className="w-7 h-7 animate-spin text-sky-600" />
                  <div className="text-sm font-medium text-slate-900 dark:text-white">
                    Stundenplan wird analysiert...
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Fächer, Uhrzeiten, Räume und Lehrkräfte werden erkannt.
                  </p>
                </div>
              ) : scannedEntries.length === 0 ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverScan(true);
                  }}
                  onDragLeave={() => setDragOverScan(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverScan(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleScanTimetableFile(f);
                  }}
                  className={`rounded-2xl border-2 border-dashed p-6 text-center space-y-4 transition-colors ${
                    dragOverScan
                      ? 'border-teal-500 bg-teal-50/60 dark:bg-teal-950/30'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => scanCameraInputRef.current?.click()}
                      className="min-h-[48px] px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Stundenplan abfotografieren</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => scanFileInputRef.current?.click()}
                      className="min-h-[48px] px-5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <ImageUp className="w-4 h-4" />
                      <span>Foto / Screenshot wählen</span>
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Unterstützt Fotos, Screenshots (JPG, PNG, WebP) oder Drag & Drop.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {scannedEntries.length} Stunden erkannt — vor dem Übernehmen prüfbar:
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setScannedEntries([]);
                        setScanError(null);
                      }}
                      className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      Anderes Bild wählen
                    </button>
                  </div>

                  <div className="space-y-2 max-h-[48vh] overflow-y-auto os-scroll pr-1">
                    {scannedEntries.map((item, idx) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <select
                              value={item.day}
                              onChange={(e) => {
                                const day = Number(e.target.value) as ScheduleDay;
                                setScannedEntries((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, day } : row))
                                );
                              }}
                              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
                            >
                              {WEEKDAYS_FULL.map((w, dIdx) => (
                                <option key={w} value={dIdx}>
                                  {w}
                                </option>
                              ))}
                            </select>

                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={5}
                              value={item.startTime}
                              onChange={(e) => {
                                setScanError(null);
                                setScannedEntries((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, startTime: e.target.value } : row
                                  )
                                );
                              }}
                              onBlur={(e) => {
                                const norm = normalizeTimeString(e.target.value);
                                if (norm) {
                                  setScannedEntries((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, startTime: norm } : row
                                    )
                                  );
                                }
                              }}
                              className="w-16 h-8 px-1.5 text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular"
                            />
                            <span className="text-xs text-slate-400">–</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={5}
                              value={item.endTime}
                              onChange={(e) => {
                                setScanError(null);
                                setScannedEntries((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, endTime: e.target.value } : row
                                  )
                                );
                              }}
                              onBlur={(e) => {
                                const norm = normalizeTimeString(e.target.value);
                                if (norm) {
                                  setScannedEntries((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, endTime: norm } : row
                                    )
                                  );
                                }
                              }}
                              className="w-16 h-8 px-1.5 text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setScannedEntries((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Zeile entfernen"
                            className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={item.subject}
                            onChange={(e) =>
                              setScannedEntries((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, subject: e.target.value } : row
                                )
                              )
                            }
                            placeholder="Fach"
                            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={item.room}
                            onChange={(e) =>
                              setScannedEntries((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, room: e.target.value } : row
                                )
                              )
                            }
                            placeholder="Raum"
                            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                          <input
                            type="text"
                            value={item.teacher}
                            onChange={(e) =>
                              setScannedEntries((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, teacher: e.target.value } : row
                                )
                              )
                            }
                            placeholder="Lehrkraft"
                            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {scannedEntries.length > 0 && !scanningPlan && (
              <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex flex-wrap items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={savingScanned}
                  onClick={() => void handleApplyScannedPlan(false)}
                  className="min-h-[42px] px-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Zu Plan hinzufügen</span>
                </button>
                <button
                  type="button"
                  disabled={savingScanned}
                  onClick={() => void handleApplyScannedPlan(true)}
                  className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {savingScanned ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Plan ersetzen & speichern</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
