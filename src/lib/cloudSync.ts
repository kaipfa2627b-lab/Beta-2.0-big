import type {
  HomeworkItem,
  LivePairRequest,
  MappeNote,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleDay,
  ScheduleEntry,
} from '../types/os';
import {
  type CloudUser,
  ensureSupabaseInitialized,
  getSupabaseClient,
} from './supabase';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_YYYYMMDD_RE = /^\d{4}-\d{2}-\d{2}$/;

export function sanitizeCloudId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (VALID_ID_RE.test(cleaned)) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function sanitizeTime(raw: string | undefined, fallback: string): string {
  const val = String(raw || '').trim();
  return TIME_HHMM_RE.test(val) ? val : fallback;
}

function sanitizeColor(raw: string | undefined, fallback = '#0284C7'): string {
  const val = String(raw || '').trim();
  return HEX_COLOR_RE.test(val) ? val : fallback;
}

function sanitizeDateYYYYMMDD(raw: string | undefined): string {
  const val = String(raw || '').trim();
  if (DATE_YYYYMMDD_RE.test(val)) return val;
  return new Date().toISOString().slice(0, 10);
}

function normalizeChannelKey(raw: string): string {
  return (
    String(raw || 'pfa-26-27b')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9@._-]/g, '') || 'pfa-26-27b'
  );
}

