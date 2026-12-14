import { getApiUrl } from './apiBase';
import { getLiveScheduleStatus } from './scheduleUtils';
import type {
  AiTutorMessage,
  BookRecord,
  HomeworkItem,
  OrdnerMappe,
  ScheduleEntry,
} from '../types/os';

const AI_HISTORY_STORAGE_KEY = 'lernos_ai_tutor_history_v1';

export function loadAiTutorHistory(): AiTutorMessage[] {
  try {
    const raw = localStorage.getItem(AI_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AiTutorMessage[];
    return Array.isArray(parsed) ? parsed.slice(-30) : [];
  } catch {
    return [];
  }
}

export function saveAiTutorHistory(messages: AiTutorMessage[]): void {
  try {
    localStorage.setItem(AI_HISTORY_STORAGE_KEY, JSON.stringify(messages.slice(-30)));
  } catch {
    // ignore storage quota errors
  }
}

export function clearAiTutorHistory(): void {
  try {
    localStorage.removeItem(AI_HISTORY_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export interface AiTutorContextInput {
  scheduleEntries: ScheduleEntry[];
  homeworks: HomeworkItem[];
  mappen: OrdnerMappe[];
  activeBook: BookRecord | null;
  now?: Date;
}

export function buildAiTutorContextPayload(input: AiTutorContextInput) {
  const now = input.now ?? new Date();
  const live = getLiveScheduleStatus(input.scheduleEntries, now);

  const currentLesson = live.currentLesson
    ? `${live.currentLesson.ce ? `${live.currentLesson.ce} · ` : ''}${live.currentLesson.subject} (${live.currentLesson.startTime}–${live.currentLesson.endTime}${live.currentLesson.room ? `, Raum ${live.currentLesson.room}` : ''})`
    : live.nextLesson
    ? `Nächste Stunde: ${live.nextLesson.ce ? `${live.nextLesson.ce} · ` : ''}${live.nextLesson.subject} (${live.nextLesson.startTime})`
    : '';

  const scheduleSummary = live.todayEntries
    .slice(0, 6)
    .map((e) => `${e.startTime}-${e.endTime} ${e.ce ? `${e.ce} ` : ''}${e.subject}`)
    .join('; ');

  const openHomeworks = input.homeworks.filter((h) => !h.completed).slice(0, 5);
  const homeworkSummary = openHomeworks
    .map((h) => `${h.title} (${h.subject}, fällig ${h.dueDate})`)
    .join('; ');

  const mappenSummary = input.mappen
    .slice(0, 8)
    .map((m) => `${m.ce}${m.subject ? ` ${m.subject}` : ''}`)
    .join(', ');

  const activeBook = input.activeBook
    ? `${input.activeBook.title} (Seite ${input.activeBook.lastPage}/${input.activeBook.pageCount})`
    : '';

  return {
    currentLesson,
    scheduleSummary,
    homeworkSummary,
    mappenSummary,
    activeBook,
  };
}

export async function askAiTutor(params: {
  question: string;
  history: AiTutorMessage[];
  context: ReturnType<typeof buildAiTutorContextPayload>;
}): Promise<string> {
  const res = await fetch(getApiUrl('/api/ai-tutor'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: params.question,
      history: params.history.slice(-8).map((m) => ({
        role: m.role,
        text: m.text,
      })),
      context: params.context,
    }),
  });

  const ct = res.headers.get('content-type') || '';
  const raw = await res.text();
  let data: { answer?: string; error?: string } = {};
  if (ct.includes('application/json')) {
    try {
      data = JSON.parse(raw) as { answer?: string; error?: string };
    } catch {
      // non-json
    }
  } else {
    throw new Error(
      'KI-Assistent benötigt einen aktiven Backend-Server mit Gemini-API-Key.'
    );
  }

  if (!res.ok) {
    throw new Error(data.error || 'KI-Assistent ist derzeit nicht erreichbar.');
  }

  if (!data.answer || !data.answer.trim()) {
    throw new Error('Die KI hat eine leere Antwort zurückgegeben.');
  }

  return data.answer.trim();
}
