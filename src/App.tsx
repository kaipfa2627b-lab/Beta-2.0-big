import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Download,
  Film,
  HardDriveDownload,
  Loader2,
  Mail,
  MonitorSmartphone,
  ShieldCheck,
} from 'lucide-react';
import { AaaFolderPage } from './components/netffly/AaaFolderPage';
import {
  ApkBuilderHub,
  type LernOsTarget,
} from './components/netffly/ApkBuilderHub';
import {
  ApkDownloadSection,
  type ApkStatus,
} from './components/netffly/ApkDownloadSection';
import { downloadProtectedArchive } from './lib/downloadHelper';
import { LernOsWorkspace } from './components/os/LernOsWorkspace';

const HERO_IMG = '/src/assets/images/netffly_hero_cinema_1797221952761.jpg';
const TABLET_IMG = '/src/assets/images/netffly_tablet_livingroom_1797221952599.jpg';
const OFFLINE_IMG = '/src/assets/images/netffly_mobile_offline_1797221953015.jpg';

type PreviewTab = 'smartphone' | 'tablet' | 'offline';

const PREVIEW_TABS: Array<{
  id: PreviewTab;
  label: string;
  headline: string;
  description: string;
  specs: string[];
}> = [
  {
    id: 'smartphone',
    label: 'Smartphone',
    headline: 'Einhand-Bedienung und schneller Episodenwechsel',
    description:
      'Optimierte Touch-Ziele am unteren Bildschirmrand, Gestensteuerung für Helligkeit und Lautstärke sowie direkte Bild-in-Bild-Wiedergabe.',
    specs: ['Adaptive Bitrate bis 1080p/4K', 'Gesten-Player', 'Hardware-Decoding'],
  },
  {
    id: 'tablet',
    label: 'Tablet & TV',
    headline: 'Großformatige Mediathek für Android-Tablets',
    description:
      'Skaliert automatisch auf breite Displays mit mehrspaltigem Katalog, Untertitel-Feineinstellung und externer Tastatur- sowie Controller-Unterstützung.',
    specs: ['Split-View-Steuerung', 'HDR10-Wiedergabe', 'Chromecast-Support'],
  },
  {
    id: 'offline',
    label: 'Offline-Modus',
    headline: 'Filme und Staffeln lokal im Gerätespeicher sichern',
    description:
      'Lade einzelne Folgen oder ganze Staffeln im WLAN herunter und spiele sie unterwegs ohne Mobilfunkverbindung ruckelfrei ab.',
    specs: ['Wählbare Speicherqualität', 'SD-Karten-Pfad', 'Automatische Bereinigung'],
  },
];

const FAQ_ITEMS = [
  {
    q: 'Warum wird Netffly direkt als APK angeboten?',
    a: 'Über den direkten APK-Download erhältst du neue Versionen ohne Verzögerung durch App-Store-Prüfungen und kannst gezielt auf dein Android-Gerät installieren.',
  },
  {
    q: 'Ist die Installation sicher?',
    a: 'Jede hochgeladene APK wird serverseitig auf ihre gültige Paketstruktur geprüft und mit einer vollständigen SHA-256-Prüfsumme angezeigt, sodass du die Unversehrtheit vor der Installation verifizieren kannst.',
  },
  {
    q: 'Welche Android-Version wird benötigt?',
    a: 'Netffly unterstützt Smartphones und Tablets ab Android 9.0 (API 28) auf ARM64-, ARMv7- und x86_64-Prozessoren.',
  },
  {
    q: 'Bleiben meine Watchlist und Einstellungen bei einem Update erhalten?',
    a: 'Ja. Wenn du eine neuere Netffly-APK über eine bestehende Installation spielst, übernimmt Android deine lokalen Einstellungen und gespeicherten Offline-Inhalte.',
  },
];

function formatBytesMb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type LernOsMode = 'scanner' | 'tablet' | 'smartphone' | 'auto';

type AppView =
  | { kind: 'netffly' }
  | { kind: 'aaa' }
  | { kind: 'lernos'; mode: LernOsMode };