export async function upsertUserProfile(user: CloudUser): Promise<void> {
  if (!user.uid || !user.email) return;
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return;

  const email = user.email.trim().slice(0, 254);
  const displayName = (user.displayName || email.split('@')[0] || 'LernOS')
    .trim()
    .slice(0, 120);

  const { error } = await supabase.from('profiles').upsert(
    {
      id: user.uid,
      email,
      display_name: displayName,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  if (error) {
    console.error('Supabase upsertUserProfile error:', error.message);
  }
}

// ==========================================
// SCHEDULE ENTRIES CLOUD SYNC (SUPABASE)
// ==========================================

export async function syncScheduleToCloud(
  uid: string,
  entries: ScheduleEntry[]
): Promise<void> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return;

  const { data: existingRows, error: fetchErr } = await supabase
    .from('schedule_entries')
    .select('id')
    .eq('owner_id', uid);

  if (fetchErr) {
    console.error('Supabase schedule fetch error:', fetchErr.message);
    return;
  }

  const targetIds = new Set<string>();
  const rowsToUpsert = entries.slice(0, 100).map((entry) => {
    const id = sanitizeCloudId(entry.id, 'tt');
    targetIds.add(id);
    return {
      id,
      owner_id: uid,
      day: Number.isFinite(entry.day)
        ? Math.min(4, Math.max(0, Math.round(entry.day)))
        : 0,
      start_time: sanitizeTime(entry.startTime, '08:00'),
      end_time: sanitizeTime(entry.endTime, '09:30'),
      subject: (entry.subject.trim() || 'Unterricht').slice(0, 120),
      ce: (entry.ce || '').trim().slice(0, 60),
      room: (entry.room || '').trim().slice(0, 60),
      teacher: (entry.teacher || '').trim().slice(0, 100),
      color: sanitizeColor(entry.color, '#0284C7'),
      note: (entry.note || '').trim().slice(0, 300),
      updated_at: new Date().toISOString(),
    };
  });

  if (rowsToUpsert.length > 0) {
    const { error: upsertErr } = await supabase
      .from('schedule_entries')
      .upsert(rowsToUpsert, { onConflict: 'owner_id,id' });
    if (upsertErr) {
      console.error('Supabase schedule upsert error:', upsertErr.message);
    }
  }

  const idsToDelete = (existingRows ?? [])
    .map((r) => String((r as { id: string }).id))
    .filter((id) => !targetIds.has(id));

  if (idsToDelete.length > 0) {
    const { error: delErr } = await supabase
      .from('schedule_entries')
      .delete()
      .eq('owner_id', uid)
      .in('id', idsToDelete);
    if (delErr) {
      console.error('Supabase schedule delete error:', delErr.message);
    }
  }
}

export function subscribeCloudSchedule(
  uid: string,
  onData: (entries: ScheduleEntry[]) => void
): () => void {
  let active = true;
  let cleanupChannel: (() => void) | null = null;

  const loadSchedule = async () => {
    const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
    if (!supabase || !active) return;

    const { data, error } = await supabase
      .from('schedule_entries')
      .select('*')
      .eq('owner_id', uid)
      .limit(100);

    if (error || !active) {
      if (error) console.error('Supabase schedule load error:', error.message);
      return;
    }

    const items: ScheduleEntry[] = (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id),
        day: Math.min(4, Math.max(0, Number(r.day) || 0)) as ScheduleDay,
        startTime: String(r.start_time || '08:00'),
        endTime: String(r.end_time || '09:30'),
        subject: String(r.subject || ''),
        ce: r.ce ? String(r.ce) : undefined,
        room: String(r.room || ''),
        teacher: String(r.teacher || ''),
        color: String(r.color || '#0284C7'),
        note: r.note ? String(r.note) : undefined,
      };
    });
    onData(items.sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime)));
  };

  void ensureSupabaseInitialized().then((supabase) => {
    if (!supabase || !active) return;
    void loadSchedule();

    const ch = supabase
      .channel(`user-schedule-${uid}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'schedule_entries',
          filter: `owner_id=eq.${uid}`,
        },
        () => {
          void loadSchedule();
        }
      )
      .subscribe();

    cleanupChannel = () => {
      void supabase.removeChannel(ch);
    };
  });

  return () => {
    active = false;
    cleanupChannel?.();
  };
}

// ==========================================
// SCANNED DOCS CLOUD SYNC (SUPABASE)
// ==========================================

export async function upsertScannedDocToCloud(
  uid: string,
  docRecord: ScannedDocRecord
): Promise<void> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return;

  const id = sanitizeCloudId(docRecord.id, 'scan');
  const syncStatus: ScannedDocRecord['syncStatus'] =
    docRecord.syncStatus === 'local' ||
    docRecord.syncStatus === 'pending' ||
    docRecord.syncStatus === 'scanning' ||
    docRecord.syncStatus === 'synced' ||
    docRecord.syncStatus === 'docs_linked'
      ? docRecord.syncStatus
      : 'synced';

  const { error } = await supabase.from('scanned_docs').upsert(
    {
      id,
      owner_id: uid,
      title: (docRecord.title.trim() || 'Arbeitsblatt').slice(0, 200),
      subject: (docRecord.subject || 'Allgemein').trim().slice(0, 120),
      content: (docRecord.content || '').slice(0, 100000),
      google_doc_id: docRecord.googleDocId ? docRecord.googleDocId.trim().slice(0, 160) : null,
      google_doc_url: docRecord.googleDocUrl ? docRecord.googleDocUrl.trim().slice(0, 500) : null,
      source_device: docRecord.sourceDevice === 'tablet' ? 'tablet' : 'smartphone',
      sync_status: syncStatus,
      created_at: docRecord.createdAt || Date.now(),
      updated_at: docRecord.updatedAt || Date.now(),
    },
    { onConflict: 'owner_id,id' }
  );

  if (error) {
    console.error('Supabase upsertScannedDoc error:', error.message);
  }
}

export async function deleteScannedDocInCloud(uid: string, docIdRaw: string): Promise<void> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return;

  const id = sanitizeCloudId(docIdRaw, 'scan');
  const { error } = await supabase
    .from('scanned_docs')
    .delete()
    .eq('owner_id', uid)
    .eq('id', id);

  if (error) {
    console.error('Supabase deleteScannedDoc error:', error.message);
  }
}

export function subscribeCloudScannedDocs(
  uid: string,
  onData: (docs: ScannedDocRecord[]) => void
): () => void {
  let active = true;
  let cleanupChannel: (() => void) | null = null;

  const loadDocs = async () => {
    const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
    if (!supabase || !active) return;

    const { data, error } = await supabase
      .from('scanned_docs')
      .select('*')
      .eq('owner_id', uid)
      .order('updated_at', { ascending: false })
      .limit(100);

    if (error || !active) {
      if (error) console.error('Supabase scannedDocs load error:', error.message);
      return;
    }

    const items: ScannedDocRecord[] = (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id),
        title: String(r.title || 'Arbeitsblatt'),
        subject: String(r.subject || 'Allgemein'),
        content: String(r.content || ''),
        googleDocId: r.google_doc_id ? String(r.google_doc_id) : undefined,
        googleDocUrl: r.google_doc_url ? String(r.google_doc_url) : undefined,
        sourceDevice: r.source_device === 'tablet' ? 'tablet' : 'smartphone',
        syncStatus: (r.sync_status as ScannedDocRecord['syncStatus']) || 'synced',
        createdAt: Number(r.created_at) || Date.now(),
        updatedAt: Number(r.updated_at) || Date.now(),
      };
    });
    onData(items);
  };

  void ensureSupabaseInitialized().then((supabase) => {
    if (!supabase || !active) return;
    void loadDocs();

    const ch = supabase
      .channel(`user-scanned-docs-${uid}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'scanned_docs',
          filter: `owner_id=eq.${uid}`,
        },
        () => {
          void loadDocs();
        }
      )
      .subscribe();

    cleanupChannel = () => {
      void supabase.removeChannel(ch);
    };
  });

  return () => {
    active = false;
    cleanupChannel?.();
  };
}

