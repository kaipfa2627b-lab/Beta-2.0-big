import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  askAiTutor,
  buildAiTutorContextPayload,
  clearAiTutorHistory,
  loadAiTutorHistory,
  saveAiTutorHistory,
} from '../../lib/aiTutorClient';
import type {
  AiTutorMessage,
  BookRecord,
  HomeworkItem,
  OrdnerMappe,
  ScheduleEntry,
} from '../../types/os';

interface KiTutorAppProps {
  scheduleEntries: ScheduleEntry[];
  homeworks: HomeworkItem[];
  mappen: OrdnerMappe[];
  books: BookRecord[];
  activeBookId: string | null;
  initialQuestion?: string | null;
  onInitialQuestionConsumed?: () => void;
  now: Date;
}

export const KiTutorApp: React.FC<KiTutorAppProps> = ({
  scheduleEntries,
  homeworks,
  mappen,
  books,
  activeBookId,
  initialQuestion,
  onInitialQuestionConsumed,
  now,
}) => {
  const [messages, setMessages] = useState<AiTutorMessage[]>(() => loadAiTutorHistory());
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement>(null);

  const activeBook = books.find((b) => b.id === activeBookId) ?? books[0] ?? null;

  const contextPayload = useMemo(
    () =>
      buildAiTutorContextPayload({
        scheduleEntries,
        homeworks,
        mappen,
        activeBook,
        now,
      }),
    [activeBook, homeworks, mappen, now, scheduleEntries]
  );

  const quickPrompts = useMemo(() => {
    const prompts: string[] = [];
    if (contextPayload.currentLesson) {
      prompts.push(`Erkläre mir die wichtigsten Grundlagen zu: ${contextPayload.currentLesson}`);
    }
    const openHw = homeworks.find((h) => !h.completed);
    if (openHw) {
      prompts.push(`Hilf mir Schritt für Schritt bei der Hausaufgabe: "${openHw.title}"`);
    }
    prompts.push('Erstelle mir 5 Prüfungsfragen mit Lösungen zur Pflegeplanung');
    prompts.push('Wie merke ich mir Vitalzeichen-Normwerte am besten?');
    return prompts.slice(0, 4);
  }, [contextPayload.currentLesson, homeworks]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, loading]);

  const sendQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || loading) return;

    setErrorMsg(null);
    const userMsg: AiTutorMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: q,
      createdAt: Date.now(),
    };
    const nextWithUser = [...messages, userMsg];
    setMessages(nextWithUser);
    saveAiTutorHistory(nextWithUser);
    setInput('');
    setLoading(true);

    try {
      const answer = await askAiTutor({
        question: q,
        history: messages,
        context: contextPayload,
      });
      const aiMsg: AiTutorMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: answer,
        createdAt: Date.now(),
      };
      const nextAll = [...nextWithUser, aiMsg];
      setMessages(nextAll);
      saveAiTutorHistory(nextAll);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Anfrage fehlgeschlagen. Bitte erneut versuchen.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialQuestion && initialQuestion.trim()) {
      const q = initialQuestion.trim();
      onInitialQuestionConsumed?.();
      void sendQuestion(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuestion]);

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/70 shrink-0">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
            <span>KI-Lernassistent</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {contextPayload.currentLesson
              ? `Kontext aktiv: ${contextPayload.currentLesson}`
              : 'Fragen zu jedem Fach, Hausaufgaben, Pflege & Prüfungsvorbereitung'}
          </p>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              clearAiTutorHistory();
              setMessages([]);
              setErrorMsg(null);
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Verlauf leeren</span>
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto os-scroll p-4 space-y-3">
        {messages.length === 0 && (
          <div className="max-w-2xl mx-auto mt-4 space-y-4">
            <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
              <div className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
                Frag mich alles rund ums Lernen
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Ich kenne bei Bedarf deinen aktuellen Stundenplan, deine offenen Hausaufgaben
                und deine CE-Mappen — stell einfach eine beliebige Frage.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendQuestion(prompt)}
                  className="text-left p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-violet-400 dark:hover:border-violet-500 text-xs text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap select-text ${
                m.role === 'user'
                  ? 'bg-slate-900 dark:bg-sky-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700'
              }`}
            >
              {m.text}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex justify-start">
            <div className="rounded-2xl px-4 py-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600 dark:text-violet-400" />
              <span>Denke nach…</span>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl px-3.5 py-2.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div ref={listEndRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion(input);
        }}
        className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 flex items-center gap-2 shrink-0"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Frage stellen (z. B. Pflegeprozess, Anatomie, Aufgabe erklären…)"
          className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Senden</span>
        </button>
      </form>
    </div>
  );
};
