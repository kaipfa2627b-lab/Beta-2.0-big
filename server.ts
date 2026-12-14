import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

const APK_STORAGE_DIR = path.resolve(__dirname, 'uploads', 'apk');
const LIVE_SYNC_DIR = path.resolve(__dirname, 'uploads', 'live-sync');
const AAA_DIR = path.resolve(__dirname, 'aaa');
const ANDROID_PROJECT_DIR = path.resolve(__dirname, 'android-apks');
const SUBSCRIBERS_PATH = path.join(APK_STORAGE_DIR, 'subscribers.json');

const VALID_TARGETS = ['netffly', 'scanner', 'tablet', 'handy'] as const;
type ApkTarget = (typeof VALID_TARGETS)[number];

interface ApkMetadata {
  target: ApkTarget;
  fileName: string;
  version: string;
  minAndroid: string;
  changelog: string;
  sizeBytes: number;
  sha256: string;
  uploadedAt: number;
}

interface AaaFileItem {
  name: string;
  sizeBytes: number;
  sha256: string;
  updatedAt: number;
  downloadUrl: string;
}

interface LiveDocPayload {
  id: string;
  channel: string;
  title: string;
  subject: string;
  content: string;
  googleDocId?: string;
  googleDocUrl?: string;
  imageDataUrl?: string;
  sourceDevice: 'smartphone' | 'tablet';
  syncStatus?: 'local' | 'pending' | 'scanning' | 'synced' | 'docs_linked';
  updatedAt: number;
}

interface LiveScheduleEntryPayload {
  id: string;
  day: number;
  startTime: string;
  endTime: string;
  subject: string;
  ce?: string;
  room: string;
  teacher: string;
  color: string;
  note?: string;
}

interface LiveTimetablePayload {
  channel: string;
  entries: LiveScheduleEntryPayload[];
  sourceDevice: 'smartphone' | 'tablet';
  updatedAt: number;
}

const CURRENT_APP_VERSION = '1.0.9';

interface LivePairRequest {
  requestId: string;
  channel: string;
  fromDevice: 'smartphone' | 'tablet' | 'scanner';
  targetDevice: 'smartphone' | 'tablet' | 'scanner';
  deviceLabel: string;
  status: 'pending' | 'accepted' | 'declined';
  responderDevice?: string;
  createdAt: number;
  updatedAt: number;
}

// Disk-backed live-sync hub for permanent Phone <-> Tablet mirroring
const channelDocs = new Map<string, LiveDocPayload[]>();
const channelTimetables = new Map<string, LiveTimetablePayload>();
const channelClients = new Map<string, Set<Response>>();
const channelPairRequests = new Map<string, Map<string, LivePairRequest>>();

function getPrunedPairRequests(channel: string): LivePairRequest[] {
  const norm = normalizeChannel(channel);
  const map = channelPairRequests.get(norm);
  if (!map) return [];
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, item] of map.entries()) {
    if (item.updatedAt < cutoff) {
      map.delete(id);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

function normalizeChannel(raw: unknown): string {
  return (
    String(raw || 'pfa-26-27b')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9@._-]/g, '') || 'pfa-26-27b'
  );
}

function getChannelFileKey(channel: string): string {
  return normalizeChannel(channel).replace(/[^a-z0-9._-]/g, '_');
}

function loadChannelDocs(channel: string): LiveDocPayload[] {
  const norm = normalizeChannel(channel);
  const cached = channelDocs.get(norm);
  if (cached) return cached;

  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `docs-${getChannelFileKey(norm)}.json`);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as LiveDocPayload[];
      if (Array.isArray(parsed)) {
        channelDocs.set(norm, parsed);
        return parsed;
      }
    }
  } catch {
    // fallback to empty list
  }
  channelDocs.set(norm, []);
  return [];
}

function saveChannelDocs(channel: string, docs: LiveDocPayload[]): void {
  const norm = normalizeChannel(channel);
  const trimmed = docs.slice(0, 50);
  channelDocs.set(norm, trimmed);
  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `docs-${getChannelFileKey(norm)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(trimmed));
  } catch {
    // ignore disk write error
  }
}

function loadChannelTimetable(channel: string): LiveTimetablePayload | null {
  const norm = normalizeChannel(channel);
  if (channelTimetables.has(norm)) {
    return channelTimetables.get(norm) ?? null;
  }

  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `timetable-${getChannelFileKey(norm)}.json`);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as LiveTimetablePayload;
      if (parsed && Array.isArray(parsed.entries)) {
        channelTimetables.set(norm, parsed);
        return parsed;
      }
    }
  } catch {
    // ignore read error
  }
  return null;
}

function saveChannelTimetable(channel: string, payload: LiveTimetablePayload): void {
  const norm = normalizeChannel(channel);
  channelTimetables.set(norm, payload);
  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `timetable-${getChannelFileKey(norm)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(payload));
  } catch {
    // ignore disk write error
  }
}

function broadcastToChannel(channel: string, event: string, data: unknown) {
  const clients = channelClients.get(channel);
  if (!clients) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

function isValidTarget(raw: string): raw is ApkTarget {
  return (VALID_TARGETS as readonly string[]).includes(raw);
}

function getApkPaths(target: ApkTarget) {
  return {
    apkPath: path.join(APK_STORAGE_DIR, `${target}.apk`),
    metaPath: path.join(APK_STORAGE_DIR, `${target}.meta.json`),
  };
}

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function sanitizeSafeFileName(raw: string, fallback = 'app.apk'): string {
  const base = path.basename(raw || fallback).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base === '.' || base === '..') return fallback;
  return base;
}

