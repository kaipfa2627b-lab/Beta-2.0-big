import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getApiUrl } from './apiBase';

export interface CloudUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
}

const SUPABASE_CONFIG_CACHE_KEY = 'lernos_supabase_public_config_v1';

let clientInstance: SupabaseClient | null = null;
let resolvedUrl = '';
let resolvedAnonKey = '';
let initPromise: Promise<SupabaseClient | null> | null = null;

function normalizeSupabaseUrl(raw: string): string {
  return raw.trim().replace(/[./]+$/, '');
}

function isValidSupabaseConfig(url: string, key: string): boolean {
  const cleanUrl = normalizeSupabaseUrl(url);
  const cleanKey = key.trim();
  return (
    /^https:\/\/[a-z0-9-]+\.supabase\.(co|in|net)$/i.test(cleanUrl) &&
    cleanKey.length > 20 &&
    !cleanUrl.includes('YOUR_PROJECT_REF') &&
    !cleanKey.includes('YOUR_SUPABASE_ANON_KEY')
  );
}

function readBuildEnvConfig(): { url: string; anonKey: string } {
  const url = normalizeSupabaseUrl(String(import.meta.env.VITE_SUPABASE_URL || ''));
  const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (isValidSupabaseConfig(url, anonKey)) {
    return { url, anonKey };
  }
  try {
    const raw = localStorage.getItem(SUPABASE_CONFIG_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { url?: string; anonKey?: string };
      if (parsed.url && parsed.anonKey && isValidSupabaseConfig(parsed.url, parsed.anonKey)) {
        return { url: normalizeSupabaseUrl(parsed.url), anonKey: parsed.anonKey.trim() };
      }
    }
  } catch {
    // ignore cache error
  }
  return { url: '', anonKey: '' };
}

function createOrReuseClient(url: string, anonKey: string): SupabaseClient | null {
  const cleanUrl = normalizeSupabaseUrl(url);
  const cleanKey = anonKey.trim();
  if (!isValidSupabaseConfig(cleanUrl, cleanKey)) return null;
  if (clientInstance && resolvedUrl === cleanUrl && resolvedAnonKey === cleanKey) {
    return clientInstance;
  }
  resolvedUrl = cleanUrl;
  resolvedAnonKey = cleanKey;
  clientInstance = createClient(cleanUrl, cleanKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return clientInstance;
}

// Initialize synchronously if Vite build-time or cached env is present
const initial = readBuildEnvConfig();
if (initial.url && initial.anonKey) {
  createOrReuseClient(initial.url, initial.anonKey);
}

export function getSupabaseClient(): SupabaseClient | null {
  return clientInstance;
}

export function getSupabaseUrl(): string {
  return resolvedUrl;
}

export function getSupabaseSqlEditorUrl(): string | null {
  const match = resolvedUrl.match(/^https:\/\/([a-z0-9-]+)\.supabase\./i);
  if (!match?.[1]) return null;
  return `https://supabase.com/dashboard/project/${match[1]}/sql/new`;
}

export function isSupabaseConfigured(): boolean {
  return clientInstance !== null;
}

export async function ensureSupabaseInitialized(): Promise<SupabaseClient | null> {
  if (clientInstance) return clientInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const local = readBuildEnvConfig();
    if (local.url && local.anonKey) {
      return createOrReuseClient(local.url, local.anonKey);
    }

    try {
      const res = await fetch(getApiUrl('/api/cloud/config'), { cache: 'no-store' });
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = (await res.json()) as {
            configured?: boolean;
            url?: string;
            anonKey?: string;
          };
          if (data.configured && data.url && data.anonKey) {
            const client = createOrReuseClient(data.url, data.anonKey);
            if (client) {
              try {
                localStorage.setItem(
                  SUPABASE_CONFIG_CACHE_KEY,
                  JSON.stringify({ url: data.url, anonKey: data.anonKey })
                );
              } catch {
                // ignore storage quota
              }
            }
            return client;
          }
        }
      }
    } catch {
      // ignore unreachable backend in offline/APK mode
    }
    return null;
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
}
