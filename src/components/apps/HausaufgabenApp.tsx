import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckSquare,
  Clock,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { normalizeHexColor, SUBJECT_COLOR_PALETTE } from '../../lib/colors';
import { deleteHomework, saveHomework } from '../../lib/storage';
import type {
  HomeworkItem,
  HomeworkPriority,
  OrdnerMappe,
  ScheduleEntry,
} from '../../types/os';

interface HausaufgabenAppProps {
  homeworks: HomeworkItem[];
  scheduleEntries: ScheduleEntry[];
  mappen: OrdnerMappe[];
  isPhoneLayout: boolean;
  onHomeworksChanged: () => Promise<void>;
  onCloudSyncHomework?: (item: HomeworkItem) => Promise<void>;
  onCloudDeleteHomework?: (id: string) => Promise<void>;
  onAskAiForHomework?: (item: HomeworkItem) => void;
}

export function getTodayIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIsoDate(days: number, now = new Date()): string {
  const copy = new Date(now);
  copy.setDate(copy.getDate() + days);
  return getTodayIsoDate(copy);
}

export function formatDueDateLabel(dueDate: string, now = new Date()): {
  label: string;
  urgency: 'overdue' | 'today' | 'soon' | 'normal';
} {
  const today = getTodayIsoDate(now);
  const tomorrow = addDaysIsoDate(1, now);

  if (dueDate < today) {
    const [y, m, d] = dueDate.split('-');
    return { label: `Überfällig (${d}.${m}.${y})`, urgency: 'overdue' };
  }
  if (dueDate === today) {
    return { label: 'Heute fällig', urgency: 'today' };
  }
  if (dueDate === tomorrow) {
    return { label: 'Morgen fällig', urgency: 'soon' };
  }
  const [y, m, d] = dueDate.split('-');
  return { label: `${d}.${m}.${y}`, urgency: 'normal' };
}