function listAaaFiles(): AaaFileItem[] {
  ensureDir(AAA_DIR);
  const entries = fs.readdirSync(AAA_DIR, { withFileTypes: true });
  const files: AaaFileItem[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith('.apk') && !lower.endsWith('.zip')) continue;

    const fullPath = path.join(AAA_DIR, entry.name);
    const stat = fs.statSync(fullPath);
    if (stat.size <= 0) continue;

    const buf = fs.readFileSync(fullPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    files.push({
      name: entry.name,
      sizeBytes: stat.size,
      sha256,
      updatedAt: stat.mtimeMs,
      downloadUrl: `/aaa/${encodeURIComponent(entry.name)}`,
    });
  }

  return files.sort((a, b) => b.updatedAt - a.updatedAt);
}

function readApkStatus(target: ApkTarget): {
  target: ApkTarget;
  available: boolean;
  downloadUrl: string | null;
  fileName?: string;
  version?: string;
  minAndroid?: string;
  changelog?: string;
  sizeBytes?: number;
  sha256?: string;
  uploadedAt?: number;
} {
  try {
    const { apkPath, metaPath } = getApkPaths(target);
    if (!fs.existsSync(apkPath) || !fs.existsSync(metaPath)) {
      return { target, available: false, downloadUrl: null };
    }
    const stat = fs.statSync(apkPath);
    if (!stat.isFile() || stat.size === 0) {
      return { target, available: false, downloadUrl: null };
    }
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as ApkMetadata;
    return {
      ...meta,
      target,
      available: true,
      downloadUrl: `/downloads/${target}.apk`,
      sizeBytes: stat.size,
    };
  } catch {
    return { target, available: false, downloadUrl: null };
  }
}

// ==========================================
// PURE NODE STANDARD ZIP ARCHIVE BUILDER
// ==========================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf-8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed);
    const crc = crc32(uncompressed);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function safeParseModelJson<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned || '{}') as T;
}

const ANDROID_ZIP_EXCLUDED_DIRS = new Set(['.gradle', 'build', '.idea', 'captures']);

function collectFilesRecursive(
  baseDir: string,
  currentDir = baseDir
): Array<{ relPath: string; fullPath: string }> {
  if (!fs.existsSync(currentDir)) return [];
  const items = fs.readdirSync(currentDir, { withFileTypes: true });
  const results: Array<{ relPath: string; fullPath: string }> = [];
  for (const item of items) {
    if (item.isDirectory() && ANDROID_ZIP_EXCLUDED_DIRS.has(item.name)) {
      continue;
    }
    const full = path.join(currentDir, item.name);
    if (item.isDirectory()) {
      results.push(...collectFilesRecursive(baseDir, full));
    } else if (item.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      results.push({ relPath: rel, fullPath: full });
    }
  }
  return results;
}

