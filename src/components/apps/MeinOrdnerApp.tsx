import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  Check,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Paperclip,
  Pencil,
  PenTool,
  Plus,
  ScanLine,
  Search,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { normalizeHexColor, SUBJECT_COLOR_PALETTE } from '../../lib/colors';
import { renderNotebookPageToDataUrl } from '../../lib/collegeblockRenderer';
import {
  exportDataUrlFile,
  exportMappeAsPdf,
  exportMappeNoteAsPdf,
  exportMappeNoteAsWord,
} from '../../lib/docExport';
import {
  deleteMappe,
  dismissMappeSuggestion,
  getDismissedMappeSuggestions,
  getNotebookPages,
  saveMappe,
} from '../../lib/storage';
import type {
  MappeNote,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
} from '../../types/os';

const MAPPE_COLORS = SUBJECT_COLOR_PALETTE;

export interface ScheduleMappeSuggestion {
  key: string;
  ce: string;
  subject: string;
  teacher: string;
  color: string;
}

function normalizeText(val: string | undefined): string {
  return (val || '').trim().toLowerCase();
}

export function formatMappeTitle(ce: string, teacher: string): string {
  const cleanCe = ce.trim() || 'CE';
  const cleanTeacher = teacher.trim() || 'Ohne Lehrkraft';
  return `${cleanCe} - ${cleanTeacher}`;
}

export function computeMissingScheduleMappen(
  scheduleEntries: ScheduleEntry[],
  mappen: OrdnerMappe[],
  dismissedKeys: string[]
): ScheduleMappeSuggestion[] {
  const seen = new Set<string>();
  const suggestions: ScheduleMappeSuggestion[] = [];

  for (const entry of scheduleEntries) {
    const subj = entry.subject.trim();
    const ce = (entry.ce?.trim() || `CE ${subj}`).trim();
    const teacher = entry.teacher.trim() || 'Lehrkraft';
    const key = `${normalizeText(subj)}::${normalizeText(entry.teacher)}`;

    if (!subj || seen.has(key) || dismissedKeys.includes(key)) continue;
    seen.add(key);

    const exists = mappen.some((m) => {
      const mCe = normalizeText(m.ce);
      const mSubj = normalizeText(m.subject);
      const mTeacher = normalizeText(m.teacher);
      const targetSubj = normalizeText(subj);
      const targetCe = normalizeText(ce);
      const targetTeacher = normalizeText(entry.teacher);

      const subjectMatches =
        mSubj === targetSubj ||
        mCe === targetCe ||
        mCe === targetSubj ||
        mCe.includes(targetSubj);

      const teacherMatches =
        !targetTeacher || !mTeacher || mTeacher === targetTeacher;

      return subjectMatches && teacherMatches;
    });

    if (!exists) {
      suggestions.push({
        key,
        ce,
        subject: subj,
        teacher,
        color: entry.color || '#0284C7',
      });
    }
  }

  return suggestions;
}

interface MeinOrdnerAppProps {
  mappen: OrdnerMappe[];
  scheduleEntries: ScheduleEntry[];
  scannedDocs?: ScannedDocRecord[];
  notebooks?: Notebook[];
  isPhoneLayout: boolean;
  onMappenChanged: () => Promise<void>;
  onCloudSyncMappe?: (mappe: OrdnerMappe) => Promise<void>;
  onCloudDeleteMappe?: (id: string) => Promise<void>;
  onOpenCollegeblock: () => void;
}

