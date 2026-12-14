import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eraser,
  FileText,
  Folder,
  FolderPlus,
  Hand,
  Highlighter,
  Layers,
  Minus,
  Paperclip,
  PenTool,
  Plus,
  Redo2,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  COLLEGEBLOCK_LOGICAL_H,
  COLLEGEBLOCK_LOGICAL_W,
  drawPaperBackground,
  drawStroke,
  renderNotebookPageToDataUrl,
} from '../../lib/collegeblockRenderer';
import { exportDataUrlFile, exportImagesAsPdf } from '../../lib/docExport';
import {
  deleteNotebook,
  deleteNotebookPage,
  getNotebookPages,
  saveMappe,
  saveNotebook,
  saveNotebookPage,
} from '../../lib/storage';
import type {
  MappeNote,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  PaperTone,
  PaperType,
  Stroke,
  StrokePoint,
  ToolType,
} from '../../types/os';

const PEN_COLORS = [
  { name: 'Schwarz', hex: '#0F172A' },
  { name: 'Königsblau', hex: '#1D4ED8' },
  { name: 'Rot', hex: '#DC2626' },
  { name: 'Grün', hex: '#059669' },
  { name: 'Violett', hex: '#7C3AED' },
  { name: 'Orange', hex: '#D97706' },
];

const HIGHLIGHT_COLORS = [
  { name: 'Gelb', hex: '#FACC15' },
  { name: 'Mint', hex: '#34D399' },
  { name: 'Rosa', hex: '#F472B6' },
  { name: 'Hellblau', hex: '#38BDF8' },
];

const PEN_WIDTHS = [
  { label: 'Fein', value: 2.5 },
  { label: 'Mittel', value: 4.5 },
  { label: 'Dick', value: 7.5 },
  { label: 'Breit', value: 12 },
];

interface CollegeblockAppProps {
  notebooks: Notebook[];
  activeNotebookId: string | null;
  mappen: OrdnerMappe[];
  isPhoneLayout: boolean;
  onSelectNotebook: (id: string) => void;
  onNotebooksChanged: () => Promise<void>;
  onMappenChanged: () => Promise<void>;
  onCloudSyncMappe?: (mappe: OrdnerMappe) => Promise<void>;
  onOpenOrdner?: () => void;
}

function formatGermanToday(): string {
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date());
}

function pointNearStroke(pt: StrokePoint, stroke: Stroke, threshold = 24): boolean {
  const pts = stroke.points;
  const hitDist = Math.max(threshold, stroke.width * 0.8 + 14);
  if (stroke.tool === 'line' && pts.length >= 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(pt.x - a.x, pt.y - a.y) <= hitDist;
    const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
    const projX = a.x + t * dx;
    const projY = a.y + t * dy;
    return Math.hypot(pt.x - projX, pt.y - projY) <= hitDist;
  }

  for (let i = 0; i < pts.length; i++) {
    if (Math.hypot(pt.x - pts[i].x, pt.y - pts[i].y) <= hitDist) {
      return true;
    }
  }
  return false;
}