function resolveAppViewFromLocation(): AppView {
  if (typeof window === 'undefined') return { kind: 'netffly' };
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  const modeParam = params.get('mode');
  const deviceParam = params.get('device');

  if (pathname === '/aaa') {
    return { kind: 'aaa' };
  }
  if (modeParam === 'scanner') {
    return { kind: 'lernos', mode: 'scanner' };
  }
  if (deviceParam === 'tablet') {
    return { kind: 'lernos', mode: 'tablet' };
  }
  if (deviceParam === 'smartphone') {
    return { kind: 'lernos', mode: 'smartphone' };
  }
  if (pathname === '/lernos') {
    return { kind: 'lernos', mode: 'auto' };
  }
  return { kind: 'netffly' };
}

export function App() {
  const [appView, setAppView] = useState<AppView>(() => resolveAppViewFromLocation());

  const [apkStatus, setApkStatus] = useState<ApkStatus>({
    available: false,
    downloadUrl: null,
  });
  const [lernOsStatuses, setLernOsStatuses] = useState<Record<LernOsTarget, ApkStatus>>({
    scanner: { available: false, downloadUrl: null },
    tablet: { available: false, downloadUrl: null },
    handy: { available: false, downloadUrl: null },
  });
  const [loadingStatus, setLoadingStatus] = useState<boolean>(true);
  const [activePreview, setActivePreview] = useState<PreviewTab>('smartphone');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const [heroImgError, setHeroImgError] = useState(false);
  const [tabletImgError, setTabletImgError] = useState(false);
  const [offlineImgError, setOfflineImgError] = useState(false);

  // Release notification form state
  const [notifyEmail, setNotifyEmail] = useState('');
  const [notifySubmitting, setNotifySubmitting] = useState(false);
  const [notifyError, setNotifyError] = useState<string | null>(null);
  const [notifySuccess, setNotifySuccess] = useState<string | null>(null);

  const loadApkStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/apks/status');
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as {
          netffly: ApkStatus;
          scanner: ApkStatus;
          tablet: ApkStatus;
          handy: ApkStatus;
        };
        if (data.netffly) setApkStatus(data.netffly);
        setLernOsStatuses({
          scanner: data.scanner ?? { available: false, downloadUrl: null },
          tablet: data.tablet ?? { available: false, downloadUrl: null },
          handy: data.handy ?? { available: false, downloadUrl: null },
        });
      }
    } catch {
      // keep fallback state on static hosts
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadApkStatus();
  }, [loadApkStatus]);

  useEffect(() => {
    if (appView.kind !== 'lernos') {
      document.documentElement.classList.add('dark');
    }
  }, [appView.kind]);

  useEffect(() => {
    const onPopState = () => {
      setAppView(resolveAppViewFromLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateToAaa = () => {
    window.history.pushState({}, '', '/aaa');
    setAppView({ kind: 'aaa' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navigateToHome = () => {
    window.history.pushState({}, '', '/');
    setAppView({ kind: 'netffly' });
    void loadApkStatus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navigateToLernOs = (mode: LernOsMode) => {
    const nextUrl =
      mode === 'scanner'
        ? '/?mode=scanner'
        : mode === 'tablet'
        ? '/?device=tablet'
        : mode === 'smartphone'
        ? '/?device=smartphone'
        : '/lernos';
    window.history.pushState({}, '', nextUrl);
    setAppView({ kind: 'lernos', mode });
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const scrollToInstallation = () => {
    const el = document.getElementById('installation');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handlePrimaryDownloadClick = async () => {
    if (apkStatus.available && apkStatus.downloadUrl) {
      const res = await downloadProtectedArchive(
        apkStatus.downloadUrl,
        apkStatus.fileName || 'netffly.apk'
      );
      if (!res.ok) {
        scrollToInstallation();
      }
      return;
    }
    scrollToInstallation();
  };

  const handleNotifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotifyError(null);
    setNotifySuccess(null);

    const trimmed = notifyEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setNotifyError('Bitte gib eine gültige E-Mail-Adresse ein.');
      return;
    }

    setNotifySubmitting(true);
    try {
      const res = await fetch('/api/release-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmed }),
      });
      const ct = res.headers.get('content-type') || '';
      const raw = await res.text();
      let json: { error?: string; email?: string } = {};
      if (ct.includes('application/json')) {
        try {
          json = JSON.parse(raw) as { error?: string; email?: string };
        } catch {
          // non-JSON response
        }
      }
      if (!res.ok || !ct.includes('application/json')) {
        throw new Error(
          json.error || 'Benachrichtigung benötigt den aktiven Backend-Server.'
        );
      }
      setNotifySuccess(
        `Bestätigt: ${json.email || trimmed} erhält eine Benachrichtigung bei neuen APK-Releases.`
      );
      setNotifyEmail('');
    } catch (err) {
      setNotifyError(
        err instanceof Error ? err.message : 'Anmeldung fehlgeschlagen.'
      );
    } finally {
      setNotifySubmitting(false);
    }
  };

  const activePreviewData =
    PREVIEW_TABS.find((t) => t.id === activePreview) ?? PREVIEW_TABS[0];

  if (appView.kind === 'aaa') {
    return <AaaFolderPage onBackHome={navigateToHome} />;
  }

  if (appView.kind === 'lernos') {
    return (
      <LernOsWorkspace
        key={appView.mode}
        initialMode={appView.mode}
        onExitToPortal={navigateToHome}
      />
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Top Navigation — Strict 3-Zone Contract */}
      <header className="sticky top-0 z-40 h-16 bg-zinc-950/90 backdrop-blur-md border-b border-zinc-800/80">
        <div className="max-w-6xl mx-auto h-full px-5 sm:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element brand wordmark */}
          <a
            href="#top"
            className="text-xl font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Netffly
          </a>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav
            aria-label="Hauptnavigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-400"
          >
            <a
              href="#funktionen"
              className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Funktionen
            </a>
            <a
              href="#vorschau"
              className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Vorschau
            </a>
            <a
              href="#installation"
              className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Installation
            </a>
            <a
              href="#apk-paket"
              className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              3-APK Paket
            </a>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handlePrimaryDownloadClick}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>APK herunterladen</span>
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* HERO SECTION */}
        <section className="py-14 sm:py-20 lg:py-24">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-12">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span>Android 9.0 oder neuer</span>
                  <span aria-hidden="true">·</span>
                  <span>Direktes APK-Paket</span>
                  {apkStatus.available && apkStatus.version && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-zinc-200">
                        v{apkStatus.version}
                      </span>
                    </>
                  )}
                </div>

                <h1
                  className="font-display font-bold tracking-tight text-white text-balance"
                  style={{ fontSize: 'clamp(2.25rem, 4vw, 3.6rem)', lineHeight: 1.08 }}
                >
                  Filme und Serien direkt als Android-APK installieren.
                </h1>

                <p className="text-base sm:text-lg text-zinc-400 leading-relaxed max-w-xl">
                  Netffly bringt deine Mediathek mit adaptivem Video-Streaming,
                  Offline-Downloads und durchgängiger Smartphone- sowie Tablet-Oberfläche
                  direkt auf dein Android-Gerät — ohne Store-Umwege.
                </p>

                <div className="flex flex-wrap items-center gap-5 pt-1">
                  <button
                    type="button"
                    onClick={handlePrimaryDownloadClick}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {apkStatus.available && apkStatus.sizeBytes
                        ? `APK herunterladen (${formatBytesMb(apkStatus.sizeBytes)})`
                        : 'Zum APK-Download'}
                    </span>
                  </button>

                  <a
                    href="#installation"
                    className="text-sm font-medium text-zinc-300 hover:text-white underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
                  >
                    Installationsanleitung ansehen
                  </a>
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="relative aspect-16/9 lg:aspect-auto lg:h-full min-h-[260px] w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900">
                  {!heroImgError ? (
                    <img
                      src={HERO_IMG}
                      alt="Netffly Android-App auf Smartphone"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgError(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-zinc-500 p-8">
                      <Film className="w-10 h-10 text-rose-500" />
                      <span className="text-sm font-medium text-zinc-300">
                        Netffly Android Cinema App
                      </span>
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/60 via-transparent to-transparent pointer-events-none" />
                </div>
              </div>
            </div>

            {/* 4-Column Full-Width Spec Row below Hero Split */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 pt-8 border-t border-zinc-800/80">
              <div>
                <div className="text-xs text-zinc-500 mb-1">Kompatibilität</div>
                <div className="text-sm font-semibold text-white font-mono-tabular">
                  {apkStatus.minAndroid || 'Android 9.0+'}
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-500 mb-1">Architektur</div>
                <div className="text-sm font-semibold text-white font-mono-tabular">
                  ARM64 / ARMv7 / x86_64
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-500 mb-1">Paket-Status</div>
                <div className="text-sm font-semibold text-white font-mono-tabular">
                  {apkStatus.available
                    ? `Bereit (${formatBytesMb(apkStatus.sizeBytes)})`
                    : 'Upload bereit'}
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-500 mb-1">Integrität</div>
                <div className="text-sm font-semibold text-white">
                  SHA-256 verifiziert
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: CAPABILITIES & ASYMMETRIC BENTO GRID */}
        <section
          id="funktionen"
          className="py-20 sm:py-24 border-t border-zinc-800/80"
        >
          <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-10">
            <div className="max-w-2xl">
              <div className="text-xs font-medium text-rose-400 mb-3">
                Funktionen der App
              </div>
              <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white text-balance">
                Entwickelt für flüssige Wiedergabe auf jedem Android-Display
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
              {/* Feature 01 (col-span-2) */}
              <div className="md:col-span-2 rounded-2xl bg-zinc-900/60 border border-zinc-800 overflow-hidden flex flex-col justify-between">
                <div className="aspect-16/9 w-full bg-zinc-900 overflow-hidden">
                  {!tabletImgError ? (
                    <img
                      src={TABLET_IMG}
                      alt="Netffly Mediathek auf Android-Tablet im Wohnzimmer"
                      referrerPolicy="no-referrer"
                      onError={() => setTabletImgError(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-zinc-500">
                      <MonitorSmartphone className="w-8 h-8" />
                    </div>
                  )}
                </div>
                <div className="p-6 sm:p-7 space-y-2">
                  <div className="text-xs text-zinc-400 font-mono-tabular">
                    Smartphone · Tablet · Android TV
                  </div>
                  <h3 className="text-lg font-semibold text-white">
                    01. Adaptiver Video-Player mit Hardware-Beschleunigung
                  </h3>
                  <p className="text-sm text-zinc-400 leading-relaxed max-w-2xl">
                    Automatische Bandbreitenanpassung, nahtlose Fortsetzung an der letzten
                    Abspielposition und übersichtliche Kapitelauswahl im Quer- und Hochformat.
                  </p>
                </div>
              </div>

              {/* Feature 02 (col-span-1) */}
              <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 overflow-hidden flex flex-col justify-between">
                <div className="aspect-4/3 w-full bg-zinc-900 overflow-hidden">
                  {!offlineImgError ? (
                    <img
                      src={OFFLINE_IMG}
                      alt="Netffly Offline-Mediathek auf Smartphone"
                      referrerPolicy="no-referrer"
                      onError={() => setOfflineImgError(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-zinc-500">
                      <HardDriveDownload className="w-8 h-8" />
                    </div>
                  )}
                </div>
                <div className="p-6 space-y-2">
                  <div className="text-xs text-zinc-400">Reisen & Pendeln</div>
                  <h3 className="text-lg font-semibold text-white">
                    02. Offline-Mediathek
                  </h3>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Episoden im WLAN vorladen und im Flugmodus mit voller Untertitel- und
                    Tonspurauswahl abspielen.
                  </p>
                </div>
              </div>

              {/* Feature 03 (typographic card) */}
              <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-6 sm:p-7 flex flex-col justify-between space-y-4">
                <div className="space-y-2">
                  <div className="text-xs text-zinc-400">Mediathek & Profil</div>
                  <h3 className="text-lg font-semibold text-white">
                    03. Persönliche Watchlist & Profilwechsel
                  </h3>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Getrennte Profile, Merklisten und zuletzt gesehene Titel bleiben nach
                    jedem App-Update vollständig erhalten.
                  </p>
                </div>
                <div className="text-xs text-zinc-500 font-mono-tabular pt-4 border-t border-zinc-800/80">
                  Lokal & geräteübergreifend synchron
                </div>
              </div>

              {/* Feature 04 (col-span-2 interactive preview switcher) */}
              <div
                id="vorschau"
                className="md:col-span-2 rounded-2xl bg-zinc-900/60 border border-zinc-800 p-6 sm:p-7 flex flex-col justify-between space-y-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="text-xs font-medium text-rose-400">
                    04. Geräte-Vorschau
                  </div>

                  {/* Interactive Filter Segmented Control */}
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-950 border border-zinc-800">
                    {PREVIEW_TABS.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActivePreview(tab.id)}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          activePreview === tab.id
                            ? 'bg-zinc-800 text-white'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <h3 className="text-xl font-semibold text-white">
                    {activePreviewData.headline}
                  </h3>
                  <p className="text-sm text-zinc-400 leading-relaxed max-w-2xl">
                    {activePreviewData.description}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-zinc-300 pt-4 border-t border-zinc-800/80">
                  {activePreviewData.specs.map((spec, idx) => (
                    <React.Fragment key={spec}>
                      {idx > 0 && (
                        <span aria-hidden="true" className="text-zinc-600">
                          ·
                        </span>
                      )}
                      <span>{spec}</span>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 3: REAL APK DOWNLOAD & ANDROID INSTALLATION */}
        <ApkDownloadSection
          apkStatus={apkStatus}
          loadingStatus={loadingStatus}
          onStatusChanged={loadApkStatus}
        />

        {/* SECTION 3B: LERNOS 3-APK BUILD-PAKET (SCANNER, TABLET, HANDY) */}
        <ApkBuilderHub
          statuses={lernOsStatuses}
          onStatusChanged={loadApkStatus}
          onOpenAaaFolder={navigateToAaa}
          onOpenLernOsMode={(target) =>
            navigateToLernOs(target === 'handy' ? 'smartphone' : target)
          }
        />

        {/* SECTION 4: FAQ & RELEASE NOTIFICATION */}
        <section
          id="faq"
          className="py-20 sm:py-24 border-t border-zinc-800/80"
        >
          <div className="max-w-6xl mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            {/* Left: FAQ Accordion */}
            <div className="lg:col-span-7 space-y-6">
              <div>
                <div className="text-xs font-medium text-rose-400 mb-2">
                  Häufige Fragen
                </div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                  Fragen zum APK-Download
                </h2>
              </div>

              <div className="divide-y divide-zinc-800 border-y border-zinc-800">
                {FAQ_ITEMS.map((item, idx) => {
                  const isOpen = openFaqIdx === idx;
                  return (
                    <div key={item.q} className="py-4">
                      <button
                        type="button"
                        onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                        className="w-full flex items-center justify-between gap-4 text-left py-1 cursor-pointer"
                      >
                        <span className="text-sm sm:text-base font-medium text-white">
                          {item.q}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
                            isOpen ? 'rotate-180 text-white' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed pr-6">
                          {item.a}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Validated Release Notification Form */}
            <div className="lg:col-span-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 p-6 sm:p-7 space-y-5">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
                <Mail className="w-4 h-4 text-rose-400" />
                <span>Update-Benachrichtigung</span>
              </div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Erhalte eine kurze E-Mail, sobald ein neues Netffly-APK-Release inklusive
                Änderungsprotokoll erscheint.
              </p>

              <form onSubmit={handleNotifySubmit} className="space-y-3" noValidate>
                <div>
                  <label htmlFor="notify-email" className="sr-only">
                    E-Mail-Adresse
                  </label>
                  <input
                    id="notify-email"
                    type="email"
                    required
                    value={notifyEmail}
                    onChange={(e) => setNotifyEmail(e.target.value)}
                    placeholder="name@beispiel.de"
                    className="w-full h-11 px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-500"
                  />
                </div>

                {notifyError && (
                  <p className="text-xs text-rose-400">{notifyError}</p>
                )}

                {notifySuccess && (
                  <div className="rounded-xl bg-emerald-950/60 border border-emerald-800/70 px-3.5 py-2.5 text-xs text-emerald-200 flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{notifySuccess}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={notifySubmitting}
                  className="w-full min-h-[44px] px-5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {notifySubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Wird eingetragen...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Bei neuem Release informieren</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          </div>
        </section>
      </main>

      {/* QUIET FOOTER */}
      <footer className="border-t border-zinc-800/80 py-10">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="flex items-center gap-3 text-sm text-zinc-400">
            <span className="font-display font-bold text-white">Netffly</span>
            <span aria-hidden="true">·</span>
            <span>© 2026 Netffly</span>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-zinc-400">
            <a href="#funktionen" className="hover:text-white transition-colors">
              Funktionen
            </a>
            <a href="#vorschau" className="hover:text-white transition-colors">
              Vorschau
            </a>
            <a href="#installation" className="hover:text-white transition-colors">
              APK-Download
            </a>
            <a
              href="/aaa"
              onClick={(e) => {
                e.preventDefault();
                navigateToAaa();
              }}
              className="hover:text-white transition-colors"
            >
              Ordner /aaa
            </a>
            <a
              href="/lernos"
              onClick={(e) => {
                e.preventDefault();
                navigateToLernOs('auto');
              }}
              className="hover:text-white transition-colors"
            >
              LernOS Studio
            </a>
            <a href="#faq" className="hover:text-white transition-colors">
              FAQ
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