// ==========================================
// MEIN ORDNER MAPPEN & NOTES CLOUD SYNC (SUPABASE)
// ==========================================

export async function upsertMappeToCloud(uid: string, mappe: OrdnerMappe): Promise<void> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return;

  const mappeId = sanitizeCloudId(mappe.id, 'mappe');
  const { error: mappeErr } = await supabase.from('mappen').upsert(
    {
      id: mappeId,
      owner_id: uid,
      ce: (mappe.ce.trim() || 'CE').slice(0, 80),
      subject: (mappe.subject || mappe.ce).trim().slice(0, 120),
      teacher: (mappe.teacher || '').trim().slice(0, 100),
      color: sanitizeColor(mappe.color, '#0284C7'),
      created_at: mappe.createdAt || Date.now(),
      updated_at: mappe.updatedAt || Date.now(),
    },
    { onConflict: 'owner_id,id' }
  );

  if (mappeErr) {
    console.error('Supabase upsertMappe error:', mappeErr.message);
    return;
  }

  const { data: existingNotes } = await supabase
    .from('mappe_notes')
    .select('id')
    .eq('owner_id', uid)
    .eq('mappe_id', mappeId);

  const targetNoteIds = new Set<string>();
  const noteRows = mappe.notes.slice(0, 100).map((n) => {
    const noteId = sanitizeCloudId(n.id, 'note');
    targetNoteIds.add(noteId);
    const attType: MappeNote['attachmentType'] =
      n.attachmentType === 'collegeblock' ||
      n.attachmentType === 'scan' ||
      n.attachmentType === 'pdf' ||
      n.attachmentType === 'doc' ||
      n.attachmentType === 'note'
        ? n.attachmentType
        : 'note';
    return {
      id: noteId,
      owner_id: uid,
      mappe_id: mappeId,
      title: (n.title.trim() || 'Notiz').slice(0, 200),
      content: (n.content || '').slice(0, 20000),
      attachment_type: attType,
      notebook_name: n.notebookName ? n.notebookName.trim().slice(0, 120) : null,
      page_number:
        typeof n.pageNumber === 'number' && Number.isFinite(n.pageNumber)
          ? Math.min(9999, Math.max(1, Math.round(n.pageNumber)))
          : null,
      attachment_name: n.attachmentName ? n.attachmentName.trim().slice(0, 200) : null,
      created_at: n.createdAt || Date.now(),
    };
  });

  if (noteRows.length > 0) {
    const { error: noteErr } = await supabase
      .from('mappe_notes')
      .upsert(noteRows, { onConflict: 'owner_id,mappe_id,id' });
    if (noteErr) {
      console.error('Supabase upsert mappe_notes error:', noteErr.message);
    }
  }

  const oldIds = (existingNotes ?? [])
    .map((n) => String((n as { id: string }).id))
    .filter((id) => !targetNoteIds.has(id));

  if (oldIds.length > 0) {
    await supabase
      .from('mappe_notes')
      .delete()
      .eq('owner_id', uid)
      .eq('mappe_id', mappeId)
      .in('id', oldIds);
  }
}