export const CollegeblockApp: React.FC<CollegeblockAppProps> = ({
  notebooks,
  activeNotebookId,
  mappen,
  isPhoneLayout,
  onSelectNotebook,
  onNotebooksChanged,
  onMappenChanged,
  onCloudSyncMappe,
  onOpenOrdner,
}) => {
  const activeNotebook = notebooks.find((n) => n.id === activeNotebookId) ?? notebooks[0] ?? null;

  const [pages, setPages] = useState<NotebookPage[]>([]);
  const [currentPageIdx, setCurrentPageIdx] = useState<number>(0);

  // Tool states
  const [tool, setTool] = useState<ToolType>('pen');
  const [penColor, setPenColor] = useState<string>('#0F172A');
  const [highlightColor, setHighlightColor] = useState<string>('#FACC15');
  const [penWidth, setPenWidth] = useState<number>(4.5);
  const [stylusOnly, setStylusOnly] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
  const [baseSheetWidth, setBaseSheetWidth] = useState<number>(760);

  const [redoStack, setRedoStack] = useState<Stroke[][]>([]);
  const [undoStack, setUndoStack] = useState<Stroke[][]>([]);

  const [showNotebooksDrawer, setShowNotebooksDrawer] = useState(false);
  const [showPagesDrawer, setShowPagesDrawer] = useState(false);
  const [showPaperMenu, setShowPaperMenu] = useState(false);
  const [showWidthPopover, setShowWidthPopover] = useState(false);
  const [newNotebookName, setNewNotebookName] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  // Staple ("In Mappe heften") modal state
  const [showStapleModal, setShowStapleModal] = useState(false);
  const [stapleMappeId, setStapleMappeId] = useState<string>('');
  const [stapleScope, setStapleScope] = useState<'current' | 'all'>('current');
  const [stapleTitle, setStapleTitle] = useState('');
  const [stapleNoteText, setStapleNoteText] = useState('');
  const [stapleBusy, setStapleBusy] = useState(false);
  const [createInlineMappe, setCreateInlineMappe] = useState(false);
  const [inlineCe, setInlineCe] = useState('CE ');
  const [inlineTeacher, setInlineTeacher] = useState('');
  const [stapleToast, setStapleToast] = useState<{ label: string } | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isDrawingRef = useRef(false);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const eraseSnapshotRef = useRef<Stroke[] | null>(null);
  const erasedAnyRef = useRef(false);
  const panStartRef = useRef<{
    x: number;
    y: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const headerDirtyRef = useRef(false);
  const pagesRef = useRef<NotebookPage[]>(pages);
  const currentPageIdxRef = useRef<number>(currentPageIdx);
  const undoActionRef = useRef<() => Promise<void>>(async () => {});
  const redoActionRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  useEffect(() => {
    currentPageIdxRef.current = currentPageIdx;
  }, [currentPageIdx]);

  const currentPage: NotebookPage | null = pages[currentPageIdx] ?? null;

  // Measure available width so 100% fits device comfortably
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const measure = () => {
      const padding = isPhoneLayout ? 16 : 40;
      const available = Math.max(280, el.clientWidth - padding);
      setBaseSheetWidth(Math.min(780, available));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [isPhoneLayout]);

  // Ctrl+Wheel / Trackpad pinch zoom
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      setZoom((prev) => Math.min(2.5, Math.max(0.5, Number((prev + delta).toFixed(2)))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Load pages when activeNotebook changes
  useEffect(() => {
    if (!activeNotebook) return;
    let cancelled = false;
    const load = async () => {
      let loaded = await getNotebookPages(activeNotebook.id);
      if (loaded.length === 0) {
        const starterPage: NotebookPage = {
          id: `page_${Date.now()}`,
          notebookId: activeNotebook.id,
          pageNumber: 1,
          title: activeNotebook.name,
          dateLabel: formatGermanToday(),
          paperType: 'liniert',
          paperTone: 'weiss',
          strokes: [],
          updatedAt: Date.now(),
        };
        await saveNotebookPage(starterPage);
        loaded = [starterPage];
        await onNotebooksChanged();
      }
      if (!cancelled) {
        headerDirtyRef.current = false;
        setPages(loaded);
        setCurrentPageIdx(loaded.length - 1);
        setUndoStack([]);
        setRedoStack([]);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeNotebook?.id]);

  useEffect(() => {
    strokesRef.current = currentPage?.strokes ?? [];
  }, [currentPage?.id, currentPage?.strokes]);

  const renderCanvas = useCallback(
    (overrideStrokes?: Stroke[], previewStroke?: Stroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas || !currentPage) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const strokesToDraw = overrideStrokes ?? currentPage.strokes;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      drawPaperBackground(ctx, currentPage.paperType, currentPage.paperTone);

      for (const s of strokesToDraw) {
        if (s.tool === 'highlighter') drawStroke(ctx, s);
      }
      if (previewStroke && previewStroke.tool === 'highlighter') {
        drawStroke(ctx, previewStroke);
      }

      for (const s of strokesToDraw) {
        if (s.tool !== 'highlighter') drawStroke(ctx, s);
      }
      if (previewStroke && previewStroke.tool !== 'highlighter') {
        drawStroke(ctx, previewStroke);
      }

      ctx.restore();
    },
    [currentPage?.id, currentPage?.paperType, currentPage?.paperTone, currentPage?.strokes]
  );

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas]);

  const generateThumbnailDataUrl = (): string | undefined => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const thumb = document.createElement('canvas');
    thumb.width = 240;
    thumb.height = 320;
    const tCtx = thumb.getContext('2d');
    if (!tCtx) return undefined;
    tCtx.drawImage(canvas, 0, 0, 240, 320);
    return thumb.toDataURL('image/jpeg', 0.72);
  };

  const persistCurrentPage = useCallback(
    async (updatedPage: NotebookPage) => {
      headerDirtyRef.current = false;
      setPages((prev) => prev.map((p) => (p.id === updatedPage.id ? updatedPage : p)));
      await saveNotebookPage(updatedPage);
      await onNotebooksChanged();
    },
    [onNotebooksChanged]
  );

  const flushHeaderIfDirty = useCallback(async () => {
    const latest = pagesRef.current[currentPageIdxRef.current];
    if (!headerDirtyRef.current || !latest) return latest ?? null;
    const updated: NotebookPage = {
      ...latest,
      thumbnailDataUrl: generateThumbnailDataUrl() ?? latest.thumbnailDataUrl,
      updatedAt: Date.now(),
    };
    await persistCurrentPage(updated);
    return updated;
  }, [persistCurrentPage]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * COLLEGEBLOCK_LOGICAL_W;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * COLLEGEBLOCK_LOGICAL_H;
    return {
      x: Math.max(0, Math.min(COLLEGEBLOCK_LOGICAL_W, x)),
      y: Math.max(0, Math.min(COLLEGEBLOCK_LOGICAL_H, y)),
      p: e.pointerType === 'pen' ? e.pressure : undefined,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!currentPage) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    // Palm / finger rejection when Stylus-Only mode is enabled
    if (stylusOnly && e.pointerType === 'touch') {
      return;
    }

    // Pan / Hand tool: drag to scroll container
    if (tool === 'pan') {
      const scroller = scrollContainerRef.current;
      if (!scroller) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        scrollLeft: scroller.scrollLeft,
        scrollTop: scroller.scrollTop,
      };
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    isDrawingRef.current = true;

    if (tool === 'eraser') {
      const before = strokesRef.current;
      eraseSnapshotRef.current = before;
      const filtered = before.filter((s) => !pointNearStroke(pt, s));
      if (filtered.length !== before.length) {
        erasedAnyRef.current = true;
        strokesRef.current = filtered;
        renderCanvas(filtered);
      } else {
        erasedAnyRef.current = false;
      }
      return;
    }

    const newStroke: Stroke = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: tool === 'highlighter' ? 'highlighter' : tool === 'line' ? 'line' : 'pen',
      color: tool === 'highlighter' ? highlightColor : penColor,
      width: tool === 'highlighter' ? 28 : penWidth,
      points: [pt],
    };

    activeStrokeRef.current = newStroke;
    renderCanvas(strokesRef.current, newStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === 'pan' && panStartRef.current) {
      const scroller = scrollContainerRef.current;
      if (!scroller) return;
      scroller.scrollLeft = panStartRef.current.scrollLeft - (e.clientX - panStartRef.current.x);
      scroller.scrollTop = panStartRef.current.scrollTop - (e.clientY - panStartRef.current.y);
      return;
    }

    if (!isDrawingRef.current || !currentPage) return;
    if (stylusOnly && e.pointerType === 'touch') return;

    const pt = getCanvasPoint(e);

    if (tool === 'eraser') {
      const before = strokesRef.current;
      const filtered = before.filter((s) => !pointNearStroke(pt, s));
      if (filtered.length !== before.length) {
        erasedAnyRef.current = true;
        strokesRef.current = filtered;
        renderCanvas(filtered);
      }
      return;
    }

    const active = activeStrokeRef.current;
    if (!active) return;

    if (active.tool === 'line') {
      active.points = [active.points[0], pt];
    } else {
      const last = active.points[active.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.8) {
        active.points.push(pt);
      }
    }

    renderCanvas(strokesRef.current, active);
  };

  const finishStroke = async () => {
    if (panStartRef.current) {
      panStartRef.current = null;
      return;
    }
    if (!isDrawingRef.current || !currentPage) return;
    isDrawingRef.current = false;

    if (tool === 'eraser') {
      const snapshot = eraseSnapshotRef.current;
      const erased = erasedAnyRef.current;
      eraseSnapshotRef.current = null;
      erasedAnyRef.current = false;
      if (erased && snapshot) {
        setUndoStack((u) => [...u.slice(-24), snapshot]);
        setRedoStack([]);
        const thumb = generateThumbnailDataUrl();
        await persistCurrentPage({
          ...currentPage,
          strokes: strokesRef.current,
          thumbnailDataUrl: thumb,
          updatedAt: Date.now(),
        });
      }
      return;
    }

    const active = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (!active) return;

    const prevStrokes = currentPage.strokes;
    const nextStrokes = [...prevStrokes, active];
    setUndoStack((u) => [...u.slice(-24), prevStrokes]);
    setRedoStack([]);
    strokesRef.current = nextStrokes;
    renderCanvas(nextStrokes, null);

    const thumb = generateThumbnailDataUrl();
    await persistCurrentPage({
      ...currentPage,
      strokes: nextStrokes,
      thumbnailDataUrl: thumb,
      updatedAt: Date.now(),
    });
  };

  const handleUndo = async () => {
    if (!currentPage || undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, currentPage.strokes]);
    strokesRef.current = previous;
    renderCanvas(previous);
    const thumb = generateThumbnailDataUrl();
    await persistCurrentPage({
      ...currentPage,
      strokes: previous,
      thumbnailDataUrl: thumb,
      updatedAt: Date.now(),
    });
  };

  const handleRedo = async () => {
    if (!currentPage || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, currentPage.strokes]);
    strokesRef.current = next;
    renderCanvas(next);
    const thumb = generateThumbnailDataUrl();
    await persistCurrentPage({
      ...currentPage,
      strokes: next,
      thumbnailDataUrl: thumb,
      updatedAt: Date.now(),
    });
  };

  const handleClearPage = async () => {
    if (!currentPage) return;
    setUndoStack((u) => [...u.slice(-24), currentPage.strokes]);
    setRedoStack([]);
    strokesRef.current = [];
    renderCanvas([]);
    setConfirmClear(false);
    const thumb = generateThumbnailDataUrl();
    await persistCurrentPage({
      ...currentPage,
      strokes: [],
      thumbnailDataUrl: thumb,
      updatedAt: Date.now(),
    });
  };

  const goToPageIdx = async (targetIdx: number) => {
    if (targetIdx < 0 || targetIdx >= pages.length || targetIdx === currentPageIdx) return;
    await flushHeaderIfDirty();
    setCurrentPageIdx(targetIdx);
    setUndoStack([]);
    setRedoStack([]);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  };

  const handleAddPage = async () => {
    if (!activeNotebook) return;
    await flushHeaderIfDirty();
    const maxNum = pages.reduce((acc, p) => Math.max(acc, p.pageNumber), 0);
    const newPage: NotebookPage = {
      id: `page_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      notebookId: activeNotebook.id,
      pageNumber: maxNum + 1,
      title: currentPage?.title || activeNotebook.name,
      dateLabel: formatGermanToday(),
      paperType: currentPage?.paperType ?? 'liniert',
      paperTone: currentPage?.paperTone ?? 'weiss',
      strokes: [],
      updatedAt: Date.now(),
    };
    await saveNotebookPage(newPage);
    setPages((prev) => [...prev, newPage]);
    setCurrentPageIdx(pages.length);
    setUndoStack([]);
    setRedoStack([]);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    await onNotebooksChanged();
  };

  useEffect(() => {
    undoActionRef.current = handleUndo;
    redoActionRef.current = handleRedo;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        void undoActionRef.current();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        void redoActionRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleDuplicatePage = async (sourceIdx: number) => {
    if (!activeNotebook) return;
    await flushHeaderIfDirty();
    const src = pagesRef.current[sourceIdx];
    if (!src) return;
    const clone: NotebookPage = {
      ...src,
      id: `page_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      pageNumber: src.pageNumber + 1,
      title: src.title ? `${src.title} (Kopie)` : 'Kopie',
      strokes: src.strokes.map((s) => ({
        ...s,
        id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        points: s.points.map((pt) => ({ ...pt })),
      })),
      updatedAt: Date.now(),
    };
    const nextPages = [
      ...pagesRef.current.slice(0, sourceIdx + 1),
      clone,
      ...pagesRef.current.slice(sourceIdx + 1),
    ].map((p, idx) => ({ ...p, pageNumber: idx + 1 }));
    await Promise.all(nextPages.map((p) => saveNotebookPage(p)));
    setPages(nextPages);
    setCurrentPageIdx(sourceIdx + 1);
    setUndoStack([]);
    setRedoStack([]);
    await onNotebooksChanged();
  };

  const handleDeletePage = async (pageId: string) => {
    if (pages.length <= 1) return;
    await deleteNotebookPage(pageId);
    const nextPages = pages
      .filter((p) => p.id !== pageId)
      .map((p, idx) => ({ ...p, pageNumber: idx + 1 }));
    await Promise.all(nextPages.map((p) => saveNotebookPage(p)));
    setPages(nextPages);
    setCurrentPageIdx((prevIdx) => Math.max(0, Math.min(prevIdx, nextPages.length - 1)));
    setUndoStack([]);
    setRedoStack([]);
    await onNotebooksChanged();
  };

  const handleCreateNotebook = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newNotebookName.trim();
    if (!trimmed) return;
    await flushHeaderIfDirty();
    const nb: Notebook = {
      id: `nb_${Date.now()}`,
      name: trimmed,
      color: '#0284C7',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveNotebook(nb);
    setNewNotebookName('');
    await onNotebooksChanged();
    onSelectNotebook(nb.id);
    setShowNotebooksDrawer(false);
  };

  const handleDeleteNotebook = async (id: string) => {
    if (notebooks.length <= 1) return;
    await deleteNotebook(id);
    await onNotebooksChanged();
    const remaining = notebooks.filter((n) => n.id !== id);
    if (remaining[0]) onSelectNotebook(remaining[0].id);
  };

  const handleExportPng = async () => {
    if (!currentPage) return;
    const saved = await flushHeaderIfDirty();
    const target = saved ?? currentPage;
    const dataUrl = renderNotebookPageToDataUrl(target, { mimeType: 'image/png', scale: 1 });
    if (!dataUrl) return;
    exportDataUrlFile(
      dataUrl,
      `${target.title || activeNotebook?.name || 'Collegeblock'}_S${target.pageNumber}`,
      'png'
    );
  };

  const handleExportPdf = async (scope: 'current' | 'all') => {
    if (!currentPage) return;
    setExportingPdf(true);
    try {
      const saved = await flushHeaderIfDirty();
      const targetPage = saved ?? currentPage;
      const list = scope === 'all' ? pages.map((p) => (p.id === targetPage.id ? targetPage : p)) : [targetPage];
      const imgs = list
        .map((p) => renderNotebookPageToDataUrl(p, { mimeType: 'image/jpeg', quality: 0.9, scale: 1 }))
        .filter(Boolean);
      const baseName =
        scope === 'all'
          ? `${activeNotebook?.name || targetPage.title || 'Collegeblock'}_Komplett`
          : `${targetPage.title || activeNotebook?.name || 'Collegeblock'}_S${targetPage.pageNumber}`;
      await exportImagesAsPdf(imgs, baseName);
    } finally {
      setExportingPdf(false);
    }
  };

  // Sort Mappen so matching subject/CE appears first
  const sortedMappenForStaple = useMemo(() => {
    const nbName = (activeNotebook?.name || currentPage?.title || '').toLowerCase();
    return [...mappen].sort((a, b) => {
      const aMatch =
        nbName &&
        (nbName.includes(a.subject.toLowerCase()) ||
          nbName.includes(a.ce.toLowerCase()) ||
          a.subject.toLowerCase().includes(nbName));
      const bMatch =
        nbName &&
        (nbName.includes(b.subject.toLowerCase()) ||
          nbName.includes(b.ce.toLowerCase()) ||
          b.subject.toLowerCase().includes(nbName));
      if (aMatch && !bMatch) return -1;
      if (!aMatch && bMatch) return 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [mappen, activeNotebook?.name, currentPage?.title]);

  const openStapleModal = async () => {
    if (!currentPage) return;
    await flushHeaderIfDirty();
    setStapleScope('current');
    setStapleTitle(`${currentPage.title || activeNotebook?.name || 'Mitschrift'} · Seite ${currentPage.pageNumber}`);
    setStapleNoteText('');
    setCreateInlineMappe(mappen.length === 0);
    setInlineCe(`CE ${activeNotebook?.name || currentPage.title || 'Notizen'}`);
    setInlineTeacher('');
    setStapleMappeId(sortedMappenForStaple[0]?.id ?? '');
    setShowStapleModal(true);
  };

  const handleConfirmStaple = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPage) return;
    setStapleBusy(true);
    try {
      const saved = await flushHeaderIfDirty();
      const refreshedPage = saved ?? currentPage;

      let targetMappe: OrdnerMappe | undefined = mappen.find((m) => m.id === stapleMappeId);

      if (createInlineMappe || !targetMappe) {
        const cleanCe = inlineCe.trim() || 'CE';
        const cleanTeacher = inlineTeacher.trim() || 'Ohne Lehrkraft';
        const newMappe: OrdnerMappe = {
          id: `mappe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ce: cleanCe,
          subject: activeNotebook?.name || cleanCe,
          teacher: cleanTeacher,
          color: activeNotebook?.color || '#0284C7',
          notes: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        targetMappe = newMappe;
      }

      const pagesToStaple =
        stapleScope === 'all'
          ? pages.map((p) => (p.id === refreshedPage.id ? refreshedPage : p))
          : [refreshedPage];

      const newNotes: MappeNote[] = pagesToStaple.map((p, idx) => {
        const imageDataUrl = renderNotebookPageToDataUrl(p, {
          mimeType: 'image/jpeg',
          quality: 0.84,
          scale: 0.85,
        });
        const customTitle =
          pagesToStaple.length === 1
            ? stapleTitle.trim() || `${p.title || activeNotebook?.name || 'Seite'} · S. ${p.pageNumber}`
            : `${stapleTitle.trim() || activeNotebook?.name || 'Collegeblock'} · S. ${p.pageNumber}`;
        const metaLine = `${activeNotebook?.name || p.title || 'Collegeblock'} · Seite ${p.pageNumber} · ${p.dateLabel}`;
        const noteText =
          idx === 0 && stapleNoteText.trim()
            ? `${stapleNoteText.trim()}\n\n${metaLine}`
            : metaLine;

        return {
          id: `note_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
          title: customTitle,
          content: noteText,
          imageDataUrl,
          attachmentType: 'collegeblock',
          notebookName: activeNotebook?.name || p.title || 'Collegeblock',
          pageNumber: p.pageNumber,
          createdAt: Date.now() + idx,
        };
      });

      const updatedMappe: OrdnerMappe = {
        ...targetMappe,
        notes: [...newNotes.reverse(), ...targetMappe.notes],
        updatedAt: Date.now(),
      };

      await saveMappe(updatedMappe);
      if (onCloudSyncMappe) {
        void onCloudSyncMappe(updatedMappe);
      }
      await onMappenChanged();

      setShowStapleModal(false);
      setStapleToast({
        label: `${pagesToStaple.length === 1 ? 'Seite' : `${pagesToStaple.length} Seiten`} in „${targetMappe.ce} - ${targetMappe.teacher}“ geheftet`,
      });
      window.setTimeout(() => setStapleToast(null), 5000);
    } finally {
      setStapleBusy(false);
    }
  };

  const activeColors = tool === 'highlighter' ? HIGHLIGHT_COLORS : PEN_COLORS;
  const currentColor = tool === 'highlighter' ? highlightColor : penColor;
  const zoomedPxWidth = Math.round(baseSheetWidth * zoom);

  return (
    <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative overflow-hidden">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 sm:px-3 py-2 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shrink-0 z-20">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setShowNotebooksDrawer((v) => !v)}
            className="min-h-[38px] px-2.5 sm:px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookMarked className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="truncate max-w-[100px] sm:max-w-[170px]">
              {activeNotebook?.name || 'Collegeblock'}
            </span>
          </button>

          {/* Zoom Controls */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-lg p-0.5 shrink-0">
            <button
              type="button"
              disabled={zoom <= 0.5}
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              aria-label="Verkleinern"
              title="Herauszoomen"
              className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              title="Zoom auf 100% zurücksetzen"
              className="px-1.5 text-[11px] font-mono-tabular font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= 2.5}
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
              aria-label="Vergrößern"
              title="Hineinzoomen"
              className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Stylus-Only Palm Rejection Toggle */}
          <button
            type="button"
            onClick={() => setStylusOnly((v) => !v)}
            title={
              stylusOnly
                ? 'Nur Stift aktiv (Finger scrollt / Handballen-Schutz)'
                : 'Mit Finger oder Stift schreiben'
            }
            className={`min-h-[38px] px-2.5 flex items-center gap-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              stylusOnly
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{stylusOnly ? 'Nur Stift' : 'Stift+Finger'}</span>
          </button>

          {/* Undo / Redo */}
          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            aria-label="Rückgängig"
            title="Rückgängig"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <Undo2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            aria-label="Wiederholen"
            title="Wiederholen"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <Redo2 className="w-4 h-4" />
          </button>

          {/* In Mappe heften */}
          <button
            type="button"
            onClick={() => void openStapleModal()}
            title="Aktuelle Seite oder Block in Mein Ordner heften"
            className="min-h-[38px] px-2.5 sm:px-3 flex items-center gap-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <Paperclip className="w-3.5 h-3.5" />
            <span>{isPhoneLayout ? 'In Mappe' : 'In Mappe heften'}</span>
          </button>

          {/* Paper / Export Menu */}
          <button
            type="button"
            onClick={() => setShowPaperMenu((v) => !v)}
            aria-label="Papierformat und Export"
            title="Papier, Export & Seite leeren"
            className={`min-h-[38px] px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              showPaperMenu
                ? 'bg-sky-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            {!isPhoneLayout && <span>Papier</span>}
          </button>
        </div>
      </div>

      {/* Staple confirmation toast */}
      {stapleToast && (
        <div className="px-4 py-2 bg-emerald-600 text-white text-xs font-medium flex items-center justify-between gap-3 shrink-0 z-20">
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-4 h-4 shrink-0" />
            <span className="truncate">{stapleToast.label}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenOrdner && (
              <button
                type="button"
                onClick={() => {
                  setStapleToast(null);
                  onOpenOrdner();
                }}
                className="px-2.5 py-1 rounded-md bg-white text-emerald-700 font-semibold text-[11px] cursor-pointer"
              >
                Im Ordner öffnen
              </button>
            )}
            <button
              type="button"
              onClick={() => setStapleToast(null)}
              className="p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Paper Style, Export & Clear Options Popover */}
      {showPaperMenu && currentPage && (
        <div className="px-3 sm:px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0 z-10">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
              {(['liniert', 'kariert', 'punktiert', 'blanko'] as PaperType[]).map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => persistCurrentPage({ ...currentPage, paperType: pt })}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                    currentPage.paperType === pt
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  {pt}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => persistCurrentPage({ ...currentPage, paperTone: 'weiss' })}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  currentPage.paperTone === 'weiss'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Reinweiß
              </button>
              <button
                type="button"
                onClick={() => persistCurrentPage({ ...currentPage, paperTone: 'creme' })}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  currentPage.paperTone === 'creme'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Creme
              </button>
            </div>
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
              {[0.5, 1, 1.5].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setZoom(preset)}
                  className={`px-2 py-1.5 rounded-md text-xs font-mono-tabular font-medium transition-colors cursor-pointer ${
                    Math.abs(zoom - preset) < 0.01
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {Math.round(preset * 100)}%
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void handleDuplicatePage(currentPageIdx);
                setShowPaperMenu(false);
              }}
              className="min-h-[36px] px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Seite duplizieren</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportPng()}
              className="min-h-[36px] px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Seite als PNG</span>
            </button>

            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleExportPdf('current')}
              className="min-h-[36px] px-3 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Seite als PDF</span>
            </button>

            {pages.length > 1 && (
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => void handleExportPdf('all')}
                className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Block-PDF ({pages.length} S.)</span>
              </button>
            )}

            {confirmClear ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleClearPage}
                  className="min-h-[36px] px-3 rounded-lg bg-rose-600 text-white text-xs font-medium cursor-pointer"
                >
                  Wirklich leeren
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs cursor-pointer"
                >
                  Abbrechen
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="min-h-[36px] px-3 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Seite leeren</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Writing Canvas Area (Zoomable & Scrollable) */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto os-scroll p-2 sm:p-5 relative"
      >
        {currentPage && (
          <div className="min-w-full flex justify-center items-start">
            <div
              style={{ width: `${zoomedPxWidth}px`, minWidth: `${zoomedPxWidth}px` }}
              className="relative rounded-xl shadow-md border border-slate-200 dark:border-slate-800 overflow-hidden bg-white transition-[width] duration-75"
            >
              {/* Editable Collegeblock Header Overlay */}
              <div className="absolute top-0 left-0 right-0 h-[7.6%] px-[13%] sm:px-[14%] flex items-end pb-1.5 justify-between gap-3 pointer-events-none z-10">
                <input
                  type="text"
                  value={currentPage.title}
                  onChange={(e) => {
                    const val = e.target.value;
                    headerDirtyRef.current = true;
                    setPages((prev) =>
                      prev.map((p) => (p.id === currentPage.id ? { ...p, title: val } : p))
                    );
                  }}
                  onBlur={() => void flushHeaderIfDirty()}
                  placeholder="Thema / Fach..."
                  className="pointer-events-auto bg-transparent text-slate-800 font-display font-semibold text-xs sm:text-base focus:outline-none border-b border-transparent focus:border-sky-500 w-2/3 truncate"
                />
                <input
                  type="text"
                  value={currentPage.dateLabel}
                  onChange={(e) => {
                    const val = e.target.value;
                    headerDirtyRef.current = true;
                    setPages((prev) =>
                      prev.map((p) => (p.id === currentPage.id ? { ...p, dateLabel: val } : p))
                    );
                  }}
                  onBlur={() => void flushHeaderIfDirty()}
                  aria-label="Datum"
                  className="pointer-events-auto bg-transparent text-slate-500 font-mono-tabular text-[11px] sm:text-xs text-right focus:outline-none border-b border-transparent focus:border-sky-500 w-24 sm:w-28"
                />
              </div>

              <canvas
                ref={canvasRef}
                width={COLLEGEBLOCK_LOGICAL_W}
                height={COLLEGEBLOCK_LOGICAL_H}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
                style={{
                  touchAction: tool === 'pan' || stylusOnly ? 'pan-x pan-y' : 'none',
                }}
                className={`w-full h-auto block no-select-touch ${
                  tool === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
                }`}
              />
            </div>
          </div>
        )}

        {/* Notebooks Drawer */}
        {showNotebooksDrawer && (
          <div className="fixed sm:absolute inset-y-0 left-0 w-72 sm:w-80 max-w-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-r border-slate-200 dark:border-slate-800 z-30 flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <span className="text-sm font-semibold">Meine Collegeblöcke</span>
              <button
                type="button"
                onClick={() => setShowNotebooksDrawer(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleCreateNotebook}
              className="p-3 border-b border-slate-200 dark:border-slate-800 flex gap-2"
            >
              <input
                type="text"
                value={newNotebookName}
                onChange={(e) => setNewNotebookName(e.target.value)}
                placeholder="Neues Fach (z.B. Biologie)"
                className="flex-1 min-w-0 h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <button
                type="submit"
                className="h-10 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </form>

            <div className="flex-1 overflow-y-auto os-scroll p-3 space-y-2">
              {notebooks.map((nb) => {
                const isSelected = nb.id === activeNotebook?.id;
                return (
                  <div
                    key={nb.id}
                    className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                      isSelected
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        await flushHeaderIfDirty();
                        onSelectNotebook(nb.id);
                        setShowNotebooksDrawer(false);
                      }}
                      className="flex-1 min-w-0 text-left text-sm font-medium truncate cursor-pointer"
                    >
                      {nb.name}
                    </button>
                    {notebooks.length > 1 && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteNotebook(nb.id)}
                        aria-label="Block löschen"
                        className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Pages Overview Drawer */}
        {showPagesDrawer && (
          <div className="fixed sm:absolute inset-y-0 right-0 w-72 sm:w-80 max-w-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-l border-slate-200 dark:border-slate-800 z-30 flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <span className="text-sm font-semibold">Seiten ({pages.length})</span>
              <button
                type="button"
                onClick={() => setShowPagesDrawer(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  void handleAddPage();
                  setShowPagesDrawer(false);
                }}
                className="w-full min-h-[40px] px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Nächste neue Seite anlegen</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto os-scroll p-3 grid grid-cols-2 gap-2.5 content-start">
              {pages.map((p, idx) => {
                const isActive = idx === currentPageIdx;
                return (
                  <div
                    key={p.id}
                    className={`rounded-xl border p-1.5 flex flex-col transition-colors ${
                      isActive
                        ? 'border-sky-600 bg-sky-50/70 dark:bg-sky-950/40 ring-2 ring-sky-500/25'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        void goToPageIdx(idx);
                        if (isPhoneLayout) setShowPagesDrawer(false);
                      }}
                      className="text-left cursor-pointer"
                    >
                      <div className="aspect-[3/4] w-full rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden mb-1.5 flex items-center justify-center border border-slate-200/70 dark:border-slate-700">
                        {p.thumbnailDataUrl ? (
                          <img
                            src={p.thumbnailDataUrl}
                            alt={`Seite ${p.pageNumber}`}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-xs font-mono-tabular text-slate-400">
                            S. {p.pageNumber}
                          </span>
                        )}
                      </div>
                    </button>
                    <div className="flex items-center justify-between gap-1 px-0.5">
                      <span className="text-[11px] font-mono-tabular font-semibold truncate">
                        Seite {p.pageNumber}
                      </span>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDuplicatePage(idx)}
                          aria-label={`Seite ${p.pageNumber} duplizieren`}
                          title="Seite duplizieren"
                          className="p-1 text-slate-400 hover:text-sky-600 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        {pages.length > 1 && (
                          <button
                            type="button"
                            onClick={() => void handleDeletePage(p.id)}
                            aria-label={`Seite ${p.pageNumber} löschen`}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Pen Dock & Page Controls */}
      <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-2.5 py-2 shrink-0 z-20">
        <div className="flex flex-wrap items-center justify-between gap-2 max-w-5xl mx-auto">
          {/* Drawing & Pan Tools */}
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setTool('pen')}
              title="Stift"
              className={`min-h-[38px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                tool === 'pen'
                  ? 'bg-white dark:bg-slate-700 text-sky-600 dark:text-sky-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <PenTool className="w-4 h-4" />
              {!isPhoneLayout && <span>Stift</span>}
            </button>

            <button
              type="button"
              onClick={() => setTool('highlighter')}
              title="Textmarker"
              className={`min-h-[38px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                tool === 'highlighter'
                  ? 'bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Highlighter className="w-4 h-4" />
              {!isPhoneLayout && <span>Marker</span>}
            </button>

            <button
              type="button"
              onClick={() => setTool('line')}
              title="Gerade Linie"
              className={`min-h-[38px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                tool === 'line'
                  ? 'bg-white dark:bg-slate-700 text-sky-600 dark:text-sky-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Minus className="w-4 h-4 -rotate-45" />
              {!isPhoneLayout && <span>Linie</span>}
            </button>

            <button
              type="button"
              onClick={() => setTool('eraser')}
              title="Radierer"
              className={`min-h-[38px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                tool === 'eraser'
                  ? 'bg-white dark:bg-slate-700 text-rose-600 dark:text-rose-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Eraser className="w-4 h-4" />
              {!isPhoneLayout && <span>Radierer</span>}
            </button>

            <button
              type="button"
              onClick={() => setTool('pan')}
              title="Blatt verschieben (wenn gezoomt)"
              className={`min-h-[38px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                tool === 'pan'
                  ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Hand className="w-4 h-4" />
              {!isPhoneLayout && <span>Bewegen</span>}
            </button>
          </div>

          {/* Colors & Stroke Width */}
          {tool !== 'eraser' && tool !== 'pan' && (
            <div className="flex items-center gap-2 relative">
              <div className="flex items-center gap-1.5">
                {activeColors.map((c) => {
                  const selected = currentColor === c.hex;
                  return (
                    <button
                      key={c.hex}
                      type="button"
                      title={c.name}
                      aria-label={`Farbe ${c.name}`}
                      onClick={() => {
                        if (tool === 'highlighter') setHighlightColor(c.hex);
                        else setPenColor(c.hex);
                      }}
                      className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full border-2 transition-transform cursor-pointer ${
                        selected
                          ? 'scale-110 border-sky-500 ring-2 ring-sky-500/30'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  );
                })}
              </div>

              {tool !== 'highlighter' && (
                <>
                  <div className="hidden sm:flex items-center gap-1 pl-2 border-l border-slate-200 dark:border-slate-700">
                    {PEN_WIDTHS.map((w) => (
                      <button
                        key={w.value}
                        type="button"
                        title={w.label}
                        onClick={() => setPenWidth(w.value)}
                        className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                          penWidth === w.value
                            ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className="rounded-full bg-current block"
                          style={{
                            width: Math.max(4, w.value * 1.4),
                            height: Math.max(4, w.value * 1.4),
                          }}
                        />
                      </button>
                    ))}
                  </div>

                  {/* Mobile stroke width trigger */}
                  <div className="sm:hidden relative pl-1.5 border-l border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setShowWidthPopover((v) => !v)}
                      title="Strichstärke"
                      className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center cursor-pointer"
                    >
                      <span
                        className="rounded-full bg-current block"
                        style={{
                          width: Math.max(4, penWidth * 1.4),
                          height: Math.max(4, penWidth * 1.4),
                        }}
                      />
                    </button>
                    {showWidthPopover && (
                      <div className="absolute bottom-11 right-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-1.5 flex items-center gap-1 z-30">
                        {PEN_WIDTHS.map((w) => (
                          <button
                            key={w.value}
                            type="button"
                            onClick={() => {
                              setPenWidth(w.value);
                              setShowWidthPopover(false);
                            }}
                            className={`w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer ${
                              penWidth === w.value
                                ? 'bg-sky-500/15 text-sky-600'
                                : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <span
                              className="rounded-full bg-current block"
                              style={{
                                width: Math.max(4, w.value * 1.4),
                                height: Math.max(4, w.value * 1.4),
                              }}
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Page Flip, Pages Drawer & Nächste Seite */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={currentPageIdx <= 0}
              onClick={() => void goToPageIdx(currentPageIdx - 1)}
              aria-label="Vorherige Seite"
              className="min-h-[38px] min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowPagesDrawer((v) => !v)}
              title="Seitenübersicht öffnen"
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-mono-tabular flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                showPagesDrawer
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>
                {currentPageIdx + 1} / {pages.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (currentPageIdx < pages.length - 1) {
                  void goToPageIdx(currentPageIdx + 1);
                } else {
                  void handleAddPage();
                }
              }}
              aria-label={
                currentPageIdx < pages.length - 1
                  ? 'Nächste Seite'
                  : 'Nächste neue Seite anlegen'
              }
              title={
                currentPageIdx < pages.length - 1
                  ? 'Zur nächsten Seite blättern'
                  : 'Neue nächste Seite anlegen'
              }
              className="min-h-[38px] px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1 cursor-pointer ml-0.5"
            >
              <span>{currentPageIdx < pages.length - 1 ? 'Nächste' : 'Nächste Seite'}</span>
              {currentPageIdx < pages.length - 1 ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
            </button>

            {currentPageIdx < pages.length - 1 && (
              <button
                type="button"
                onClick={() => void handleAddPage()}
                title="Neue leere Seite ans Ende anfügen"
                className="min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {!isPhoneLayout && <span>Neu</span>}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Staple to Ordner Modal ("In Mappe heften") */}
      {showStapleModal && currentPage && (
        <div className="absolute inset-0 z-40 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleConfirmStaple}
            className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto os-scroll bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center">
                  <Paperclip className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    In die Mappe heften
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Seite direkt in Mein Ordner abheften
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowStapleModal(false)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pages.length > 1 && (
              <div className="grid grid-cols-2 gap-2 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setStapleScope('current')}
                  className={`py-2 px-3 rounded-lg text-xs font-medium cursor-pointer ${
                    stapleScope === 'current'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Aktuelle Seite (S. {currentPage.pageNumber})
                </button>
                <button
                  type="button"
                  onClick={() => setStapleScope('all')}
                  className={`py-2 px-3 rounded-lg text-xs font-medium cursor-pointer ${
                    stapleScope === 'all'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Alle {pages.length} Seiten
                </button>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Ziel-Mappe wählen
                  </label>
                  {mappen.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCreateInlineMappe((v) => !v)}
                      className="text-xs font-medium text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>{createInlineMappe ? 'Vorhandene wählen' : 'Neue Mappe'}</span>
                    </button>
                  )}
                </div>

                {!createInlineMappe && sortedMappenForStaple.length > 0 ? (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto os-scroll pr-1">
                    {sortedMappenForStaple.map((m) => {
                      const active = m.id === stapleMappeId;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setStapleMappeId(m.id)}
                          className={`w-full flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            active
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
                          {active && <Check className="w-4 h-4 text-violet-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                        Neue CE-Mappe Bezeichnung
                      </label>
                      <input
                        type="text"
                        required
                        value={inlineCe}
                        onChange={(e) => setInlineCe(e.target.value)}
                        placeholder="z.B. CE 04 Pflege"
                        className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                        Lehrkraft (optional)
                      </label>
                      <input
                        type="text"
                        value={inlineTeacher}
                        onChange={(e) => setInlineTeacher(e.target.value)}
                        placeholder="z.B. Fr. Meyer"
                        className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Bezeichnung in der Mappe
                </label>
                <input
                  type="text"
                  required
                  value={stapleTitle}
                  onChange={(e) => setStapleTitle(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Zusatznotiz (optional)
                </label>
                <input
                  type="text"
                  value={stapleNoteText}
                  onChange={(e) => setStapleNoteText(e.target.value)}
                  placeholder="z.B. Klausur-Zusammenfassung"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowStapleModal(false)}
                className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                disabled={stapleBusy}
                className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Paperclip className="w-3.5 h-3.5" />
                <span>{stapleBusy ? 'Heftet ein…' : 'Jetzt einheften'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
