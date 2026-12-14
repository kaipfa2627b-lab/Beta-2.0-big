import React from 'react';
import { Columns2, Minus, X } from 'lucide-react';
import type { AppId } from '../../types/os';

interface OsWindowProps {
  appId: AppId;
  title: string;
  icon: React.ReactNode;
  isSplitActive: boolean;
  canSplit: boolean;
  onToggleSplit: () => void;
  onMinimize: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

export const OsWindow: React.FC<OsWindowProps> = ({
  title,
  icon,
  isSplitActive,
  canSplit,
  onToggleSplit,
  onMinimize,
  onClose,
  children,
}) => {
  return (
    <div className="flex flex-col h-full w-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xl overflow-hidden">
      {/* Window Title Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-slate-50/95 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0 select-none">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-sky-600 dark:text-sky-400 shrink-0">{icon}</span>
          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
            {title}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canSplit && (
            <button
              type="button"
              onClick={onToggleSplit}
              title={
                isSplitActive
                  ? 'Split-Screen beenden'
                  : 'Mit Collegeblock / Fachbuch teilen'
              }
              className={`h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                isSplitActive
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Split</span>
            </button>
          )}

          <button
            type="button"
            onClick={onMinimize}
            aria-label="Minimieren"
            title="Zum Startbildschirm minimieren"
            className="w-8 h-8 rounded-lg hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <Minus className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            title="Fenster schließen"
            className="w-8 h-8 rounded-lg hover:bg-rose-500/15 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* App Content */}
      <div className="flex-1 min-h-0 overflow-hidden">{children}</div>
    </div>
  );
};