export async function deleteMappeInCloud(uid: string, mappeIdRaw: string): Promise<void> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return;

  const mappeId = sanitizeCloudId(mappeIdRaw, 'mappe');
  const { error } = await supabase
    .from('mappen')
    .delete()
    .eq('owner_id', uid)
    .eq('id', mappeId);

  if (error) {
    console.error('Supabase deleteMappe error:', error.message);
  }
}

export function subscribeCloudMappen(
  uid: string,
  onData: (mappen: OrdnerMappe[]) => void
): () => void {
  let active = true;
  let cleanupChannel: (() => void) | null = null;

  const loadMappen = async () => {
    const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
    if (!supabase || !active) return;

    const [{ data: mappenRows, error: mErr }, { data: notesRows, error: nErr }] =
      await Promise.all([
        supabase
          .from('mappen')
          .select('*')
          .eq('owner_id', uid)
          .order('updated_at', { ascending: false })
          .limit(100),
        supabase
          .from('mappe_notes')
          .select('*')
          .eq('owner_id', uid)
          .order('created_at', { ascending: false })
          .limit(500),
      ]);

    if (mErr || nErr || !active) {
      if (mErr) console.error('Supabase mappen load error:', mErr.message);
      if (nErr) console.error('Supabase mappe_notes load error:', nErr.message);
      return;
    }

    const notesByMappe = new Map<string, MappeNote[]>();
    for (const raw of notesRows ?? []) {
      const r = raw as Record<string, unknown>;
      const mId = String(r.mappe_id);
      const attType = r.attachment_type;
      const note: MappeNote = {
        id: String(r.id),
        title: String(r.title || 'Notiz'),
        content: String(r.content || ''),
        attachmentType:
          attType === 'collegeblock' ||
          attType === 'scan' ||
          attType === 'pdf' ||
          attType === 'doc' ||
          attType === 'note'
            ? attType
            : undefined,
        notebookName: r.notebook_name ? String(r.notebook_name) : undefined,
        pageNumber:
          typeof r.page_number === 'number' && Number.isFinite(r.page_number)
            ? r.page_number
            : undefined,
        attachmentName: r.attachment_name ? String(r.attachment_name) : undefined,
        createdAt: Number(r.created_at) || Date.now(),
      };
      const arr = notesByMappe.get(mId) ?? [];
      arr.push(note);
      notesByMappe.set(mId, arr);
    }

    const list: OrdnerMappe[] = (mappenRows ?? []).map((raw) => {
      const r = raw as Record<string, unknown>;
      const id = String(r.id);
      return {
        id,
        ce: String(r.ce || 'CE'),
        subject: String(r.subject || ''),
        teacher: String(r.teacher || ''),
        color: String(r.color || '#0284C7'),
        notes: notesByMappe.get(id) ?? [],
        createdAt: Number(r.created_at) || Date.now(),
        updatedAt: Number(r.updated_at) || Date.now(),
      };
    });

    onData(list);
  };

  void ensureSupabaseInitialized().then((supabase) => {
    if (!supabase || !active) return;
    void loadMappen();

    const ch = supabase
      .channel(`user-mappen-${uid}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mappen', filter: `owner_id=eq.${uid}` },
        () => {
          void loadMappen();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mappe_notes', filter: `owner_id=eq.${uid}` },
        () => {
          void loadMappen();
        }
      )
      .subscribe();

    cleanupChannel = () => {
      void supabase.removeChannel(ch);
    };
  });

  return () => {
    active = false;
    cleanupChannel?.();
  };
}

// ==========================================
// HAUSAUFGABEN CLOUD SYNC (SUPABASE)
// ==========================================

export async function upsertHomeworkToCloud(uid: string, hw: HomeworkItem): Promise<void> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return;

  const id = sanitizeCloudId(hw.id, 'hw');
  const { error } = await supabase.from('homeworks').upsert(
    {
      id,
      owner_id: uid,
      title: (hw.title.trim() || 'Hausaufgabe').slice(0, 200),
      subject: (hw.subject || 'Allgemein').trim().slice(0, 120),
      ce: hw.ce && hw.ce.trim() ? hw.ce.trim().slice(0, 60) : null,
      due_date: sanitizeDateYYYYMMDD(hw.dueDate),
      due_time: hw.dueTime && TIME_HHMM_RE.test(hw.dueTime.trim()) ? hw.dueTime.trim() : null,
      notes: hw.notes && hw.notes.trim() ? hw.notes.trim().slice(0, 2000) : null,
      priority: hw.priority === 'hoch' ? 'hoch' : 'normal',
      completed: Boolean(hw.completed),
      color: hw.color && HEX_COLOR_RE.test(hw.color.trim()) ? hw.color.trim() : null,
      created_at: hw.createdAt || Date.now(),
      updated_at: hw.updatedAt || Date.now(),
    },
    { onConflict: 'owner_id,id' }
  );

  if (error) {
    console.error('Supabase upsertHomework error:', error.message);
  }
}

export async function deleteHomeworkInCloud(uid: string, hwIdRaw: string): Promise<void> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return;

  const id = sanitizeCloudId(hwIdRaw, 'hw');
  const { error } = await supabase
    .from('homeworks')
    .delete()
    .eq('owner_id', uid)
    .eq('id', id);

  if (error) {
    console.error('Supabase deleteHomework error:', error.message);
  }
}

export function subscribeCloudHomeworks(
  uid: string,
  onData: (homeworks: HomeworkItem[]) => void
): () => void {
  let active = true;
  let cleanupChannel: (() => void) | null = null;

  const loadHomeworks = async () => {
    const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
    if (!supabase || !active) return;

    const { data, error } = await supabase
      .from('homeworks')
      .select('*')
      .eq('owner_id', uid)
      .limit(150);

    if (error || !active) {
      if (error) console.error('Supabase homeworks load error:', error.message);
      return;
    }

    const items: HomeworkItem[] = (data ?? []).map((raw) => {
      const r = raw as Record<string, unknown>;
      return {
        id: String(r.id),
        title: String(r.title || 'Hausaufgabe'),
        subject: String(r.subject || 'Allgemein'),
        ce: r.ce ? String(r.ce) : undefined,
        dueDate: String(r.due_date || new Date().toISOString().slice(0, 10)),
        dueTime: r.due_time ? String(r.due_time) : undefined,
        notes: r.notes ? String(r.notes) : undefined,
        priority: r.priority === 'hoch' ? 'hoch' : 'normal',
        completed: Boolean(r.completed),
        color: r.color ? String(r.color) : undefined,
        createdAt: Number(r.created_at) || Date.now(),
        updatedAt: Number(r.updated_at) || Date.now(),
      };
    });

    onData(
      items.sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        return b.updatedAt - a.updatedAt;
      })
    );
  };

  void ensureSupabaseInitialized().then((supabase) => {
    if (!supabase || !active) return;
    void loadHomeworks();

    const ch = supabase
      .channel(`user-homeworks-${uid}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'homeworks', filter: `owner_id=eq.${uid}` },
        () => {
          void loadHomeworks();
        }
      )
      .subscribe();

    cleanupChannel = () => {
      void supabase.removeChannel(ch);
    };
  });

  return () => {
    active = false;
    cleanupChannel?.();
  };
}

