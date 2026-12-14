import type { Session, User as SupabaseUser } from '@supabase/supabase-js';
import { isEmbeddedApkHost } from './apiBase';
import {
  type CloudUser,
  ensureSupabaseInitialized,
  getSupabaseClient,
} from './supabase';

export const GOOGLE_DOCS_SCOPES = [
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/drive.file',
];

let cachedAccessToken: string | null = null;

function mapSupabaseUser(user: SupabaseUser | null): CloudUser | null {
  if (!user) return null;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const displayName =
    typeof meta.full_name === 'string'
      ? meta.full_name
      : typeof meta.name === 'string'
      ? meta.name
      : user.email?.split('@')[0] || 'LernOS';

  return {
    uid: user.id,
    email: user.email ?? null,
    displayName,
    emailVerified: Boolean(user.email_confirmed_at || user.confirmed_at || user.email),
  };
}

export function formatGoogleAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();

  if (lower.includes('invalid login credentials')) {
    return 'E-Mail oder Passwort ist nicht korrekt.';
  }
  if (lower.includes('user already registered')) {
    return 'Diese E-Mail-Adresse ist bereits registriert. Bitte melde dich an.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Bitte bestätige zuerst deine E-Mail-Adresse über den Link in deinem Postfach.';
  }
  if (lower.includes('provider is not enabled')) {
    return 'Google-Login ist in diesem Supabase-Projekt unter Authentication > Providers noch nicht aktiviert.';
  }
  if (lower.includes('network') || lower.includes('failed to fetch')) {
    return 'Netzwerkfehler bei der Supabase-Anmeldung. Bitte prüfe deine Internetverbindung.';
  }
  if (msg) return msg;
  return 'Anmeldung fehlgeschlagen. Bitte erneut versuchen.';
}

export const initAuth = (
  onAuthSuccess?: (user: CloudUser, token: string) => void,
  onAuthFailure?: (user: CloudUser | null) => void
) => {
  let active = true;
  let unsubscribeSupabase: (() => void) | null = null;

  const handleSession = (session: Session | null) => {
    if (!active) return;
    const mapped = mapSupabaseUser(session?.user ?? null);
    if (session?.provider_token) {
      cachedAccessToken = session.provider_token;
    }
    if (mapped) {
      if (cachedAccessToken) {
        onAuthSuccess?.(mapped, cachedAccessToken);
      } else {
        onAuthFailure?.(mapped);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null);
    }
  };

  void ensureSupabaseInitialized().then((client) => {
    if (!active) return;
    if (!client) {
      onAuthFailure?.(null);
      return;
    }
    void client.auth.getSession().then(({ data }) => {
      handleSession(data.session ?? null);
    });
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      handleSession(session);
    });
    unsubscribeSupabase = () => sub.subscription.unsubscribe();
  });

  return () => {
    active = false;
    if (unsubscribeSupabase) unsubscribeSupabase();
  };
};

export const googleSignIn = async (): Promise<{
  user: CloudUser;
  accessToken: string;
} | null> => {
  if (isEmbeddedApkHost()) {
    throw new Error(
      'Google-OAuth wird in der lokalen APK-WebView blockiert. Nutze für die APK bitte die E-Mail-Anmeldung oder öffne den Scanner im Chrome-Browser.'
    );
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Keine Internetverbindung für die Anmeldung.');
  }

  const client = await ensureSupabaseInitialized();
  if (!client) {
    throw new Error(
      'Supabase ist noch nicht verbunden. Hinterlege SUPABASE_URL und SUPABASE_ANON_KEY in den Secrets.'
    );
  }

  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      scopes: GOOGLE_DOCS_SCOPES.join(' '),
      redirectTo: typeof window !== 'undefined' ? window.location.href : undefined,
      queryParams: {
        access_type: 'offline',
        prompt: 'select_account',
      },
    },
  });

  if (error) {
    throw error;
  }

  return null;
};

export const emailSignIn = async (
  email: string,
  password: string
): Promise<CloudUser> => {
  const client = await ensureSupabaseInitialized();
  if (!client) {
    throw new Error(
      'Supabase ist noch nicht konfiguriert. Hinterlege SUPABASE_URL und SUPABASE_ANON_KEY.'
    );
  }
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  const mapped = mapSupabaseUser(data.user);
  if (!mapped) throw new Error('Anmeldung fehlgeschlagen.');
  return mapped;
};

export const emailSignUp = async (
  email: string,
  password: string
): Promise<{ user: CloudUser | null; needsEmailConfirmation: boolean }> => {
  const client = await ensureSupabaseInitialized();
  if (!client) {
    throw new Error(
      'Supabase ist noch nicht konfiguriert. Hinterlege SUPABASE_URL und SUPABASE_ANON_KEY.'
    );
  }
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  return {
    user: mapSupabaseUser(data.user),
    needsEmailConfirmation: !data.session,
  };
};

export const getAccessToken = (): string | null => cachedAccessToken;

export const clearAccessToken = (): void => {
  cachedAccessToken = null;
};

export const logout = async () => {
  const client = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (client) {
    await client.auth.signOut();
  }
  cachedAccessToken = null;
};
