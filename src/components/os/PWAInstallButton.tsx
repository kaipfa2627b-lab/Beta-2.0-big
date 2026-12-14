import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { isEmbeddedApkHost } from '../../lib/apiBase';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled || isEmbeddedApkHost()) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="min-h-[42px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-4 h-4" />
        <span>{compact ? 'App installieren' : 'Handy-Scanner-App installieren'}</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuideModal(true)}
        className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Smartphone className="w-4 h-4" />
        <span>{compact ? 'Auf Handy installieren' : 'Auf Handy installieren'}</span>
      </button>

      {showGuideModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Handy-Scanner als App installieren
              </h3>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
                <p>So installierst du den LernOS Scanner direkt auf deinem iPhone:</p>
                <ol className="list-decimal pl-5 space-y-1.5">
                  <li>
                    Öffne diese App in <strong>Safari</strong> auf deinem iPhone (Link:{' '}
                    <span className="font-mono-tabular text-xs break-all">
                      {window.location.origin}/?mode=scanner
                    </span>
                    ).
                  </li>
                  <li>
                    Tippe unten in Safari auf das <strong>Teilen-Symbol</strong>.
                  </li>
                  <li>
                    Wähle <strong>Zum Home-Bildschirm</strong> und bestätige mit{' '}
                    <strong>Hinzufügen</strong>.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
                <p>So installierst du die Scanner-App auf deinem Android-Handy:</p>
                <ol className="list-decimal pl-5 space-y-1.5">
                  <li>
                    Öffne im Handy-Browser:{' '}
                    <span className="font-mono-tabular text-xs break-all">
                      {window.location.origin}/?mode=scanner
                    </span>
                  </li>
                  <li>
                    Tippe im Browser-Menü auf <strong>App installieren</strong> bzw.{' '}
                    <strong>Zum Startbildschirm hinzufügen</strong>.
                  </li>
                  <li>
                    Alle gescannten Arbeitsblätter erscheinen dann direkt live auf deinem
                    Tablet.
                  </li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full min-h-[44px] rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium cursor-pointer"
            >
              Verstanden
            </button>
          </div>
        </div>
      )}
    </>
  );
};