// ==========================================
// SUPABASE CHANNEL LIVE-SYNC (APK <-> TABLET DIRECTLY OVER SUPABASE)
// ==========================================

export async function checkSupabaseSchemaStatus(): Promise<{
  configured: boolean;
  ready: boolean;
  missingSchema: boolean;
  error?: string;
}> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) {
    return { configured: false, ready: false, missingSchema: false };
  }
  const { error } = await supabase.from('live_channel_docs').select('id').limit(1);
  if (!error) {
    return { configured: true, ready: true, missingSchema: false };
  }
  const msg = String(error.message || '');
  const code = String((error as { code?: string }).code || '');
  const missingSchema =
    code === 'PGRST205' ||
    code === '42P01' ||
    /could not find the table|does not exist/i.test(msg);
  return {
    configured: true,
    ready: false,
    missingSchema,
    error: msg,
  };
}

export async function publishLiveDocToSupabase(
  channelRaw: string,
  doc: ScannedDocRecord
): Promise<boolean> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return false;
  const channel = normalizeChannelKey(channelRaw);

  const { error } = await supabase.from('live_channel_docs').upsert(
    {
      channel,
      id: doc.id,
      title: doc.title,
      subject: doc.subject || 'Allgemein',
      content: doc.content || '',
      image_data_url: doc.imageDataUrl ?? null,
      google_doc_id: doc.googleDocId ?? null,
      google_doc_url: doc.googleDocUrl ?? null,
      source_device: doc.sourceDevice || 'smartphone',
      sync_status: doc.syncStatus || (doc.googleDocId ? 'docs_linked' : 'synced'),
      updated_at: doc.updatedAt || Date.now(),
    },
    { onConflict: 'channel,id' }
  );

  return !error;
}