export const MeinOrdnerApp: React.FC<MeinOrdnerAppProps> = ({
  mappen,
  scheduleEntries,
  scannedDocs = [],
  notebooks = [],
  isPhoneLayout,
  onMappenChanged,
  onCloudSyncMappe,
  onCloudDeleteMappe,
  onOpenCollegeblock,
}) => {
  const [selectedMappeId, setSelectedMappeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingMappeId, setEditingMappeId] = useState<string | null>(null);
  const [dismissedKeys, setDismissedKeys] = useState<string[]>(() =>
    getDismissedMappeSuggestions()
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Manual create / edit form fields
  const [formCe, setFormCe] = useState('CE ');
  const [formSubject, setFormSubject] = useState('');
  const [formTeacher, setFormTeacher] = useState('');
  const [formColor, setFormColor] = useState(MAPPE_COLORS[0]);

  // Inside Mappe: new/edit note
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteTitle, setEditNoteTitle] = useState('');
  const [editNoteContent, setEditNoteContent] = useState('');

  // Lightbox zoom viewer
  const [previewNote, setPreviewNote] = useState<MappeNote | null>(null);
  const [previewZoom, setPreviewZoom] = useState<number>(1);

  // Import ("Blatt / Scan einheften") modal
  const [showImportModal, setShowImportModal] = useState(false);
  const [importTab, setImportTab] = useState<'collegeblock' | 'scans'>('collegeblock');
  const [notebookPagesByBook, setNotebookPagesByBook] = useState<
    { notebook: Notebook; pages: NotebookPage[] }[]
  >([]);
  const [loadingImport, setLoadingImport] = useState(false);

  // Inside Mappe: search, type filter & full PDF export
  const [noteFilterType, setNoteFilterType] = useState<'all' | 'note' | 'collegeblock' | 'scan'>('all');
  const [noteSearchQuery, setNoteSearchQuery] = useState('');
  const [exportingMappePdf, setExportingMappePdf] = useState(false);

  const selectedMappe = mappen.find((m) => m.id === selectedMappeId) ?? null;

  const filteredNotes = useMemo(() => {
    if (!selectedMappe) return [];
    const q = noteSearchQuery.trim().toLowerCase();
    return selectedMappe.notes.filter((n) => {
      if (noteFilterType === 'note') {
        if (n.attachmentType && n.attachmentType !== 'note') return false;
      } else if (noteFilterType === 'collegeblock') {
        if (n.attachmentType !== 'collegeblock') return false;
      } else if (noteFilterType === 'scan') {
        if (!['scan', 'pdf', 'doc'].includes(n.attachmentType || '')) return false;
      }
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        (n.notebookName || '').toLowerCase().includes(q)
      );
    });
  }, [selectedMappe, noteFilterType, noteSearchQuery]);

  const filteredMappen = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return mappen;
    return mappen.filter(
      (m) =>
        m.ce.toLowerCase().includes(q) ||
        m.subject.toLowerCase().includes(q) ||
        m.teacher.toLowerCase().includes(q)
    );
  }, [mappen, searchQuery]);

  const missingSuggestions = useMemo(
    () => computeMissingScheduleMappen(scheduleEntries, mappen, dismissedKeys),
    [scheduleEntries, mappen, dismissedKeys]
  );

  const schedulePresets = useMemo(() => {
    const map = new Map<
      string,
      { ce: string; subject: string; teacher: string; color: string }
    >();
    for (const e of scheduleEntries) {
      const subj = e.subject.trim();
      if (!subj) continue;
      const key = `${normalizeText(subj)}::${normalizeText(e.teacher)}`;
      if (!map.has(key)) {
        map.set(key, {
          ce: (e.ce?.trim() || `CE ${subj}`).trim(),
          subject: subj,
          teacher: e.teacher.trim(),
          color: e.color || MAPPE_COLORS[0],
        });
      }
    }
    return Array.from(map.values());
  }, [scheduleEntries]);

  const knownTeachers = useMemo(() => {
    const set = new Set<string>();
    for (const e of scheduleEntries) {
      if (e.teacher.trim()) set.add(e.teacher.trim());
    }
    for (const m of mappen) {
      if (m.teacher.trim() && m.teacher !== 'Ohne Lehrkraft' && m.teacher !== 'Lehrkraft') {
        set.add(m.teacher.trim());
      }
    }
    return Array.from(set);
  }, [scheduleEntries, mappen]);

  const openCreateModal = () => {
    setEditingMappeId(null);
    setFormCe('CE ');
    setFormSubject('');
    setFormTeacher('');
    setFormColor(MAPPE_COLORS[mappen.length % MAPPE_COLORS.length]);
    setShowCreateModal(true);
  };

  const openEditModal = (mappe: OrdnerMappe) => {
    setEditingMappeId(mappe.id);
    setFormCe(mappe.ce);
    setFormSubject(mappe.subject);
    setFormTeacher(
      mappe.teacher === 'Ohne Lehrkraft' || mappe.teacher === 'Lehrkraft' ? '' : mappe.teacher
    );
    setFormColor(mappe.color);
    setShowCreateModal(true);
  };

  const handleSaveMappe = async (e: React.FormEvent) => {
    e.preventDefault();
    const ceClean = formCe.trim() || 'CE';
    const teacherClean = formTeacher.trim() || 'Ohne Lehrkraft';
    const subjectClean = formSubject.trim() || ceClean;
    const colorClean = normalizeHexColor(formColor, MAPPE_COLORS[0]);

    if (editingMappeId) {
      const existing = mappen.find((m) => m.id === editingMappeId);
      if (!existing) return;
      const updated: OrdnerMappe = {
        ...existing,
        ce: ceClean,
        subject: subjectClean,
        teacher: teacherClean,
        color: colorClean,
        updatedAt: Date.now(),
      };
      await saveMappe(updated);
      if (onCloudSyncMappe) void onCloudSyncMappe(updated);
      await onMappenChanged();
      setShowCreateModal(false);
      setEditingMappeId(null);
      return;
    }

    const newMappe: OrdnerMappe = {
      id: `mappe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ce: ceClean,
      subject: subjectClean,
      teacher: teacherClean,
      color: colorClean,
      notes: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await saveMappe(newMappe);
    if (onCloudSyncMappe) void onCloudSyncMappe(newMappe);
    await onMappenChanged();
    setShowCreateModal(false);
    setFormCe('CE ');
    setFormSubject('');
    setFormTeacher('');
    setSelectedMappeId(newMappe.id);
  };

  const handleAcceptSuggestion = async (s: ScheduleMappeSuggestion) => {
    const newMappe: OrdnerMappe = {
      id: `mappe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ce: s.ce,
      subject: s.subject,
      teacher: s.teacher,
      color: s.color,
      notes: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveMappe(newMappe);
    if (onCloudSyncMappe) void onCloudSyncMappe(newMappe);
    await onMappenChanged();
  };

  const handleDismissSuggestion = (key: string) => {
    dismissMappeSuggestion(key);
    setDismissedKeys(getDismissedMappeSuggestions());
  };

  const handleDeleteMappe = async (id: string) => {
    await deleteMappe(id);
    if (onCloudDeleteMappe) void onCloudDeleteMappe(id);
    if (selectedMappeId === id) setSelectedMappeId(null);
    setConfirmDeleteId(null);
    await onMappenChanged();
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMappe || (!noteTitle.trim() && !noteContent.trim())) return;
    const note: MappeNote = {
      id: `note_${Date.now()}`,
      title: noteTitle.trim() || 'Mappen-Notiz',
      content: noteContent.trim(),
      attachmentType: 'note',
      createdAt: Date.now(),
    };
    const updated: OrdnerMappe = {
      ...selectedMappe,
      notes: [note, ...selectedMappe.notes],
      updatedAt: Date.now(),
    };
    await saveMappe(updated);
    if (onCloudSyncMappe) void onCloudSyncMappe(updated);
    setNoteTitle('');
    setNoteContent('');
    await onMappenChanged();
  };

  const handleSaveEditedNote = async (noteId: string) => {
    if (!selectedMappe) return;
    const updated: OrdnerMappe = {
      ...selectedMappe,
      notes: selectedMappe.notes.map((n) =>
        n.id === noteId
          ? {
              ...n,
              title: editNoteTitle.trim() || n.title,
              content: editNoteContent.trim(),
            }
          : n
      ),
      updatedAt: Date.now(),
    };
    await saveMappe(updated);
    if (onCloudSyncMappe) void onCloudSyncMappe(updated);
    setEditingNoteId(null);
    await onMappenChanged();
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!selectedMappe) return;
    const updated: OrdnerMappe = {
      ...selectedMappe,
      notes: selectedMappe.notes.filter((n) => n.id !== noteId),
      updatedAt: Date.now(),
    };
    await saveMappe(updated);
    if (onCloudSyncMappe) void onCloudSyncMappe(updated);
    await onMappenChanged();
  };

  const openImportModal = async () => {
    setShowImportModal(true);
    setLoadingImport(true);
    try {
      const grouped = await Promise.all(
        notebooks.map(async (nb) => ({
          notebook: nb,
          pages: await getNotebookPages(nb.id),
        }))
      );
      setNotebookPagesByBook(grouped.filter((g) => g.pages.length > 0));
    } finally {
      setLoadingImport(false);
    }
  };

  const handleStapleNotebookPageIntoOpenMappe = async (nb: Notebook, page: NotebookPage) => {
    if (!selectedMappe) return;
    const imageDataUrl = renderNotebookPageToDataUrl(page, {
      mimeType: 'image/jpeg',
      quality: 0.84,
      scale: 0.85,
    });
    const newNote: MappeNote = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: `${page.title || nb.name} · S. ${page.pageNumber}`,
      content: `${nb.name} · Seite ${page.pageNumber} · ${page.dateLabel}`,
      imageDataUrl,
      attachmentType: 'collegeblock',
      notebookName: nb.name,
      pageNumber: page.pageNumber,
      createdAt: Date.now(),
    };
    const updated: OrdnerMappe = {
      ...selectedMappe,
      notes: [newNote, ...selectedMappe.notes],
      updatedAt: Date.now(),
    };
    await saveMappe(updated);
    if (onCloudSyncMappe) void onCloudSyncMappe(updated);
    await onMappenChanged();
    setShowImportModal(false);
  };

  const handleStapleScanDocIntoOpenMappe = async (doc: ScannedDocRecord) => {
    if (!selectedMappe) return;
    const attType: MappeNote['attachmentType'] =
      doc.attachmentType === 'pdf'
        ? 'pdf'
        : doc.attachmentType === 'doc'
        ? 'doc'
        : 'scan';
    const newNote: MappeNote = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: doc.title,
      content: doc.content || `Fach: ${doc.subject}`,
      imageDataUrl: doc.imageDataUrl,
      attachmentType: attType,
      attachmentName: doc.attachmentName,
      attachmentDataUrl: doc.attachmentDataUrl,
      createdAt: Date.now(),
    };
    const updated: OrdnerMappe = {
      ...selectedMappe,
      notes: [newNote, ...selectedMappe.notes],
      updatedAt: Date.now(),
    };
    await saveMappe(updated);
    if (onCloudSyncMappe) void onCloudSyncMappe(updated);
    await onMappenChanged();
    setShowImportModal(false);
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative overflow-hidden">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-4 py-2.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shrink-0">
        {selectedMappe ? (
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSelectedMappeId(null)}
              className="min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Alle Mappen</span>
            </button>
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">
                {formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)}
              </div>
              {selectedMappe.subject &&
                normalizeText(selectedMappe.subject) !== normalizeText(selectedMappe.ce) && (
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {selectedMappe.subject}
                  </div>
                )}
            </div>
          </div>
        ) : (
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              Mein Ordner · CE-Mappen
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {mappen.length} {mappen.length === 1 ? 'Mappe' : 'Mappen'} angelegt
            </div>
          </div>
        )}

        {!selectedMappe ? (
          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[38px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
            <span>Neue Mappe</span>
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              disabled={selectedMappe.notes.length === 0 || exportingMappePdf}
              onClick={async () => {
                setExportingMappePdf(true);
                try {
                  await exportMappeAsPdf(
                    selectedMappe,
                    formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)
                  );
                } finally {
                  setExportingMappePdf(false);
                }
              }}
              title="Alle Einträge dieser Mappe als PDF exportieren"
              className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-45"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {exportingMappePdf ? 'Exportiert…' : 'Mappe als PDF'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void openImportModal()}
              className="min-h-[38px] px-3 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span>{isPhoneLayout ? 'Einheften' : 'Blatt / Scan einheften'}</span>
            </button>
            <button
              type="button"
              onClick={() => openEditModal(selectedMappe)}
              title="CE / Lehrer bearbeiten"
              className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Bearbeiten</span>
            </button>
            <button
              type="button"
              onClick={onOpenCollegeblock}
              className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <PenTool className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Collegeblock</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto os-scroll p-4 sm:p-5 space-y-5">
        {!selectedMappe ? (
          <>
            {/* Search bar when user has several Mappen */}
            {mappen.length > 3 && (
              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Mappen nach CE, Fach oder Lehrkraft filtern..."
                  className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            )}

            {/* Smart Stundenplan Suggestions */}
            {missingSuggestions.length > 0 && (
              <div className="space-y-2.5">
                {missingSuggestions.map((s) => (
                  <div
                    key={s.key}
                    className="rounded-2xl bg-sky-50/90 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-sky-600/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                        Hey, ich sehe im Stundenplan das Fach{' '}
                        <strong className="font-semibold">{s.subject}</strong> ({s.ce} ·{' '}
                        {s.teacher}) — soll ich dir für das Fach eine Mappe anlegen?
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 sm:pl-2">
                      <button
                        type="button"
                        onClick={() => handleAcceptSuggestion(s)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Mappe anlegen</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMappeId(null);
                          setFormCe(s.ce);
                          setFormSubject(s.subject);
                          setFormTeacher(s.teacher === 'Lehrkraft' ? '' : s.teacher);
                          setFormColor(s.color);
                          setShowCreateModal(true);
                        }}
                        className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-sky-600 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Anpassen</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDismissSuggestion(s.key)}
                        className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 text-xs font-medium whitespace-nowrap cursor-pointer"
                      >
                        Ignorieren
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Mappen Grid */}
            {filteredMappen.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center max-w-md mx-auto mt-6">
                <Folder className="w-10 h-10 text-sky-600 dark:text-sky-400 mx-auto mb-3" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white mb-1.5">
                  {mappen.length === 0 ? 'Noch keine Mappen vorhanden' : 'Keine passende Mappe'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-5">
                  {mappen.length === 0
                    ? 'Erstelle manuell eine Mappe im Format „CE - Lehrer“ oder übernimm Vorschläge direkt aus deinem Stundenplan.'
                    : 'Passe den Suchbegriff an oder erstelle eine neue Mappe.'}
                </p>
                {mappen.length === 0 && (
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Erste Mappe anlegen</span>
                  </button>
                )}
              </div>
            ) : (
              <div
                className={
                  isPhoneLayout
                    ? 'grid grid-cols-1 gap-3'
                    : 'grid grid-cols-2 lg:grid-cols-3 gap-4'
                }
              >
                {filteredMappen.map((mappe) => (
                  <div
                    key={mappe.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between shadow-xs hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedMappeId(mappe.id)}
                        className="flex items-start gap-3 flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div
                          className="w-11 h-11 rounded-xl flex items-center justify-center text-white shrink-0"
                          style={{ backgroundColor: mappe.color }}
                        >
                          <Folder className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {formatMappeTitle(mappe.ce, mappe.teacher)}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1.5">
                            <span className="truncate">{mappe.subject}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular whitespace-nowrap">
                              {mappe.notes.length}{' '}
                              {mappe.notes.length === 1 ? 'Blatt' : 'Blätter'}
                            </span>
                          </div>
                        </div>
                      </button>

                      {confirmDeleteId === mappe.id ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDeleteMappe(mappe.id)}
                            className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-medium cursor-pointer"
                          >
                            Löschen
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 rounded bg-slate-200 dark:bg-slate-700 text-[11px] cursor-pointer"
                          >
                            Nein
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditModal(mappe)}
                            aria-label="Mappe bearbeiten"
                            title="CE / Lehrer bearbeiten"
                            className="p-2 text-slate-400 hover:text-sky-600 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(mappe.id)}
                            aria-label="Mappe löschen"
                            className="p-2 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedMappeId(mappe.id)}
                      className="mt-4 w-full min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
                    >
                      Mappe öffnen
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          /* Inside Opened Mappe */
          <div className="max-w-3xl mx-auto space-y-5">
            <form
              onSubmit={handleAddNote}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Neue Notiz in „{formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)}“
                </div>
                <button
                  type="button"
                  onClick={() => void openImportModal()}
                  className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>Collegeblock-Blatt oder Scan einheften</span>
                </button>
              </div>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Titel (z.B. Arbeitsblatt 2 / Lernziel)"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <textarea
                rows={3}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Zusammenfassung, Merksätze oder Aufgaben..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 resize-none"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="min-h-[40px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>In Mappe ablegen</span>
                </button>
              </div>
            </form>

            {selectedMappe.notes.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1 rounded-xl">
                  {(
                    [
                      { id: 'all', label: 'Alle' },
                      { id: 'note', label: 'Notizen' },
                      { id: 'collegeblock', label: 'Collegeblock' },
                      { id: 'scan', label: 'Scans' },
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setNoteFilterType(chip.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        noteFilterType === chip.id
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                <div className="relative sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={noteSearchQuery}
                    onChange={(e) => setNoteSearchQuery(e.target.value)}
                    placeholder="Inhalte durchsuchen…"
                    className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>
            )}

            <div className="space-y-3">
              {selectedMappe.notes.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400">
                  Diese Mappe ist noch leer. Lege oben eine Notiz an oder hefte ein
                  Collegeblock-Blatt bzw. einen Scan ein.
                </div>
              ) : filteredNotes.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400">
                  Keine Einträge für den aktuellen Filter gefunden.
                </div>
              ) : (
                filteredNotes.map((n) => {
                  const isEditingThis = editingNoteId === n.id;
                  const mappeLabel = formatMappeTitle(selectedMappe.ce, selectedMappe.teacher);
                  const badgeLabel =
                    n.attachmentType === 'collegeblock'
                      ? `Collegeblock${n.pageNumber ? ` · S. ${n.pageNumber}` : ''}`
                      : n.attachmentType === 'pdf'
                      ? 'PDF'
                      : n.attachmentType === 'doc'
                      ? '.DOC'
                      : n.attachmentType === 'scan'
                      ? 'Scan'
                      : 'Notiz';

                  return (
                    <div
                      key={n.id}
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          {n.imageDataUrl ? (
                            <button
                              type="button"
                              onClick={() => {
                                setPreviewNote(n);
                                setPreviewZoom(1);
                              }}
                              title="Vollbild & Zoom öffnen"
                              className="w-16 h-22 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-white shrink-0 shadow-xs hover:ring-2 hover:ring-violet-500 transition-all cursor-pointer"
                            >
                              <img
                                src={n.imageDataUrl}
                                alt={n.title}
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : (
                            <div className="w-9 h-9 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
                              <FileText className="w-4 h-4" />
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                                  n.attachmentType === 'collegeblock'
                                    ? 'bg-violet-500/12 text-violet-700 dark:text-violet-300'
                                    : n.attachmentType === 'scan'
                                    ? 'bg-teal-500/12 text-teal-700 dark:text-teal-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {badgeLabel}
                              </span>
                              <span className="text-[11px] font-mono-tabular text-slate-400">
                                {new Intl.DateTimeFormat('de-DE').format(new Date(n.createdAt))}
                              </span>
                            </div>

                            {isEditingThis ? (
                              <div className="mt-2 space-y-2">
                                <input
                                  type="text"
                                  value={editNoteTitle}
                                  onChange={(e) => setEditNoteTitle(e.target.value)}
                                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold"
                                />
                                <textarea
                                  rows={2}
                                  value={editNoteContent}
                                  onChange={(e) => setEditNoteContent(e.target.value)}
                                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveEditedNote(n.id)}
                                    className="px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-medium cursor-pointer"
                                  >
                                    Speichern
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingNoteId(null)}
                                    className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs cursor-pointer"
                                  >
                                    Abbrechen
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="text-sm font-semibold text-slate-900 dark:text-white mt-1">
                                  {n.title}
                                </div>
                                {n.content && (
                                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-wrap leading-relaxed">
                                    {n.content}
                                  </p>
                                )}
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNoteId(n.id);
                              setEditNoteTitle(n.title);
                              setEditNoteContent(n.content);
                            }}
                            aria-label="Eintrag bearbeiten"
                            className="p-1.5 text-slate-400 hover:text-sky-600 cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteNote(n.id)}
                            aria-label="Eintrag löschen"
                            className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Quick Action Strip for PDF / Word / Zoom */}
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        {n.imageDataUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewNote(n);
                              setPreviewZoom(1);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ZoomIn className="w-3.5 h-3.5" />
                            <span>Vergrößern</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void exportMappeNoteAsPdf(n, mappeLabel)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </button>
                        {!n.imageDataUrl && (
                          <button
                            type="button"
                            onClick={() => exportMappeNoteAsWord(n, mappeLabel)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>.DOC</span>
                          </button>
                        )}
                        {n.imageDataUrl && (
                          <button
                            type="button"
                            onClick={() => exportDataUrlFile(n.imageDataUrl!, n.title, 'jpg')}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>Bild</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Zoom Lightbox for Stapled Sheets & Scans */}
      {previewNote && previewNote.imageDataUrl && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex flex-col">
          <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-900/90 border-b border-slate-800 text-white shrink-0">
            <div className="min-w-0 truncate text-sm font-semibold">{previewNote.title}</div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="flex items-center bg-slate-800 rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="p-1.5 hover:bg-slate-700 rounded cursor-pointer"
                  aria-label="Verkleinern"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom(1)}
                  className="px-2 text-xs font-mono-tabular cursor-pointer"
                >
                  {Math.round(previewZoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                  className="p-1.5 hover:bg-slate-700 rounded cursor-pointer"
                  aria-label="Vergrößern"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={() =>
                  void exportMappeNoteAsPdf(
                    previewNote,
                    selectedMappe
                      ? formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)
                      : 'Mein Ordner'
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewNote(null)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
                aria-label="Vorschau schließen"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto os-scroll p-4 flex items-start justify-center">
            <img
              src={previewNote.imageDataUrl}
              alt={previewNote.title}
              style={{ width: `${Math.round(760 * previewZoom)}px`, maxWidth: 'none' }}
              className="rounded-xl shadow-2xl bg-white"
            />
          </div>
        </div>
      )}

      {/* Import Collegeblock Page or Scan into Open Mappe Modal */}
      {showImportModal && selectedMappe && (
        <div className="absolute inset-0 z-40 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Blatt / Scan in Mappe heften
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ziel: {formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 flex gap-2">
              <button
                type="button"
                onClick={() => setImportTab('collegeblock')}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  importTab === 'collegeblock'
                    ? 'bg-violet-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <BookMarked className="w-3.5 h-3.5" />
                <span>Collegeblock-Seiten</span>
              </button>
              <button
                type="button"
                onClick={() => setImportTab('scans')}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  importTab === 'scans'
                    ? 'bg-teal-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <ScanLine className="w-3.5 h-3.5" />
                <span>Scanner ({scannedDocs.length})</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto os-scroll p-5 space-y-4">
              {importTab === 'collegeblock' ? (
                loadingImport ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    Collegeblock-Seiten werden geladen...
                  </p>
                ) : notebookPagesByBook.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    Noch keine Collegeblock-Seiten vorhanden.
                  </p>
                ) : (
                  notebookPagesByBook.map(({ notebook, pages }) => (
                    <div key={notebook.id} className="space-y-2">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {notebook.name} ({pages.length} Seiten)
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {pages.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() =>
                              void handleStapleNotebookPageIntoOpenMappe(notebook, p)
                            }
                            className="rounded-xl border border-slate-200 dark:border-slate-800 hover:border-violet-500 p-1.5 text-left transition-colors cursor-pointer"
                          >
                            <div className="aspect-[3/4] w-full rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden mb-1 flex items-center justify-center">
                              {p.thumbnailDataUrl ? (
                                <img
                                  src={p.thumbnailDataUrl}
                                  alt={`Seite ${p.pageNumber}`}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span className="text-[11px] font-mono-tabular text-slate-400">
                                  S. {p.pageNumber}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-semibold truncate">
                              Seite {p.pageNumber}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )
              ) : scannedDocs.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  Noch keine gescannten Arbeitsblätter oder PDF/DOCs vorhanden.
                </p>
              ) : (
                <div className="space-y-2">
                  {scannedDocs.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => void handleStapleScanDocIntoOpenMappe(doc)}
                      className="w-full flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-teal-500 text-left transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {doc.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {doc.subject} · {doc.attachmentType?.toUpperCase() || 'SCAN'}
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-teal-600 text-white text-[11px] font-medium shrink-0">
                        Einheften
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Mappe Modal */}
      {showCreateModal && (
        <div className="absolute inset-0 z-30 bg-slate-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveMappe}
            className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto os-scroll bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {editingMappeId ? 'Mappe bearbeiten' : 'Neue CE-Mappe anlegen'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  setEditingMappeId(null);
                }}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Vorschau: </span>
              <span className="font-semibold text-slate-900 dark:text-white">
                {formatMappeTitle(formCe, formTeacher)}
              </span>
            </div>

            {schedulePresets.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Aus Stundenplan übernehmen (inkl. Lehrer):
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto os-scroll">
                  {schedulePresets.map((preset) => (
                    <button
                      key={`${preset.subject}_${preset.teacher}`}
                      type="button"
                      onClick={() => {
                        setFormCe(preset.ce);
                        setFormSubject(preset.subject);
                        setFormTeacher(preset.teacher);
                        setFormColor(preset.color);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {preset.subject}
                      {preset.teacher ? ` · ${preset.teacher}` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  CE-Bezeichnung
                </label>
                <input
                  type="text"
                  required
                  value={formCe}
                  onChange={(e) => setFormCe(e.target.value)}
                  placeholder="z.B. CE 01 oder CE Anatomie"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Lehrer / Lehrkraft
                </label>
                <input
                  type="text"
                  list="lernos-ordner-teachers"
                  value={formTeacher}
                  onChange={(e) => setFormTeacher(e.target.value)}
                  placeholder="z.B. Hr. Weber (optional)"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                {knownTeachers.length > 0 && (
                  <>
                    <datalist id="lernos-ordner-teachers">
                      {knownTeachers.map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {knownTeachers.slice(0, 6).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setFormTeacher(t)}
                          className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Zugehöriges Fach (für Stundenplan-Abgleich)
                </label>
                <input
                  type="text"
                  value={formSubject}
                  onChange={(e) => setFormSubject(e.target.value)}
                  placeholder="z.B. Mathematik"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Mappen-Farbe ({MAPPE_COLORS.length} Farben + frei wählbar)
                  </label>
                  <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 uppercase">
                    {normalizeHexColor(formColor, MAPPE_COLORS[0])}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {MAPPE_COLORS.map((hex) => {
                    const selected =
                      normalizeHexColor(formColor, MAPPE_COLORS[0]) === hex.toUpperCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Farbe ${hex}`}
                        onClick={() => setFormColor(hex)}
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
                      style={{ backgroundColor: normalizeHexColor(formColor, MAPPE_COLORS[0]) }}
                    />
                    <span>Frei</span>
                    <input
                      type="color"
                      value={normalizeHexColor(formColor, MAPPE_COLORS[0])}
                      onChange={(e) => setFormColor(normalizeHexColor(e.target.value, MAPPE_COLORS[0]))}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  setEditingMappeId(null);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium cursor-pointer"
              >
                {editingMappeId ? 'Speichern' : 'Mappe erstellen'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