export const HausaufgabenApp: React.FC<HausaufgabenAppProps> = ({
  homeworks,
  scheduleEntries,
  mappen,
  isPhoneLayout,
  onHomeworksChanged,
  onCloudSyncHomework,
  onCloudDeleteHomework,
  onAskAiForHomework,
}) => {
  const [filterStatus, setFilterStatus] = useState<'open' | 'done' | 'all'>('open');
  const [searchQuery, setSearchQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState<string>('alle');

  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formSubject, setFormSubject] = useState('');
  const [formCe, setFormCe] = useState('');
  const [formDueDate, setFormDueDate] = useState(() => addDaysIsoDate(1));
  const [formDueTime, setFormDueTime] = useState('');
  const [formPriority, setFormPriority] = useState<HomeworkPriority>('normal');
  const [formNotes, setFormNotes] = useState('');
  const [formColor, setFormColor] = useState(SUBJECT_COLOR_PALETTE[0]);

  const subjectPresets = useMemo(() => {
    const map = new Map<string, { subject: string; ce: string; color: string }>();
    for (const m of mappen) {
      const subj = (m.subject || m.ce).trim();
      if (!subj) continue;
      const key = subj.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          subject: subj,
          ce: m.ce.trim(),
          color: normalizeHexColor(m.color),
        });
      }
    }
    for (const s of scheduleEntries) {
      const subj = s.subject.trim();
      if (!subj) continue;
      const key = subj.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          subject: subj,
          ce: (s.ce || '').trim(),
          color: normalizeHexColor(s.color),
        });
      }
    }
    return Array.from(map.values());
  }, [mappen, scheduleEntries]);

  const uniqueHomeworkSubjects = useMemo(() => {
    const set = new Set<string>();
    for (const hw of homeworks) {
      if (hw.subject.trim()) set.add(hw.subject.trim());
    }
    return Array.from(set);
  }, [homeworks]);

  const openCount = useMemo(
    () => homeworks.filter((h) => !h.completed).length,
    [homeworks]
  );
  const doneCount = useMemo(
    () => homeworks.filter((h) => h.completed).length,
    [homeworks]
  );

  const filteredHomeworks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return homeworks.filter((h) => {
      if (filterStatus === 'open' && h.completed) return false;
      if (filterStatus === 'done' && !h.completed) return false;
      if (subjectFilter !== 'alle' && h.subject !== subjectFilter) return false;
      if (!q) return true;
      return (
        h.title.toLowerCase().includes(q) ||
        h.subject.toLowerCase().includes(q) ||
        (h.ce || '').toLowerCase().includes(q) ||
        (h.notes || '').toLowerCase().includes(q)
      );
    });
  }, [filterStatus, homeworks, searchQuery, subjectFilter]);

  const openCreateModal = () => {
    const firstPreset = subjectPresets[0];
    setEditingId(null);
    setFormTitle('');
    setFormSubject(firstPreset?.subject || '');
    setFormCe(firstPreset?.ce || '');
    setFormDueDate(addDaysIsoDate(1));
    setFormDueTime('');
    setFormPriority('normal');
    setFormNotes('');
    setFormColor(firstPreset?.color || SUBJECT_COLOR_PALETTE[0]);
    setShowModal(true);
  };

  const openEditModal = (hw: HomeworkItem) => {
    setEditingId(hw.id);
    setFormTitle(hw.title);
    setFormSubject(hw.subject);
    setFormCe(hw.ce || '');
    setFormDueDate(hw.dueDate || addDaysIsoDate(1));
    setFormDueTime(hw.dueTime || '');
    setFormPriority(hw.priority);
    setFormNotes(hw.notes || '');
    setFormColor(normalizeHexColor(hw.color, SUBJECT_COLOR_PALETTE[0]));
    setShowModal(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = formTitle.trim();
    if (!cleanTitle) return;

    const existing = editingId ? homeworks.find((h) => h.id === editingId) : undefined;
    const nowTs = Date.now();
    const item: HomeworkItem = {
      id: existing?.id || `hw_${nowTs}_${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle.slice(0, 200),
      subject: (formSubject.trim() || 'Allgemein').slice(0, 120),
      ce: formCe.trim() ? formCe.trim().slice(0, 60) : undefined,
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(formDueDate) ? formDueDate : getTodayIsoDate(),
      dueTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(formDueTime.trim())
        ? formDueTime.trim()
        : undefined,
      notes: formNotes.trim() ? formNotes.trim().slice(0, 2000) : undefined,
      priority: formPriority,
      completed: existing?.completed ?? false,
      color: normalizeHexColor(formColor),
      createdAt: existing?.createdAt ?? nowTs,
      updatedAt: nowTs,
    };

    await saveHomework(item);
    await onHomeworksChanged();
    setShowModal(false);
    if (onCloudSyncHomework) {
      void onCloudSyncHomework(item);
    }
  };

  const handleToggleCompleted = async (hw: HomeworkItem) => {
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

  const handleDelete = async (id: string) => {
    await deleteHomework(id);
    await onHomeworksChanged();
    if (onCloudDeleteHomework) {
      void onCloudDeleteHomework(id);
    }
  };

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900">
      {/* Toolbar Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900/70 shrink-0">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <CheckSquare className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>Hausaufgaben</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
            {openCount} offen · {doneCount} erledigt
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Neue Hausaufgabe</span>
        </button>
      </div>

      {/* Filters & Search */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 shrink-0">
        <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-lg p-0.5">
          {(
            [
              { id: 'open', label: `Offen (${openCount})` },
              { id: 'done', label: `Erledigt (${doneCount})` },
              { id: 'all', label: 'Alle' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterStatus(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                filterStatus === tab.id
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {uniqueHomeworkSubjects.length > 0 && (
          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            aria-label="Nach Fach filtern"
            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
          >
            <option value="alle">Alle Fächer</option>
            {uniqueHomeworkSubjects.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}

        <div className={`relative ${isPhoneLayout ? 'w-full' : 'flex-1 min-w-[180px]'}`}>
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Hausaufgaben durchsuchen…"
            className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        </div>
      </div>

      {/* Homework List */}
      <div className="flex-1 overflow-y-auto os-scroll p-4 space-y-2.5">
        {filteredHomeworks.length === 0 ? (
          <div className="max-w-md mx-auto mt-8 p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-center">
            <CheckSquare className="w-8 h-8 text-sky-600 dark:text-sky-400 mx-auto mb-2.5" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {homeworks.length === 0
                ? 'Noch keine Hausaufgaben eingetragen'
                : 'Keine Aufgaben in dieser Ansicht'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
              Erfasse Aufgaben nach Fach, CE und Abgabetermin. Erledigte Aufgaben bleiben im Archiv.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Erste Hausaufgabe anlegen</span>
            </button>
          </div>
        ) : (
          filteredHomeworks.map((hw) => {
            const due = formatDueDateLabel(hw.dueDate);
            const dotColor = normalizeHexColor(hw.color, '#0284C7');
            return (
              <div
                key={hw.id}
                className={`rounded-xl border p-3.5 transition-colors flex items-start gap-3 ${
                  hw.completed
                    ? 'bg-slate-50/70 dark:bg-slate-800/35 border-slate-200/70 dark:border-slate-800 opacity-75'
                    : due.urgency === 'overdue'
                    ? 'bg-rose-50/50 dark:bg-rose-950/15 border-rose-200 dark:border-rose-900/60'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleToggleCompleted(hw)}
                  aria-label={
                    hw.completed
                      ? `${hw.title} als offen markieren`
                      : `${hw.title} als erledigt markieren`
                  }
                  className={`mt-0.5 w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                    hw.completed
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'border-slate-300 dark:border-slate-600 hover:border-sky-600 dark:hover:border-sky-400 bg-white dark:bg-slate-800'
                  }`}
                >
                  {hw.completed && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span
                      className="w-2 h-2 rounded-sm shrink-0"
                      style={{ backgroundColor: dotColor }}
                    />
                    <span
                      className={`text-sm font-semibold ${
                        hw.completed
                          ? 'line-through text-slate-500 dark:text-slate-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {hw.title}
                    </span>
                    {hw.priority === 'hoch' && !hw.completed && (
                      <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        <span>Wichtig</span>
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {hw.ce ? `${hw.ce} · ${hw.subject}` : hw.subject}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-mono-tabular inline-flex items-center gap-1 ${
                        hw.completed
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : due.urgency === 'overdue'
                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                          : due.urgency === 'today'
                          ? 'text-amber-600 dark:text-amber-400 font-semibold'
                          : ''
                      }`}
                    >
                      <Calendar className="w-3 h-3" />
                      <span>{hw.completed ? 'Erledigt' : due.label}</span>
                      {hw.dueTime && (
                        <>
                          <Clock className="w-3 h-3 ml-1" />
                          <span>{hw.dueTime}</span>
                        </>
                      )}
                    </span>
                  </div>

                  {hw.notes && (
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">
                      {hw.notes}
                    </p>
                  )}

                  {onAskAiForHomework && !hw.completed && (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => onAskAiForHomework(hw)}
                        className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>KI um Erklärung / Lernhilfe fragen</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(hw)}
                    title="Bearbeiten"
                    aria-label="Hausaufgabe bearbeiten"
                    className="w-9 h-9 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(hw.id)}
                    title="Löschen"
                    aria-label="Hausaufgabe löschen"
                    className="w-9 h-9 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Create / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editingId ? 'Hausaufgabe bearbeiten' : 'Neue Hausaufgabe'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="p-5 space-y-4 overflow-y-auto os-scroll">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Aufgabe / Thema *
                </label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="z. B. Pflegeplanung Fallbeispiel 2 ausarbeiten"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              {subjectPresets.length > 0 && (
                <div>
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                    Schnellwahl aus Stundenplan & Ordner:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {subjectPresets.slice(0, 10).map((p) => (
                      <button
                        key={`${p.ce}-${p.subject}`}
                        type="button"
                        onClick={() => {
                          setFormSubject(p.subject);
                          setFormCe(p.ce);
                          setFormColor(p.color);
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-sky-400 text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <span
                          className="w-2 h-2 rounded-xs shrink-0"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="truncate max-w-[160px]">
                          {p.ce ? `${p.ce} · ${p.subject}` : p.subject}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Fach
                  </label>
                  <input
                    type="text"
                    value={formSubject}
                    onChange={(e) => setFormSubject(e.target.value)}
                    placeholder="z. B. Pflegeprozess"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    CE / Modul (optional)
                  </label>
                  <input
                    type="text"
                    value={formCe}
                    onChange={(e) => setFormCe(e.target.value)}
                    placeholder="z. B. CE 3"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Fällig am
                  </label>
                  <input
                    type="date"
                    required
                    value={formDueDate}
                    onChange={(e) => setFormDueDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white font-mono-tabular"
                  />
                  <div className="flex items-center gap-1.5 mt-1.5">
                    <button
                      type="button"
                      onClick={() => setFormDueDate(getTodayIsoDate())}
                      className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Heute
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormDueDate(addDaysIsoDate(1))}
                      className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Morgen
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormDueDate(addDaysIsoDate(7))}
                      className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      +7 Tage
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Uhrzeit (optional) & Priorität
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={formDueTime}
                      onChange={(e) => setFormDueTime(e.target.value)}
                      className="h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white font-mono-tabular"
                    />
                    <div className="flex-1 flex bg-slate-100 dark:bg-slate-800 rounded-xl p-1">
                      <button
                        type="button"
                        onClick={() => setFormPriority('normal')}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          formPriority === 'normal'
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500'
                        }`}
                      >
                        Normal
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormPriority('hoch')}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          formPriority === 'hoch'
                            ? 'bg-rose-600 text-white shadow-xs'
                            : 'text-slate-500'
                        }`}
                      >
                        Wichtig
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Farbe
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {SUBJECT_COLOR_PALETTE.slice(0, 12).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setFormColor(c)}
                      aria-label={`Farbe ${c}`}
                      className={`w-6 h-6 rounded-md cursor-pointer transition-transform ${
                        formColor.toUpperCase() === c.toUpperCase()
                          ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white scale-110'
                          : ''
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Notizen / Buchseite (optional)
                </label>
                <textarea
                  rows={3}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="z. B. Fachbuch S. 142–145 lesen, 3 Fragen beantworten"
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {editingId ? 'Änderungen speichern' : 'Hausaufgabe speichern'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