export async function deleteLiveDocInSupabase(
  channelRaw: string,
  id: string
): Promise<boolean> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return false;
  const channel = normalizeChannelKey(channelRaw);
  const { error } = await supabase
    .from('live_channel_docs')
    .delete()
    .eq('channel', channel)
    .eq('id', id);
  return !error;
}

export async function fetchLiveDocsFromSupabase(
  channelRaw: string
): Promise<Partial<ScannedDocRecord>[] | null> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return null;
  const channel = normalizeChannelKey(channelRaw);
  const { data, error } = await supabase
    .from('live_channel_docs')
    .select('*')
    .eq('channel', channel)
    .order('updated_at', { ascending: false })
    .limit(50);

  if (error) return null;
  return (data ?? []).map((raw) => {
    const r = raw as Record<string, unknown>;
    return {
      id: String(r.id),
      title: String(r.title || 'Arbeitsblatt'),
      subject: String(r.subject || 'Allgemein'),
      content: String(r.content || ''),
      imageDataUrl: r.image_data_url ? String(r.image_data_url) : undefined,
      googleDocId: r.google_doc_id ? String(r.google_doc_id) : undefined,
      googleDocUrl: r.google_doc_url ? String(r.google_doc_url) : undefined,
      sourceDevice: r.source_device === 'tablet' ? 'tablet' : 'smartphone',
      syncStatus: (r.sync_status as ScannedDocRecord['syncStatus']) || 'synced',
      updatedAt: Number(r.updated_at) || Date.now(),
    };
  });
}