function buildAndroidPackageZip(appUrl?: string): Buffer {
  const validCustomUrl =
    appUrl && /^https?:\/\/[^\s"'<>]+$/i.test(appUrl) ? appUrl : null;
  const defaultAppUrl = (
    process.env.APP_URL ||
    'https://ais-dev-6e7ebjy336pvciy2ufqlfa-44014087917.europe-west1.run.app'
  ).replace(/\/+$/, '');

  const files = collectFilesRecursive(ANDROID_PROJECT_DIR);
  const zipEntries = files.map((file) => {
    let data = fs.readFileSync(file.fullPath);
    if (
      validCustomUrl &&
      (file.relPath === 'gradle.properties' ||
        file.relPath === 'app/build.gradle' ||
        file.relPath === '.github/workflows/build-apks.yml')
    ) {
      const updatedText = data
        .toString('utf-8')
        .replaceAll(defaultAppUrl, validCustomUrl)
        .replaceAll(
          'https://ais-dev-gjxct3nt75g6e3z3amfdl6-560842682919.europe-west2.run.app',
          validCustomUrl
        );
      data = Buffer.from(updatedText, 'utf-8');
    }
    return { name: file.relPath, data };
  });

  return buildZipBuffer(zipEntries);
}

async function startServer() {
  ensureDir(AAA_DIR);
  ensureDir(APK_STORAGE_DIR);
  ensureDir(LIVE_SYNC_DIR);

  const app = express();

  app.use((req, res, next) => {
    if (
      req.path.startsWith('/api/') ||
      req.path.startsWith('/aaa/') ||
      req.path.startsWith('/downloads/')
    ) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, x-apk-filename, x-apk-version, x-apk-min-android, x-apk-changelog'
      );
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
    }
    return next();
  });

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, version: CURRENT_APP_VERSION });
  });

  // Public Supabase client configuration (reads runtime secrets cleanly)
  app.get('/api/cloud/config', (_req: Request, res: Response) => {
    const url = String(
      process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''
    ).trim();
    const anonKey = String(
      process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''
    ).trim();
    const configured =
      /^https:\/\/[a-z0-9-]+\.supabase\.(co|in|net)/i.test(url) &&
      anonKey.length > 20 &&
      !url.includes('YOUR_PROJECT_REF') &&
      !anonKey.includes('YOUR_SUPABASE_ANON_KEY');
    res.json({
      provider: 'supabase',
      configured,
      url: configured ? url : '',
      anonKey: configured ? anonKey : '',
    });
  });

  // Auto-upgrade version check for Web & Android APKs
  app.get('/api/app/version', (_req: Request, res: Response) => {
    const apks: Record<string, ReturnType<typeof readApkStatus>> = {};
    for (const target of VALID_TARGETS) {
      apks[target] = readApkStatus(target);
    }
    res.json({
      ok: true,
      webVersion: CURRENT_APP_VERSION,
      minSupportedVersion: '1.0.5',
      apks,
    });
  });

  // ==========================================
  // LERNOS SCANNER & LIVE DOCS SYNC ENDPOINTS
  // ==========================================

  app.post(
    '/api/scan-worksheet',
    express.json({ limit: '25mb' }),
    async (req: Request, res: Response) => {
      const { imageBase64, mimeType, fileName } = (req.body || {}) as {
        imageBase64?: string;
        mimeType?: string;
        fileName?: string;
      };
      const fallbackTitle =
        String(fileName || '')
          .replace(/\.[^.]+$/, '')
          .trim() || 'Foto-Scan';

      try {
        if (!imageBase64) {
          return res.status(400).json({ error: 'Kein Bild übermittelt.' });
        }

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return res.json({
            title: fallbackTitle,
            subject: 'Foto-Scan',
            content: '',
            ocrUnavailable: true,
            notice:
              'Foto gespeichert & live synchronisiert. Automatische Texterkennung ist ohne aktiven Gemini-Schlüssel deaktiviert – du kannst den Text direkt manuell eingeben.',
          });
        }

        const cleanBase64 = (
          imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64
        ).trim();
        if (!cleanBase64) {
          return res.status(400).json({ error: 'Ungültige oder leere Bilddaten.' });
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const prompt = `Analysiere dieses abfotografierte oder hochgeladene Arbeitsblatt präzise.
Extrahiere den gesamten Inhalt 1:1 in ein sauber strukturiertes, bearbeitbares Dokument auf Deutsch (oder in der Originalsprache des Arbeitsblatts):
- Erkenne einen klaren Dokumenttitel (falls sichtbar die Überschrift des Arbeitsblatts, sonst basierend auf "${fileName || 'Arbeitsblatt'}").
- Erkenne das Schulfach / Thema.
- Übernimm alle Überschriften, Aufgabennummern (z. B. Aufgabe 1, a), b)), Fragestellungen, Aufzählungen, Lückentexte (markiere Lücken deutlich als _____) und Tabellenzeilen vollständig und sauber formatiert, damit man das Arbeitsblatt direkt in Google Docs bearbeiten und ausfüllen kann.
- Füge keine erfundenen Inhalte hinzu.`;

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: mimeType || 'image/jpeg',
                  data: cleanBase64,
                },
              },
              { text: prompt },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: {
                  type: Type.STRING,
                  description: 'Titel des Arbeitsblatts',
                },
                subject: {
                  type: Type.STRING,
                  description: 'Erkanntes Fach oder Thema',
                },
                content: {
                  type: Type.STRING,
                  description:
                    'Vollständiger strukturierter Text des Arbeitsblatts zum Bearbeiten',
                },
              },
              required: ['title', 'subject', 'content'],
            },
          },
        });

        const rawText = response.text ?? '{}';
        const parsed = safeParseModelJson<{
          title?: string;
          subject?: string;
          content?: string;
        }>(rawText);

        return res.json({
          title: parsed.title?.trim() || 'Gescanntes Arbeitsblatt',
          subject: parsed.subject?.trim() || 'Allgemein',
          content: parsed.content?.trim() || '',
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Fehler beim Scannen des Arbeitsblatts.';
        if (
          /quota|billing|resource_exhausted|429|403|permission_denied|api key/i.test(message)
        ) {
          return res.json({
            title: fallbackTitle,
            subject: 'Foto-Scan',
            content: '',
            ocrUnavailable: true,
            notice:
              'Foto gespeichert & live synchronisiert. KI-Texterkennung pausiert (kein KI-Kontingent/Billing) – du kannst das Arbeitsblatt direkt manuell ausfüllen.',
          });
        }
        return res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/scan-timetable',
    express.json({ limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return res.status(503).json({
            error:
              'KI-Stundenplan-Scan benötigt einen aktiven Gemini-API-Schlüssel. Du kannst Stunden jederzeit kostenlos manuell über „+ Stunde“ eintragen.',
          });
        }

        const { imageBase64, mimeType, fileName } = req.body as {
          imageBase64?: string;
          mimeType?: string;
          fileName?: string;
        };

        if (!imageBase64) {
          return res.status(400).json({ error: 'Kein Stundenplan-Bild übermittelt.' });
        }

        const cleanBase64 = (
          imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64
        ).trim();
        if (!cleanBase64) {
          return res.status(400).json({ error: 'Ungültige oder leere Bilddaten.' });
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const prompt = `Analysiere dieses abfotografierte oder hochgeladene Stundenplan-Bild (${fileName || 'Stundenplan'}) präzise.
Extrahiere alle erkennbaren Unterrichtsstunden bzw. Blöcke von Montag bis Freitag:
- day: 0 = Montag, 1 = Dienstag, 2 = Mittwoch, 3 = Donnerstag, 4 = Freitag.
- startTime und endTime im 24-Stunden-Format "HH:MM" (z. B. "08:00", "09:30"). Wenn bei einer Schulstunde nur eine Beginn-Zeit oder Stundennummer sichtbar ist, schätze eine sinnvolle Dauer (z. B. +45 oder +90 Minuten).
- subject: Name des Fachs / Kurses (z. B. Mathematik, Pflegeprozess, Anatomie).
- ce: Falls eine Curriculare Einheit / Modulnummer wie "CE 01", "CE 04" oder "LF 3" sichtbar ist, trage sie hier ein, sonst "".
- room: Raumnummer oder Raumname, falls sichtbar, sonst "".
- teacher: Lehrkraft / Kürzel, falls sichtbar, sonst "".
- note: Eventuelle Zusatzinfo (z. B. A/B-Woche, Gruppe), sonst "".
Überspringe reine Pausen ohne Unterricht und erfinde keine nicht sichtbaren Stunden.`;

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: mimeType || 'image/jpeg',
                  data: cleanBase64,
                },
              },
              { text: prompt },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                entries: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      day: {
                        type: Type.INTEGER,
                        description: 'Wochentag 0=Mo, 1=Di, 2=Mi, 3=Do, 4=Fr',
                      },
                      startTime: {
                        type: Type.STRING,
                        description: 'Startzeit HH:MM',
                      },
                      endTime: {
                        type: Type.STRING,
                        description: 'Endzeit HH:MM',
                      },
                      subject: {
                        type: Type.STRING,
                        description: 'Fachname',
                      },
                      ce: {
                        type: Type.STRING,
                        description: 'Optionaler CE-/Lernfeld-Code',
                      },
                      room: {
                        type: Type.STRING,
                        description: 'Raum',
                      },
                      teacher: {
                        type: Type.STRING,
                        description: 'Lehrkraft oder Kürzel',
                      },
                      note: {
                        type: Type.STRING,
                        description: 'Optionale Notiz',
                      },
                    },
                    required: ['day', 'startTime', 'endTime', 'subject'],
                  },
                },
              },
              required: ['entries'],
            },
          },
        });

        const rawText = response.text ?? '{}';
        const parsed = safeParseModelJson<{
          entries?: Array<{
            day?: number;
            startTime?: string;
            endTime?: string;
            subject?: string;
            ce?: string;
            room?: string;
            teacher?: string;
            note?: string;
          }>;
        }>(rawText);

        const palette = [
          '#0284C7',
          '#059669',
          '#D97706',
          '#7C3AED',
          '#DC2626',
          '#0D9488',
          '#E11D48',
          '#4F46E5',
        ];
        const colorMap = new Map<string, string>();

        const normalizeHHMM = (raw: string | undefined, fallback: string): string => {
          const cleaned = String(raw || '').trim().replace('.', ':');
          const m = cleaned.match(/^(\d{1,2}):(\d{1,2})$/);
          if (m) {
            const hh = Math.min(23, Math.max(0, Number(m[1])));
            const mm = Math.min(59, Math.max(0, Number(m[2])));
            return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
          }
          const digits = cleaned.replace(/\D/g, '');
          if (digits.length === 4) {
            const hh = Math.min(23, Math.max(0, Number(digits.slice(0, 2))));
            const mm = Math.min(59, Math.max(0, Number(digits.slice(2, 4))));
            return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
          }
          return fallback;
        };

        const toMins = (hhmm: string) => {
          const [h, m] = hhmm.split(':').map(Number);
          return (h || 0) * 60 + (m || 0);
        };

        const fromMins = (total: number) => {
          const clamped = Math.min(23 * 60 + 59, Math.max(0, total));
          return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(
            clamped % 60
          ).padStart(2, '0')}`;
        };

        const entries = (parsed.entries ?? [])
          .filter((item) => String(item.subject || '').trim().length > 0)
          .map((item, idx) => {
            const subject = String(item.subject || '').trim();
            const dayNum = Number.isFinite(item.day)
              ? Math.min(4, Math.max(0, Math.round(Number(item.day))))
              : 0;
            const startTime = normalizeHHMM(item.startTime, '08:00');
            let endTime = normalizeHHMM(item.endTime, fromMins(toMins(startTime) + 45));
            if (toMins(endTime) <= toMins(startTime)) {
              endTime = fromMins(toMins(startTime) + 45);
            }

            const colorKey = subject.toLowerCase();
            if (!colorMap.has(colorKey)) {
              colorMap.set(colorKey, palette[colorMap.size % palette.length]);
            }

            return {
              id: `tt_scan_${Date.now()}_${idx}`,
              day: dayNum,
              startTime,
              endTime,
              subject,
              ce: item.ce?.trim() || undefined,
              room: String(item.room || '').trim(),
              teacher: String(item.teacher || '').trim(),
              color: colorMap.get(colorKey)!,
              note: item.note?.trim() || undefined,
            };
          });

        return res.json({ entries });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Fehler beim Scannen des Stundenplans.';
        if (
          /quota|billing|resource_exhausted|429|403|permission_denied|api key/i.test(message)
        ) {
          return res.status(503).json({
            error:
              'KI-Stundenplan-Scan ist ohne Gemini-Kontingent pausiert. Du kannst deinen Stundenplan kostenlos manuell über „+ Stunde“ anlegen.',
          });
        }
        return res.status(500).json({ error: message });
      }
    }
  );

  // ==========================================
  // LERNOS KI-LERNASSISTENT (ALL-ROUND TUTOR)
  // ==========================================

  app.post(
    '/api/ai-tutor',
    express.json({ limit: '2mb' }),
    async (req: Request, res: Response) => {
      try {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return res.status(503).json({
            error:
              'Der KI-Lernassistent ist ohne aktiven Gemini-API-Schlüssel deaktiviert. Alle anderen LernOS-Funktionen (Fachbuch, Collegeblock, Ordner, Hausaufgaben, Stundenplan, Cloud-Sync) funktionieren kostenlos ohne KI.',
          });
        }

        const body = req.body as {
          question?: string;
          history?: Array<{ role?: string; text?: string }>;
          context?: {
            currentLesson?: string;
            scheduleSummary?: string;
            homeworkSummary?: string;
            mappenSummary?: string;
            activeBook?: string;
          };
        };

        const question = String(body?.question || '').trim().slice(0, 4000);
        if (!question) {
          return res.status(400).json({ error: 'Bitte gib eine Frage ein.' });
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const ctxParts: string[] = [];
        if (body.context?.currentLesson) {
          ctxParts.push(`Aktueller/nächster Unterricht: ${String(body.context.currentLesson).slice(0, 300)}`);
        }
        if (body.context?.scheduleSummary) {
          ctxParts.push(`Heutiger Stundenplan: ${String(body.context.scheduleSummary).slice(0, 600)}`);
        }
        if (body.context?.homeworkSummary) {
          ctxParts.push(`Offene Hausaufgaben: ${String(body.context.homeworkSummary).slice(0, 600)}`);
        }
        if (body.context?.mappenSummary) {
          ctxParts.push(`Vorhandene CE-Mappen: ${String(body.context.mappenSummary).slice(0, 400)}`);
        }
        if (body.context?.activeBook) {
          ctxParts.push(`Aktuelles Fachbuch: ${String(body.context.activeBook).slice(0, 200)}`);
        }

        const systemInstruction = `Du bist der integrierte KI-Lernassistent in LernOS (für Ausbildung, Pflege/PFA, Schule und Studium).
