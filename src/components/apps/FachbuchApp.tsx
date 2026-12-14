import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileUp,
  Grid2x2,
  Library,
  Loader2,
  Maximize2,
  Plus,
  Search,
  Square,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  extractPdfTextIndex,
  ingestPdfAndRenderPages,
  loadOrRenderPageImage,
  renderRemainingPdfPagesInBackground,
} from '../../lib/pdfRenderer';
import {
  type BookTextPage,
  deleteBook,
  saveBookPdfBinary,
  saveBookRecord,
} from '../../lib/storage';
import type { BookRecord } from '../../types/os';

interface FachbuchAppProps {
  books: BookRecord[];
  activeBookId: string | null;
  isPhoneLayout: boolean;
  onSelectBook: (bookId: string) => void;
  onBooksChanged: () => Promise<void>;
  onClose?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const FachbuchApp: React.FC<FachbuchAppProps> = ({
  books,
  activeBookId,
  isPhoneLayout,
  onSelectBook,
  onBooksChanged,
  onClose,
}) => {
  const activeBook = books.find((b) => b.id === activeBookId) ?? books[0] ?? null;

  const [currentPage, setCurrentPage] = useState<number>(activeBook?.lastPage ?? 1);
  const [pageInput, setPageInput] = useState<string>(String(activeBook?.lastPage ?? 1));
  const [zoom, setZoom] = useState<number>(100);
  const [spreadMode, setSpreadMode] = useState<boolean>(false);
  const [showThumbnails, setShowThumbnails] = useState<boolean>(false);
  const [showSearch, setShowSearch] = useState<boolean>(false);
  const [showLibrary, setShowLibrary] = useState<boolean>(false);
  const [showControls, setShowControls] = useState<boolean>(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [textIndex, setTextIndex] = useState<BookTextPage[] | null>(null);
  const [indexingProgress, setIndexingProgress] = useState<{
    active: boolean;
    done: number;
    total: number;
  }>({ active: false, done: 0, total: 0 });

  const [leftImgUrl, setLeftImgUrl] = useState<string | null>(null);
  const [rightImgUrl, setRightImgUrl] = useState<string | null>(null);
  const [pageLoading, setPageLoading] = useState<boolean>(false);

  const [uploadState, setUploadState] = useState<{
    active: boolean;
    fileName: string;
    rendered: number;
    total: number;
    error: string | null;
  }>({
    active: false,
    fileName: '',
    rendered: 0,
    total: 0,
    error: null,
  });

  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // Sync currentPage and reset search index state when switching books
  useEffect(() => {
    setTextIndex(null);
    setIndexingProgress({ active: false, done: 0, total: 0 });
    if (activeBook) {
      const target = Math.min(Math.max(1, activeBook.lastPage || 1), activeBook.pageCount || 1);
      setCurrentPage(target);
      setPageInput(String(target));
    }
  }, [activeBook?.id]);

  // Lazily load or build PDF text index when Search drawer is opened
  useEffect(() => {
    if (!showSearch || !activeBook || textIndex !== null) return;
    let cancelled = false;
    setIndexingProgress({ active: true, done: 0, total: activeBook.pageCount });
    void extractPdfTextIndex(activeBook.id, (done, total) => {
      if (!cancelled) {
        setIndexingProgress({ active: true, done, total });
      }
    })
      .then((pages) => {
        if (!cancelled) {
          setTextIndex(pages);
          setIndexingProgress({ active: false, done: pages.length, total: pages.length });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTextIndex([]);
          setIndexingProgress({ active: false, done: 0, total: 0 });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [showSearch, activeBook?.id, activeBook?.pageCount, textIndex]);

  // Disable spread mode automatically on phone layout
  useEffect(() => {
    if (isPhoneLayout && spreadMode) {
      setSpreadMode(false);
    }
  }, [isPhoneLayout, spreadMode]);

  // Load current page image(s) from IndexedDB
  useEffect(() => {
    if (!activeBook) {
      setLeftImgUrl(null);
      setRightImgUrl(null);
      return;
    }

    let cancelled = false;
    const urlsToRevoke: string[] = [];

    const loadPages = async () => {
      setPageLoading(true);
      try {
        const blob1 = await loadOrRenderPageImage(activeBook.id, currentPage);
        if (cancelled) return;
        if (blob1) {
          const url1 = URL.createObjectURL(blob1);
          urlsToRevoke.push(url1);
          setLeftImgUrl(url1);
        } else {
          setLeftImgUrl(null);
        }

        if (spreadMode && !isPhoneLayout && currentPage + 1 <= activeBook.pageCount) {
          const blob2 = await loadOrRenderPageImage(activeBook.id, currentPage + 1);
          if (cancelled) return;
          if (blob2) {
            const url2 = URL.createObjectURL(blob2);
            urlsToRevoke.push(url2);
            setRightImgUrl(url2);
          } else {
            setRightImgUrl(null);
          }
        } else {
          setRightImgUrl(null);
        }
      } finally {
        if (!cancelled) setPageLoading(false);
      }
    };

    loadPages();

    return () => {
      cancelled = true;
      for (const u of urlsToRevoke) {
        URL.revokeObjectURL(u);
      }
    };
  }, [activeBook?.id, activeBook?.pageCount, currentPage, spreadMode, isPhoneLayout]);

  const goToPage = useCallback(
    async (target: number) => {
      if (!activeBook) return;
      const clamped = Math.min(Math.max(1, target), activeBook.pageCount);
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      if (activeBook.lastPage !== clamped) {
        await saveBookRecord({ ...activeBook, lastPage: clamped });
        await onBooksChanged();
      }
    },
    [activeBook, onBooksChanged]
  );

  const handleNext = useCallback(() => {
    if (!activeBook) return;
    const step = spreadMode && !isPhoneLayout ? 2 : 1;
    goToPage(currentPage + step);
  }, [activeBook, currentPage, spreadMode, isPhoneLayout, goToPage]);

  const handlePrev = useCallback(() => {
    if (!activeBook) return;
    const step = spreadMode && !isPhoneLayout ? 2 : 1;
    goToPage(currentPage - step);
  }, [activeBook, currentPage, spreadMode, isPhoneLayout, goToPage]);

  // Keyboard navigation when viewing book
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA'
      ) {
        return;
      }
      if (e.key === 'ArrowRight') {
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        handlePrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, handlePrev]);

  const handleFileUpload = async (file: File) => {
    const isPdf =
      Boolean(file) &&
      (file.type === 'application/pdf' ||
        file.type === 'application/x-pdf' ||
        file.name.toLowerCase().endsWith('.pdf'));
    if (!isPdf) {
      setUploadState({
        active: false,
        fileName: file?.name || '',
        rendered: 0,
        total: 0,
        error: 'Bitte wähle eine gültige PDF-Datei aus.',
      });
      return;
    }

    const bookId = `book_${Date.now()}`;
    const cleanTitle = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ');

    setUploadState({
      active: true,
      fileName: file.name,
      rendered: 0,
      total: 0,
      error: null,
    });

    try {
      const arrayBuffer = await file.arrayBuffer();
      await saveBookPdfBinary(bookId, arrayBuffer);

      const result = await ingestPdfAndRenderPages(bookId, arrayBuffer, (rendered, total) => {
        setUploadState((prev) => ({
          ...prev,
          rendered,
          total,
        }));
      });

      const newBook: BookRecord = {
        id: bookId,
        title: cleanTitle,
        fileName: file.name,
        pageCount: result.pageCount,
        renderedPages: result.renderedInitial,
        lastPage: 1,
        bookmarks: [],
        uploadedAt: Date.now(),
        fileSize: file.size,
        coverDataUrl: result.coverDataUrl,
      };

      await saveBookRecord(newBook);
      await onBooksChanged();
      onSelectBook(bookId);
      setShowLibrary(false);
      setUploadState({
        active: false,
        fileName: '',
        rendered: 0,
        total: 0,
        error: null,
      });

      if (result.renderedInitial < result.pageCount) {
        void renderRemainingPdfPagesInBackground(
          bookId,
          result.renderedInitial + 1,
          result.pageCount
        )
          .then(() => extractPdfTextIndex(bookId))
          .catch(() => {
            // On-demand rendering & lazy text indexing handle remaining pages smoothly
          });
      } else {
        void extractPdfTextIndex(bookId).catch(() => {
          // lazy fallback when opening search
        });
      }
    } catch (err) {
      setUploadState({
        active: false,
        fileName: file.name,
        rendered: 0,
        total: 0,
        error:
          err instanceof Error
            ? `PDF konnte nicht verarbeitet werden: ${err.message}`
            : 'PDF konnte nicht verarbeitet werden.',
      });
    }
  };

  const toggleBookmark = async () => {
    if (!activeBook) return;
    const exists = activeBook.bookmarks.includes(currentPage);
    const nextBookmarks = exists
      ? activeBook.bookmarks.filter((p) => p !== currentPage)
      : [...activeBook.bookmarks, currentPage].sort((a, b) => a - b);
    await saveBookRecord({ ...activeBook, bookmarks: nextBookmarks });
    await onBooksChanged();
  };

  const handleDeleteBook = async (id: string) => {
    await deleteBook(id);
    setConfirmDeleteId(null);
    await onBooksChanged();
  };

  const isBookmarked = activeBook ? activeBook.bookmarks.includes(currentPage) : false;

  // Touch swipe handler for flipping pages naturally
  const handleTouchStart = (e: React.TouchEvent) => {
    if (zoom > 105) return; // allow panning when zoomed in
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current || zoom > 105) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    touchStartRef.current = null;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) handleNext();
      else handlePrev();
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFileUpload(f);
          e.target.value = '';
        }}
      />

      {/* Floating Borderless Overlay Top Controls (visible on tap or when no book uploaded) */}
      {(showControls || !activeBook) && (
        <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
          <div className="flex items-center gap-1.5 pointer-events-auto">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Zurück zu Widgets"
                className="min-h-[40px] px-3 rounded-xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md shadow-md text-xs font-medium flex items-center gap-1.5 text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-slate-900 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
                {!isPhoneLayout && <span>Schließen</span>}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowLibrary((v) => !v)}
              className="min-h-[40px] px-3 rounded-xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md shadow-md text-xs font-medium flex items-center gap-1.5 text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Library className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>{isPhoneLayout ? 'Bücher' : 'Bücherregal'}</span>
            </button>
          </div>

          {activeBook && (
            <div className="flex items-center gap-1.5 shrink-0 pointer-events-auto bg-white/85 dark:bg-slate-900/85 backdrop-blur-md shadow-md rounded-xl p-1">
              {!isPhoneLayout && (
                <div className="flex items-center rounded-lg">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(70, z - 15))}
                    title="Verkleinern"
                    className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(100)}
                    className="px-1.5 text-xs font-mono-tabular text-slate-700 dark:text-slate-200 cursor-pointer"
                    title="100% zurücksetzen"
                  >
                    {zoom}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(220, z + 15))}
                    title="Vergrößern"
                    className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                </div>
              )}

              {!isPhoneLayout && (
                <button
                  type="button"
                  onClick={() => setSpreadMode((s) => !s)}
                  title={spreadMode ? 'Einzelseite anzeigen' : 'Doppelseite anzeigen'}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    spreadMode
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {spreadMode ? <Columns2 className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                  <span className="hidden md:inline">Doppelseite</span>
                </button>
              )}

              {isPhoneLayout && (
                <button
                  type="button"
                  onClick={() => setZoom((z) => (z >= 200 ? 100 : z + 25))}
                  aria-label="Zoom umschalten"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {zoom >= 200 ? <Maximize2 className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
                </button>
              )}

              <button
                type="button"
                onClick={toggleBookmark}
                aria-label="Lesezeichen setzen"
                className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  isBookmarked
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-current' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSearch((v) => !v);
                  setShowThumbnails(false);
                }}
                aria-label="Im Fachbuch suchen"
                title="Volltextsuche im Fachbuch"
                className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  showSearch
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Search className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowThumbnails((v) => !v);
                  setShowSearch(false);
                }}
                aria-label="Seitenübersicht"
                className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  showThumbnails
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Grid2x2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Quick Bookmark Jump Bar */}
      {activeBook && activeBook.bookmarks.length > 0 && showControls && (
        <div className="absolute top-15 left-3 right-3 z-20 flex justify-end pointer-events-none">
          <div className="pointer-events-auto max-w-full overflow-x-auto os-scroll flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md shadow-md">
            <Bookmark className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            {activeBook.bookmarks.map((bm) => (
              <button
                key={bm}
                type="button"
                onClick={() => void goToPage(bm)}
                className={`px-2 py-1 rounded-lg text-[11px] font-mono-tabular whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  bm === currentPage
                    ? 'bg-amber-500 text-white'
                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                }`}
              >
                S. {bm}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Upload Progress Banner */}
      {uploadState.active && (
        <div className="absolute top-16 left-4 right-4 z-30 max-w-xl mx-auto rounded-2xl px-4 py-3 bg-sky-50/95 dark:bg-sky-950/95 backdrop-blur-md border border-sky-200 dark:border-sky-800 shadow-lg pointer-events-auto">
          <div className="flex items-center justify-between text-xs font-medium text-sky-900 dark:text-sky-100 mb-1.5">
            <span className="truncate pr-4">
              Fachbuch wird dauerhaft gespeichert: {uploadState.fileName}
            </span>
            <span className="font-mono-tabular shrink-0">
              {uploadState.total > 0
                ? `Seite ${uploadState.rendered} / ${uploadState.total}`
                : 'PDF wird geladen...'}
            </span>
          </div>
          <div className="w-full h-1.5 bg-sky-200 dark:bg-sky-900 rounded-full overflow-hidden">
            <div
              className="h-full bg-sky-600 transition-all duration-150"
              style={{
                width:
                  uploadState.total > 0
                    ? `${Math.round((uploadState.rendered / uploadState.total) * 100)}%`
                    : '25%',
              }}
            />
          </div>
        </div>
      )}

      {uploadState.error && (
        <div className="absolute top-16 left-4 right-4 z-30 max-w-xl mx-auto rounded-2xl px-4 py-2.5 bg-rose-50/95 dark:bg-rose-950/95 backdrop-blur-md border border-rose-200 dark:border-rose-800 shadow-lg flex items-center justify-between text-xs text-rose-700 dark:text-rose-200 pointer-events-auto">
          <span>{uploadState.error}</span>
          <button
            type="button"
            onClick={() => setUploadState((s) => ({ ...s, error: null }))}
            className="p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Main Page Viewer */}
        {!activeBook ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFileUpload(f);
            }}
            className="flex-1 flex items-center justify-center p-6"
          >
            <div
              className={`max-w-md w-full rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
                dragOver
                  ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="w-14 h-14 rounded-2xl bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center mx-auto mb-4">
                <BookOpen className="w-7 h-7" />
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-2">
                Fachbuch einmalig hochladen
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-6">
                Lade dein PDF-Fachbuch hoch. Jede Seite wird als Bild dauerhaft in LernOS
                gespeichert, sodass du jederzeit darin blättern kannst.
              </p>
              <button
                type="button"
                disabled={uploadState.active}
                onClick={() => fileInputRef.current?.click()}
                className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <FileUp className="w-4 h-4" />
                <span>PDF-Fachbuch auswählen</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`flex-1 overflow-auto os-scroll flex p-0 m-0 relative bg-white ${
              zoom > 100 ? 'items-start justify-start' : 'items-center justify-center'
            }`}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            onClick={() => {
              if (showLibrary || showThumbnails || showSearch) {
                setShowLibrary(false);
                setShowThumbnails(false);
                setShowSearch(false);
                return;
              }
              setShowControls((v) => !v);
            }}
          >
            <div
              className={`flex items-center justify-center gap-0 h-full ${
                spreadMode && !isPhoneLayout ? 'flex-row' : 'flex-col'
              }`}
              style={{
                width: zoom !== 100 ? `${zoom}%` : '100%',
                height: zoom === 100 ? '100%' : 'auto',
              }}
            >
              {leftImgUrl ? (
                <img
                  src={leftImgUrl}
                  alt={`${activeBook.title} Seite ${currentPage}`}
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className={
                    zoom === 100
                      ? `${spreadMode && !isPhoneLayout ? 'w-1/2' : 'w-full'} h-full object-contain block select-none`
                      : 'w-full h-auto block select-none'
                  }
                />
              ) : (
                <div className="w-full h-full bg-white flex items-center justify-center text-sm text-slate-500">
                  {pageLoading ? 'Seite wird geladen...' : 'Seite nicht verfügbar'}
                </div>
              )}

              {spreadMode && !isPhoneLayout && rightImgUrl && (
                <img
                  src={rightImgUrl}
                  alt={`${activeBook.title} Seite ${currentPage + 1}`}
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className={
                    zoom === 100
                      ? 'w-1/2 h-full object-contain block select-none'
                      : 'w-full h-auto block select-none'
                  }
                />
              )}
            </div>
          </div>
        )}

        {/* Full-Text Search Drawer */}
        {activeBook && showSearch && (
          <div className="absolute inset-y-0 right-0 w-80 max-w-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-l border-slate-200 dark:border-slate-800 z-20 flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <span className="text-sm font-semibold">Fachbuch durchsuchen</span>
              <button
                type="button"
                onClick={() => setShowSearch(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Begriff oder Kapitel suchen…"
                  autoFocus
                  className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
              {indexingProgress.active && (
                <div className="flex items-center gap-2 text-[11px] text-sky-600 dark:text-sky-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>
                    Textindex wird erstellt ({indexingProgress.done}/{indexingProgress.total})…
                  </span>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto os-scroll p-3 space-y-2">
              {(() => {
                const q = searchQuery.trim().toLowerCase();
                if (!q) {
                  return (
                    <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-8 leading-relaxed">
                      Gib ein Stichwort ein, um alle {activeBook.pageCount} Seiten dieses
                      Fachbuchs direkt zu durchsuchen.
                    </p>
                  );
                }
                const pages = textIndex ?? [];
                const hits = pages
                  .map((p) => {
                    const idx = p.text.toLowerCase().indexOf(q);
                    if (idx === -1) return null;
                    const start = Math.max(0, idx - 42);
                    const end = Math.min(p.text.length, idx + q.length + 68);
                    const snippet =
                      (start > 0 ? '…' : '') +
                      p.text.slice(start, end) +
                      (end < p.text.length ? '…' : '');
                    return { page: p.page, snippet };
                  })
                  .filter((h): h is { page: number; snippet: string } => h !== null)
                  .slice(0, 60);

                if (!indexingProgress.active && hits.length === 0) {
                  return (
                    <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-8">
                      Keine Treffer für „{searchQuery.trim()}“.
                    </p>
                  );
                }

                return hits.map((hit) => (
                  <button
                    key={hit.page}
                    type="button"
                    onClick={() => {
                      void goToPage(hit.page);
                      if (isPhoneLayout) setShowSearch(false);
                    }}
                    className={`w-full text-left rounded-xl border p-2.5 transition-colors cursor-pointer ${
                      hit.page === currentPage
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="text-xs font-semibold text-sky-600 dark:text-sky-400 font-mono-tabular mb-1">
                      Seite {hit.page}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      {hit.snippet}
                    </div>
                  </button>
                ));
              })()}
            </div>
          </div>
        )}

        {/* Page Index / Thumbnails Drawer */}
        {activeBook && showThumbnails && (
          <div className="absolute inset-y-0 right-0 w-72 sm:w-80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-l border-slate-200 dark:border-slate-800 z-20 flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <span className="text-sm font-semibold">Seiten & Lesezeichen</span>
              <button
                type="button"
                onClick={() => setShowThumbnails(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeBook.bookmarks.length > 0 && (
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Lesezeichen
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeBook.bookmarks.map((bm) => (
                    <button
                      key={bm}
                      type="button"
                      onClick={() => {
                        goToPage(bm);
                        if (isPhoneLayout) setShowThumbnails(false);
                      }}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-mono-tabular transition-colors cursor-pointer ${
                        bm === currentPage
                          ? 'bg-amber-500 text-white'
                          : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                      }`}
                    >
                      S. {bm}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto os-scroll p-3 grid grid-cols-3 gap-2 content-start">
              {Array.from({ length: activeBook.pageCount }, (_, i) => i + 1).map((pNum) => (
                <PageThumbnailItem
                  key={pNum}
                  bookId={activeBook.id}
                  pageNumber={pNum}
                  isActive={
                    pNum === currentPage ||
                    (spreadMode && !isPhoneLayout && pNum === currentPage + 1)
                  }
                  onClick={() => {
                    goToPage(pNum);
                    if (isPhoneLayout) setShowThumbnails(false);
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {/* Library / Shelf Drawer */}
        {showLibrary && (
          <div className="absolute inset-y-0 left-0 w-80 max-w-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-r border-slate-200 dark:border-slate-800 z-20 flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <span className="text-sm font-semibold">Gespeicherte Fachbücher</span>
              <button
                type="button"
                onClick={() => setShowLibrary(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={uploadState.active}
                onClick={() => fileInputRef.current?.click()}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Neues PDF-Fachbuch hochladen</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto os-scroll p-3 space-y-2">
              {books.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-8">
                  Noch kein Fachbuch gespeichert.
                </p>
              ) : (
                books.map((book) => {
                  const isCurrent = activeBook?.id === book.id;
                  return (
                    <div
                      key={book.id}
                      className={`rounded-xl border p-2.5 transition-colors ${
                        isCurrent
                          ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectBook(book.id);
                            setShowLibrary(false);
                          }}
                          className="flex items-start gap-3 flex-1 min-w-0 text-left cursor-pointer"
                        >
                          {book.coverDataUrl ? (
                            <img
                              src={book.coverDataUrl}
                              alt={book.title}
                              referrerPolicy="no-referrer"
                              className="w-11 h-14 object-cover rounded border border-slate-200 dark:border-slate-700 shrink-0 bg-white"
                            />
                          ) : (
                            <div className="w-11 h-14 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                              <BookOpen className="w-5 h-5 text-slate-400" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {book.title}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1.5 font-mono-tabular">
                              <span>{book.pageCount} S.</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatBytes(book.fileSize)}</span>
                            </div>
                            <div className="text-xs text-sky-600 dark:text-sky-400 mt-0.5 font-mono-tabular">
                              Zuletzt: Seite {book.lastPage}
                            </div>
                          </div>
                        </button>

                        {confirmDeleteId === book.id ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleDeleteBook(book.id)}
                              className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-medium cursor-pointer"
                            >
                              Löschen
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded bg-slate-200 dark:bg-slate-700 text-[11px] cursor-pointer"
                            >
                              Abbrechen
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(book.id)}
                            aria-label="Buch entfernen"
                            className="p-2 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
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

      {/* Floating Borderless Bottom Page Flipping Controls */}
      {activeBook && showControls && (
        <div
          className={`absolute ${
            isPhoneLayout ? 'bottom-3' : 'bottom-4'
          } left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-2.5 py-1.5 rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md shadow-lg`}
        >
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={handlePrev}
            aria-label="Vorherige Seite"
            className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-35 text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Zurück</span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseInt(pageInput, 10);
              if (!Number.isNaN(parsed)) {
                goToPage(parsed);
              }
            }}
            className="flex items-center gap-1.5 text-xs px-1"
          >
            <input
              type="text"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                const parsed = parseInt(pageInput, 10);
                if (!Number.isNaN(parsed)) goToPage(parsed);
                else setPageInput(String(currentPage));
              }}
              aria-label="Aktuelle Seitenzahl"
              className="w-11 h-8 text-center font-mono-tabular rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <span className="text-slate-500 dark:text-slate-400 font-mono-tabular whitespace-nowrap">
              / {activeBook.pageCount}
            </span>
          </form>

          <button
            type="button"
            disabled={
              spreadMode && !isPhoneLayout
                ? currentPage + 1 >= activeBook.pageCount
                : currentPage >= activeBook.pageCount
            }
            onClick={handleNext}
            aria-label="Nächste Seite"
            className="min-h-[40px] px-3 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-35 text-white text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            <span>Weiter</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

interface PageThumbnailItemProps {
  bookId: string;
  pageNumber: number;
  isActive: boolean;
  onClick: () => void;
}

const PageThumbnailItem: React.FC<PageThumbnailItemProps> = ({
  bookId,
  pageNumber,
  isActive,
  onClick,
}) => {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    loadOrRenderPageImage(bookId, pageNumber).then((blob) => {
      if (cancelled || !blob) return;
      url = URL.createObjectURL(blob);
      setThumbUrl(url);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [bookId, pageNumber]);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg p-1 border transition-all text-center cursor-pointer ${
        isActive
          ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 ring-2 ring-sky-500/30'
          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
      }`}
    >
      <div className="aspect-[3/4] w-full rounded bg-white overflow-hidden mb-1 flex items-center justify-center">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={`Seite ${pageNumber}`}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <span className="text-[10px] text-slate-400 font-mono-tabular">{pageNumber}</span>
        )}
      </div>
      <span className="text-[11px] font-mono-tabular text-slate-600 dark:text-slate-300">
        {pageNumber}
      </span>
    </button>
  );
};