export async function publishLiveTimetableToSupabase(
  channelRaw: string,
  entries: ScheduleEntry[],
  sourceDevice: 'smartphone' | 'tablet',
  updatedAt: number
): Promise<boolean> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return false;
  const channel = normalizeChannelKey(channelRaw);
  const { error } = await supabase.from('live_channel_timetables').upsert(
    {
      channel,
      entries,
      source_device: sourceDevice,
      updated_at: updatedAt,
    },
    { onConflict: 'channel' }
  );
  return !error;
}

export async function fetchLiveTimetableFromSupabase(
  channelRaw: string
): Promise<{ entries: ScheduleEntry[]; updatedAt: number } | null> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return null;
  const channel = normalizeChannelKey(channelRaw);
  const { data, error } = await supabase
    .from('live_channel_timetables')
    .select('entries,updated_at')
    .eq('channel', channel)
    .maybeSingle();
  if (error || !data) return null;
  const r = data as { entries?: ScheduleEntry[]; updated_at?: number };
  if (!Array.isArray(r.entries)) return null;
  return {
    entries: r.entries,
    updatedAt: Number(r.updated_at) || 0,
  };
}

export async function sendLivePairToSupabase(
  req: LivePairRequest
): Promise<boolean> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return false;
  const channel = normalizeChannelKey(req.channel);
  const { error } = await supabase.from('live_channel_pairs').upsert(
    {
      channel,
      request_id: req.requestId,
      from_device: req.fromDevice,
      target_device: req.targetDevice,
      device_label: req.deviceLabel,
      status: req.status,
      responder_device: req.responderDevice ?? null,
      created_at: req.createdAt,
      updated_at: req.updatedAt,
    },
    { onConflict: 'channel,request_id' }
  );
  return !error;
}

export async function respondLivePairInSupabase(
  channelRaw: string,
  requestId: string,
  accepted: boolean,
  responderDevice: string
): Promise<LivePairRequest | null> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return null;
  const channel = normalizeChannelKey(channelRaw);
  const nowTs = Date.now();
  const { data, error } = await supabase
    .from('live_channel_pairs')
    .update({
      status: accepted ? 'accepted' : 'declined',
      responder_device: responderDevice,
      updated_at: nowTs,
    })
    .eq('channel', channel)
    .eq('request_id', requestId)
    .select('*')
    .maybeSingle();

  if (error || !data) return null;
  const r = data as Record<string, unknown>;
  return {
    requestId: String(r.request_id),
    channel,
    fromDevice:
      r.from_device === 'tablet' || r.from_device === 'scanner'
        ? r.from_device
        : 'smartphone',
    targetDevice:
      r.target_device === 'tablet' || r.target_device === 'scanner'
        ? r.target_device
        : 'smartphone',
    deviceLabel: String(r.device_label || 'LernOS Gerät'),
    status:
      r.status === 'accepted'
        ? 'accepted'
        : r.status === 'declined'
        ? 'declined'
        : 'pending',
    responderDevice: r.responder_device ? String(r.responder_device) : undefined,
    createdAt: Number(r.created_at) || nowTs,
    updatedAt: Number(r.updated_at) || nowTs,
  };
}

export async function fetchLivePairsFromSupabase(
  channelRaw: string
): Promise<LivePairRequest[] | null> {
  const supabase = getSupabaseClient() ?? (await ensureSupabaseInitialized());
  if (!supabase) return null;
  const channel = normalizeChannelKey(channelRaw);
  const cutoff = Date.now() - 10 * 60 * 1000;
  const { data, error } = await supabase
    .from('live_channel_pairs')
    .select('*')
    .eq('channel', channel)
    .gte('updated_at', cutoff)
    .order('updated_at', { ascending: false })
    .limit(10);

  if (error) return null;
  return (data ?? []).map((raw) => {
    const r = raw as Record<string, unknown>;
    return {
      requestId: String(r.request_id),
      channel,
      fromDevice:
        r.from_device === 'tablet' || r.from_device === 'scanner'
          ? r.from_device
          : 'smartphone',
      targetDevice:
        r.target_device === 'tablet' || r.target_device === 'scanner'
          ? r.target_device
          : 'smartphone',
      deviceLabel: String(r.device_label || 'LernOS Gerät'),
      status:
        r.status === 'accepted'
          ? 'accepted'
          : r.status === 'declined'
          ? 'declined'
          : 'pending',
      responderDevice: r.responder_device ? String(r.responder_device) : undefined,
      createdAt: Number(r.created_at) || Date.now(),
      updatedAt: Number(r.updated_at) || Date.now(),
    };
  });
}