Beantworte alle Arten von Fragen präzise, freundlich, verständlich und strukturiert auf Deutsch (außer der Nutzer fragt explizit in einer anderen Sprache).
Du hilfst bei:
- Erklärungen zu Fächern, Pflegewissenschaft, Anatomie, Krankheitsbildern, Kommunikation, Recht, Mathe, Englisch, Deutsch & Prüfungsvorbereitung
- Hausaufgaben-Hilfe (Schritt-für-Schritt-Erklärung, Gliederung, Tipps, Lernkarten, Eselsbrücken — keine bloßen Floskeln)
- Zusammenfassungen, Lernplänen und Formulierungen für Berichte/Dokumentationen
Formatiere Antworten übersichtlich mit kurzen Absätzen und klaren Aufzählungspunkten (kein unnötiger Ballast).
${ctxParts.length > 0 ? `\nAktueller Lernkontext des Nutzers:\n${ctxParts.join('\n')}` : ''}`;

        const cleanHistory = Array.isArray(body.history)
          ? body.history
              .slice(-8)
              .filter(
                (m) =>
                  (m.role === 'user' || m.role === 'assistant') &&
                  typeof m.text === 'string' &&
                  m.text.trim().length > 0
              )
              .map((m) => ({
                role: m.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: String(m.text).trim().slice(0, 3000) }],
              }))
          : [];

        const contents = [
          ...cleanHistory,
          { role: 'user', parts: [{ text: question }] },
        ];

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents,
          config: {
            systemInstruction,
          },
        });

        const answer = (response.text || '').trim();
        if (!answer) {
          return res.status(502).json({
            error: 'Die KI hat keine Antwort zurückgegeben. Bitte versuche es erneut.',
          });
        }

        return res.json({ answer });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Fehler bei der KI-Anfrage.';
        if (
          /quota|billing|resource_exhausted|429|403|permission_denied|api key/i.test(message)
        ) {
          return res.status(503).json({
            error:
              'KI-Kontingent derzeit erschöpft oder kein Billing aktiv. Alle übrigen LernOS-Apps und Cloud-Sync laufen kostenlos weiter.',
          });
        }
        return res.status(500).json({ error: message });
      }
    }
  );

  app.get('/api/live-docs/stream', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write('retry: 2000\n\n');

    if (!channelClients.has(channel)) {
      channelClients.set(channel, new Set());
    }
    channelClients.get(channel)!.add(res);

    const existing = loadChannelDocs(channel);
    res.write(`event: init\ndata: ${JSON.stringify(existing)}\n\n`);

    const existingTimetable = loadChannelTimetable(channel);
    if (existingTimetable) {
      res.write(`event: timetable-init\ndata: ${JSON.stringify(existingTimetable)}\n\n`);
    }

    const activePairRequests = getPrunedPairRequests(channel);
    if (activePairRequests.length > 0) {
      res.write(`event: pair-init\ndata: ${JSON.stringify(activePairRequests)}\n\n`);
    }

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      channelClients.get(channel)?.delete(res);
    });
  });

  // Device Selection & Confirmation Pairing Endpoints
  app.get('/api/live-sync/pair/status', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    return res.json({
      ok: true,
      channel,
      requests: getPrunedPairRequests(channel).slice(0, 10),
    });
  });

  app.post('/api/live-sync/pair', express.json(), (req: Request, res: Response) => {
    const body = req.body as Partial<LivePairRequest>;
    const channel = normalizeChannel(body.channel);
    const validDev = (d: unknown): 'smartphone' | 'tablet' | 'scanner' =>
      d === 'tablet' || d === 'scanner' ? d : 'smartphone';

    const requestId =
      typeof body.requestId === 'string' && body.requestId.trim()
        ? body.requestId.trim().slice(0, 80)
        : `pair_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowTs = Date.now();

    const request: LivePairRequest = {
      requestId,
      channel,
      fromDevice: validDev(body.fromDevice),
      targetDevice: validDev(body.targetDevice),
      deviceLabel: String(body.deviceLabel || 'LernOS Gerät').trim().slice(0, 80),
      status: 'pending',
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    if (!channelPairRequests.has(channel)) {
      channelPairRequests.set(channel, new Map());
    }
    channelPairRequests.get(channel)!.set(requestId, request);
    getPrunedPairRequests(channel);

    broadcastToChannel(channel, 'pair-request', request);
    return res.json({ ok: true, request });
  });

  app.post('/api/live-sync/pair/respond', express.json(), (req: Request, res: Response) => {
    const body = req.body as {
      channel?: string;
      requestId?: string;
      accepted?: boolean;
      responderDevice?: string;
    };
    const channel = normalizeChannel(body.channel);
    const requestId = String(body.requestId || '').trim();
    if (!requestId) {
      return res.status(400).json({ error: 'Ungültige Kopplungs-ID.' });
    }

    if (!channelPairRequests.has(channel)) {
      channelPairRequests.set(channel, new Map());
    }
    const map = channelPairRequests.get(channel)!;
    const prev = map.get(requestId);
    const nowTs = Date.now();

    const updated: LivePairRequest = prev
      ? {
          ...prev,
          status: body.accepted ? 'accepted' : 'declined',
          responderDevice: String(body.responderDevice || prev.targetDevice).slice(0, 60),
          updatedAt: nowTs,
        }
      : {
          requestId,
          channel,
          fromDevice: 'smartphone',
          targetDevice: 'tablet',
          deviceLabel: 'Gekoppeltes Gerät',
          status: body.accepted ? 'accepted' : 'declined',
          responderDevice: String(body.responderDevice || 'tablet').slice(0, 60),
          createdAt: nowTs,
          updatedAt: nowTs,
        };

    map.set(requestId, updated);
    broadcastToChannel(channel, 'pair-response', updated);
    return res.json({ ok: true, request: updated });
  });

  app.post(
    '/api/live-docs/publish',
    express.json({ limit: '25mb' }),
    (req: Request, res: Response) => {
      const body = req.body as Partial<LiveDocPayload>;
      const channel = normalizeChannel(body.channel);
      if (!body.id || !body.title) {
        return res.status(400).json({ error: 'Ungültige Dokumentdaten.' });
      }

      const doc: LiveDocPayload = {
        id: body.id,
        channel,
        title: body.title,
        subject: body.subject || 'Allgemein',
        content: body.content || '',
        googleDocId: body.googleDocId,
        googleDocUrl: body.googleDocUrl,
        imageDataUrl: body.imageDataUrl,
        sourceDevice: body.sourceDevice || 'smartphone',
        syncStatus: body.syncStatus || (body.googleDocId ? 'docs_linked' : 'synced'),
        updatedAt: body.updatedAt || Date.now(),
      };

      const list = loadChannelDocs(channel);
      const next = [doc, ...list.filter((d) => d.id !== doc.id)].slice(0, 50);
      saveChannelDocs(channel, next);

      broadcastToChannel(channel, 'doc-synced', doc);
      return res.json({ ok: true, doc });
    }
  );

  app.delete('/api/live-docs/:channel/:id', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.params.channel);
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ error: 'Ungültige Dokument-ID.' });
    }

    const list = loadChannelDocs(channel);
    const next = list.filter((d) => d.id !== id);
    saveChannelDocs(channel, next);

    broadcastToChannel(channel, 'doc-deleted', { id, channel });
    return res.json({ ok: true, id });
  });

  app.get('/api/live-docs/list', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    return res.json({ docs: loadChannelDocs(channel) });
  });

  app.get('/api/live-timetable/list', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    const existing = loadChannelTimetable(channel);
    return res.json({
      channel,
      entries: existing?.entries ?? null,
      updatedAt: existing?.updatedAt ?? 0,
    });
  });

  app.post(
    '/api/live-timetable/publish',
    express.json({ limit: '5mb' }),
    (req: Request, res: Response) => {
      const body = req.body as Partial<LiveTimetablePayload>;
      const channel = normalizeChannel(body.channel);
      if (!Array.isArray(body.entries)) {
        return res.status(400).json({ error: 'Ungültige Stundenplandaten.' });
      }

      const payload: LiveTimetablePayload = {
        channel,
        entries: body.entries,
        sourceDevice: body.sourceDevice || 'tablet',
        updatedAt: body.updatedAt || Date.now(),
      };

      saveChannelTimetable(channel, payload);
      broadcastToChannel(channel, 'timetable-synced', payload);
      return res.json({ ok: true, updatedAt: payload.updatedAt });
    }
  );

  // ==========================================
  // FOLDER /aaa API & DIRECT FILE DOWNLOADS
  // ==========================================

  app.get('/api/aaa/files', (_req: Request, res: Response) => {
    try {
      return res.json({
        folder: 'aaa',
        files: listAaaFiles(),
      });
    } catch {
      return res.status(500).json({ error: 'Ordner aaa konnte nicht gelesen werden.' });
    }
  });

  app.post(
    '/api/aaa/upload',
    express.raw({
      type: ['application/vnd.android.package-archive', 'application/octet-stream'],
      limit: '150mb',
    }),
    (req: Request, res: Response) => {
      try {
        const buffer = req.body as Buffer;
        if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
          return res.status(400).json({ error: 'Keine gültige APK-Datei empfangen.' });
        }

        const hasZipSignature = buffer[0] === 0x50 && buffer[1] === 0x4b;
        if (!hasZipSignature) {
          return res.status(400).json({
            error:
              'Ungültige Datei: Nur signierte/gültige .apk-Dateien (ZIP-Signatur) sind erlaubt.',
          });
        }

        const rawName = String(req.header('x-apk-filename') || 'app.apk');
        let safeName = sanitizeSafeFileName(rawName, 'app.apk');
        if (!safeName.toLowerCase().endsWith('.apk')) {
          safeName = `${safeName}.apk`;
        }

        ensureDir(AAA_DIR);
        const destPath = path.join(AAA_DIR, safeName);
        fs.writeFileSync(destPath, buffer);

        const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

        // Mirror matching target APKs (netffly, scanner, tablet, handy) into APK_STORAGE_DIR
        const lowerName = safeName.toLowerCase();
        let matchedTarget: ApkTarget | null = null;
        if (lowerName.includes('netffly')) matchedTarget = 'netffly';
        else if (lowerName.includes('scanner')) matchedTarget = 'scanner';
        else if (lowerName.includes('tablet')) matchedTarget = 'tablet';
        else if (lowerName.includes('handy') || lowerName.includes('smartphone')) {
          matchedTarget = 'handy';
        }

        if (matchedTarget) {
          ensureDir(APK_STORAGE_DIR);
          const headerVersion = String(req.header('x-apk-version') || '')
            .trim()
            .slice(0, 32);
          const meta: ApkMetadata = {
            target: matchedTarget,
            fileName: safeName,
            version: headerVersion || CURRENT_APP_VERSION,
            minAndroid: matchedTarget === 'netffly' ? 'Android 9.0+' : 'Android 7.0+',
            changelog: `Über /aaa bereitgestellt (${safeName})`,
            sizeBytes: buffer.length,
            sha256,
            uploadedAt: Date.now(),
          };
          const { apkPath, metaPath } = getApkPaths(matchedTarget);
          fs.writeFileSync(apkPath, buffer);
          fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
        }

        return res.json({
          ok: true,
          file: {
            name: safeName,
            sizeBytes: buffer.length,
            sha256,
            updatedAt: Date.now(),
            downloadUrl: `/aaa/${encodeURIComponent(safeName)}`,
          },
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Datei konnte nicht in aaa gespeichert werden.';
        return res.status(500).json({ error: message });
      }
    }
  );

  app.delete('/api/aaa/files/:name', (req: Request, res: Response) => {
    try {
      const safeName = sanitizeSafeFileName(String(req.params.name || ''), '');
      if (!safeName) {
        return res.status(400).json({ error: 'Ungültiger Dateiname.' });
      }
      const targetPath = path.join(AAA_DIR, safeName);
      if (!targetPath.startsWith(AAA_DIR + path.sep) || !fs.existsSync(targetPath)) {
        return res.status(404).json({ error: 'Datei in aaa nicht gefunden.' });
      }
      fs.unlinkSync(targetPath);

      for (const target of VALID_TARGETS) {
        const st = readApkStatus(target);
        if (st.available && st.fileName === safeName) {
          const { apkPath, metaPath } = getApkPaths(target);
          if (fs.existsSync(apkPath)) fs.unlinkSync(apkPath);
          if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
        }
      }

      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ error: 'Datei konnte nicht gelöscht werden.' });
    }
  });

  app.get('/aaa/lernos-android-apks-builder.zip', (req: Request, res: Response) => {
    try {
      const rawAppUrl = String(req.query.appUrl || '').trim().replace(/\/+$/, '');
      const zipBuffer = buildAndroidPackageZip(rawAppUrl);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="lernos-android-apks-builder.zip"'
      );
      res.setHeader('Content-Length', String(zipBuffer.length));
      return res.send(zipBuffer);
    } catch {
      return res.status(500).json({ error: 'ZIP konnte nicht erstellt werden.' });
    }
  });

  app.get('/aaa/:filename', (req: Request, res: Response, next) => {
    const rawParam = String(req.params.filename || '');
    const lower = rawParam.toLowerCase();
    if (!lower.endsWith('.apk') && !lower.endsWith('.zip')) {
      return next();
    }

    const safeName = sanitizeSafeFileName(rawParam, '');
    const filePath = path.join(AAA_DIR, safeName);
    if (!safeName || !filePath.startsWith(AAA_DIR + path.sep) || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Datei im Ordner aaa nicht gefunden.' });
    }

    const stat = fs.statSync(filePath);
    res.setHeader(
      'Content-Type',
      lower.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/zip'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Content-Length', String(stat.size));
    return res.sendFile(filePath);
  });

  // ==========================================
  // MULTI-TARGET APK STATUS & DOWNLOADS
  // ==========================================

  app.get('/api/apks/status', (_req: Request, res: Response) => {
    const map: Record<string, ReturnType<typeof readApkStatus>> = {};
    for (const target of VALID_TARGETS) {
      map[target] = readApkStatus(target);
    }
    return res.json(map);
  });

  app.get('/api/apk/status', (_req: Request, res: Response) => {
    return res.json(readApkStatus('netffly'));
  });

  const handleApkUpload = (target: ApkTarget, req: Request, res: Response) => {
    try {
      const buffer = req.body as Buffer;
      if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
        return res.status(400).json({ error: 'Keine gültige APK-Datei empfangen.' });
      }

      const hasZipSignature = buffer[0] === 0x50 && buffer[1] === 0x4b;
      if (!hasZipSignature) {
        return res.status(400).json({
          error:
            'Die hochgeladene Datei besitzt keine gültige APK-/ZIP-Signatur (.apk erforderlich).',
        });
      }

      const defaultName =
        target === 'netffly'
          ? 'netffly.apk'
          : `LernOS-${target.charAt(0).toUpperCase() + target.slice(1)}.apk`;
      const rawName = String(req.header('x-apk-filename') || defaultName);
      let safeName = sanitizeSafeFileName(rawName, defaultName);
      if (!safeName.toLowerCase().endsWith('.apk')) {
        safeName = `${safeName}.apk`;
      }
      const version =
        String(req.header('x-apk-version') || CURRENT_APP_VERSION)
          .trim()
          .slice(0, 32) || CURRENT_APP_VERSION;
      const minAndroid =
        String(req.header('x-apk-min-android') || 'Android 9.0+').trim().slice(0, 32) ||
        'Android 9.0+';
      const rawChangelog = String(req.header('x-apk-changelog') || 'Direktes Android-Release.');
      let changelog = rawChangelog;
      try {
        changelog = decodeURIComponent(rawChangelog);
      } catch {
        changelog = rawChangelog;
      }
      changelog = changelog.slice(0, 500);

      ensureDir(APK_STORAGE_DIR);
      ensureDir(AAA_DIR);
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const meta: ApkMetadata = {
        target,
        fileName: safeName,
        version,
        minAndroid,
        changelog,
        sizeBytes: buffer.length,
        sha256,
        uploadedAt: Date.now(),
      };

      const { apkPath, metaPath } = getApkPaths(target);
      fs.writeFileSync(apkPath, buffer);
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

      fs.writeFileSync(path.join(AAA_DIR, safeName), buffer);

      return res.json({
        ...meta,
        available: true,
        downloadUrl: `/downloads/${target}.apk`,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'APK konnte nicht gespeichert werden.';
      return res.status(500).json({ error: message });
    }
  };

  app.post(
    '/api/apks/:target/upload',
    express.raw({
      type: ['application/vnd.android.package-archive', 'application/octet-stream'],
      limit: '150mb',
    }),
    (req: Request, res: Response) => {
      const target = String(req.params.target || '');
      if (!isValidTarget(target)) {
        return res.status(400).json({ error: 'Unbekanntes APK-Ziel.' });
      }
      return handleApkUpload(target, req, res);
    }
  );

  app.post(
    '/api/apk/upload',
    express.raw({
      type: ['application/vnd.android.package-archive', 'application/octet-stream'],
      limit: '150mb',
    }),
    (req: Request, res: Response) => handleApkUpload('netffly', req, res)
  );

  app.delete('/api/apks/:target', (req: Request, res: Response) => {
    const target = String(req.params.target || '');
    if (!isValidTarget(target)) {
      return res.status(400).json({ error: 'Unbekanntes APK-Ziel.' });
    }
    try {
      const status = readApkStatus(target);
      const { apkPath, metaPath } = getApkPaths(target);
      if (fs.existsSync(apkPath)) fs.unlinkSync(apkPath);
      if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
      if (status.fileName) {
        const mirroredPath = path.join(AAA_DIR, sanitizeSafeFileName(status.fileName, ''));
        if (mirroredPath.startsWith(AAA_DIR + path.sep) && fs.existsSync(mirroredPath)) {
          fs.unlinkSync(mirroredPath);
        }
      }
      return res.json({ ok: true, target, available: false });
    } catch {
      return res.status(500).json({ error: 'APK konnte nicht entfernt werden.' });
    }
  });

  app.delete('/api/apk', (_req: Request, res: Response) => {
    try {
      const status = readApkStatus('netffly');
      const { apkPath, metaPath } = getApkPaths('netffly');
      if (fs.existsSync(apkPath)) fs.unlinkSync(apkPath);
      if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
      if (status.fileName) {
        const mirroredPath = path.join(AAA_DIR, sanitizeSafeFileName(status.fileName, ''));
        if (mirroredPath.startsWith(AAA_DIR + path.sep) && fs.existsSync(mirroredPath)) {
          fs.unlinkSync(mirroredPath);
        }
      }
      return res.json({ ok: true, available: false });
    } catch {
      return res.status(500).json({ error: 'APK konnte nicht entfernt werden.' });
    }
  });

  app.get('/downloads/:target.apk', (req: Request, res: Response) => {
    const target = String(req.params.target || '');
    if (!isValidTarget(target)) {
      return res.status(404).json({ error: 'Unbekanntes APK-Ziel.' });
    }
    const status = readApkStatus(target);
    if (!status.available) {
      return res.status(404).json({
        error: `Derzeit ist keine APK-Datei für "${target}" hinterlegt.`,
      });
    }
    const { apkPath } = getApkPaths(target);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${status.fileName || `${target}.apk`}"`
    );
    res.setHeader('Content-Length', String(status.sizeBytes || 0));
    return res.sendFile(apkPath);
  });

  app.get('/downloads/lernos-android-apks-builder.zip', (req: Request, res: Response) => {
    try {
      const rawAppUrl = String(req.query.appUrl || '').trim().replace(/\/+$/, '');
      const zipBuffer = buildAndroidPackageZip(rawAppUrl);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="lernos-android-apks-builder.zip"'
      );
      res.setHeader('Content-Length', String(zipBuffer.length));
      return res.send(zipBuffer);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'ZIP-Archiv konnte nicht erstellt werden.';
      return res.status(500).json({ error: message });
    }
  });

  app.post('/api/release-notify', express.json(), (req: Request, res: Response) => {
    const email = String((req.body as { email?: string })?.email || '')
      .trim()
      .toLowerCase();
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    if (!emailValid) {
      return res.status(400).json({ error: 'Bitte gib eine gültige E-Mail-Adresse ein.' });
    }

    try {
      ensureDir(APK_STORAGE_DIR);
      let list: Array<{ email: string; createdAt: number }> = [];
      if (fs.existsSync(SUBSCRIBERS_PATH)) {
        list = JSON.parse(fs.readFileSync(SUBSCRIBERS_PATH, 'utf-8')) as Array<{
          email: string;
          createdAt: number;
        }>;
      }
      if (!list.some((item) => item.email === email)) {
        list.push({ email, createdAt: Date.now() });
        fs.writeFileSync(SUBSCRIBERS_PATH, JSON.stringify(list, null, 2));
      }
      return res.json({ ok: true, email });
    } catch {
      return res.status(500).json({ error: 'Anmeldung konnte nicht gespeichert werden.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.all('/api/*', (_req: Request, res: Response) => {
      return res.status(404).json({ error: 'API-Endpunkt nicht gefunden.' });
    });
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
