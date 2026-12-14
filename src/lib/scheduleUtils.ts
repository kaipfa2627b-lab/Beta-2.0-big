import type { ScheduleDay, ScheduleEntry } from '../types/os';

export const WEEKDAYS_FULL = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];
export const WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr'];

export function getTodayScheduleDay(now: Date = new Date()): ScheduleDay {
  const day = now.getDay(); // 0 = Sun, 1 = Mon .. 5 = Fri, 6 = Sat
  if (day >= 1 && day <= 5) {
    return (day - 1) as ScheduleDay;
  }
  return 0; // Default to Monday on weekend
}

export function isWeekendToday(now: Date = new Date()): boolean {
  const day = now.getDay();
  return day === 0 || day === 6;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export interface LiveScheduleStatus {
  currentLesson: ScheduleEntry | null;
  nextLesson: ScheduleEntry | null;
  todayEntries: ScheduleEntry[];
  isWeekend: boolean;
}

export function getLiveScheduleStatus(
  entries: ScheduleEntry[],
  now: Date = new Date()
): LiveScheduleStatus {
  const jsDay = now.getDay();
  const isWeekend = jsDay === 0 || jsDay === 6;
  const targetDay: ScheduleDay = isWeekend ? 0 : ((jsDay - 1) as ScheduleDay);

  const todayEntries = entries
    .filter((e) => e.day === targetDay)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  if (isWeekend) {
    return {
      currentLesson: null,
      nextLesson: todayEntries[0] ?? null,
      todayEntries,
      isWeekend: true,
    };
  }

  const nowMins = now.getHours() * 60 + now.getMinutes();

  const currentLesson =
    todayEntries.find(
      (e) => nowMins >= toMinutes(e.startTime) && nowMins < toMinutes(e.endTime)
    ) ?? null;

  const nextLesson =
    todayEntries.find((e) => toMinutes(e.startTime) > nowMins) ?? null;

  return {
    currentLesson,
    nextLesson,
    todayEntries,
    isWeekend: false,
  };
}