export function subscribeSupabaseLiveChannel(
  channelRaw: string,
  callbacks: {
    onConnected: () => void;
    onDoc: (doc: Partial<ScannedDocRecord>) => void;
    onDocDeleted: (id: string) => void;
    onTimetable: (payload: { entries: ScheduleEntry[]; updatedAt: number }) => void;
    onPair: (req: LivePairRequest) => void;
  }
): () => void {
  let active = true;
  let cleanup: (() => void) | null = null;
  const channel = normalizeChannelKey(channelRaw);

  void ensureSupabaseInitialized().then((supabase) => {
    if (!supabase || !active) return;

    const rt = supabase
      .channel(`live-sync-${channel}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'live_channel_docs',
          filter: `channel=eq.${channel}`,
        },
        (payload) => {
          if (!active) return;
          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as { id?: string } | null;
            if (oldRow?.id) callbacks.onDocDeleted(String(oldRow.id));
            return;
          }
          const r = payload.new as Record<string, unknown>;
          if (r?.id) {
            callbacks.onDoc({
              id: String(r.id),
              title: String(r.title || 'Arbeitsblatt'),
              subject: String(r.subject || 'Allgemein'),
              content: String(r.content || ''),
              imageDataUrl: r.image_data_url ? String(r.image_data_url) : undefined,
              googleDocId: r.google_doc_id ? String(r.google_doc_id) : undefined,
              googleDocUrl: r.google_doc_url ? String(r.google_doc_url) : undefined,
              sourceDevice: r.source_device === 'tablet' ? 'tablet' : 'smartphone',
              syncStatus: (r.sync_status as ScannedDocRecord['syncStatus']) || 'synced',
              updatedAt: Number(r.updated_at) || Date.now(),
            });
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'live_channel_timetables',
          filter: `channel=eq.${channel}`,
        },
        (payload) => {
          if (!active) return;
          const r = payload.new as { entries?: ScheduleEntry[]; updated_at?: number };
          if (Array.isArray(r?.entries)) {
            callbacks.onTimetable({
              entries: r.entries,
              updatedAt: Number(r.updated_at) || 0,
            });
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'live_channel_pairs',
          filter: `channel=eq.${channel}`,
        },
        (payload) => {
          if (!active) return;
          const r = payload.new as Record<string, unknown>;
          if (r?.request_id) {
            callbacks.onPair({
              requestId: String(r.request_id),
              channel,
              fromDevice:
                r.from_device === 'tablet' || r.from_device === 'scanner'
                  ? r.from_device
                  : 'smartphone',
              targetDevice:
                r.target_device === 'tablet' || r.target_device === 'scanner'
                  ? r.target_device
                  : 'smartphone',
              deviceLabel: String(r.device_label || 'LernOS Gerät'),
              status:
                r.status === 'accepted'
                  ? 'accepted'
                  : r.status === 'declined'
                  ? 'declined'
                  : 'pending',
              responderDevice: r.responder_device ? String(r.responder_device) : undefined,
              createdAt: Number(r.created_at) || Date.now(),
              updatedAt: Number(r.updated_at) || Date.now(),
            });
          }
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED' && active) {
          callbacks.onConnected();
        }
      });

    cleanup = () => {
      void supabase.removeChannel(rt);
    };
  });

  return () => {
    active = false;
    cleanup?.();
  };
}
