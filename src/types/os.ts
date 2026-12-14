export type AppId =
  | 'fachbuch'
  | 'collegeblock'
  | 'stundenplan'
  | 'ordner'
  | 'scanner'
  | 'hausaufgaben'
  | 'ki';

export type DeviceMode = 'auto' | 'tablet' | 'smartphone';

export type ThemeMode = 'light' | 'dark';

export interface BookRecord {
  id: string;
  title: string;
  fileName: string;
  pageCount: number;
  renderedPages: number;
  lastPage: number;
  bookmarks: number[];
  uploadedAt: number;
  fileSize: number;
  coverDataUrl?: string;
}

export interface BookPageRecord {
  id: string; // `${bookId}_p_${pageNumber}`
  bookId: string;
  pageNumber: number;
  imageBlob: Blob;
}

export type PaperType = 'liniert' | 'kariert' | 'punktiert' | 'blanko';
export type PaperTone = 'weiss' | 'creme';
export type ToolType = 'pen' | 'highlighter' | 'line' | 'eraser' | 'pan';

export interface StrokePoint {
  x: number; // Logical 0..1200
  y: number; // Logical 0..1600
  p?: number; // Pressure 0..1
}

export interface Stroke {
  id: string;
  tool: 'pen' | 'highlighter' | 'line';
  color: string;
  width: number;
  points: StrokePoint[];
}

export interface Notebook {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  updatedAt: number;
}

export interface NotebookPage {
  id: string;
  notebookId: string;
  pageNumber: number;
  title: string;
  dateLabel: string;
  paperType: PaperType;
  paperTone: PaperTone;
  strokes: Stroke[];
  thumbnailDataUrl?: string;
  updatedAt: number;
}

export type ScheduleDay = 0 | 1 | 2 | 3 | 4; // 0 = Montag .. 4 = Freitag

export interface ScheduleEntry {
  id: string;
  day: ScheduleDay;
  startTime: string; // "HH:MM"
  endTime: string;   // "HH:MM"
  subject: string;
  ce?: string;       // z.B. "CE 01"
  room: string;
  teacher: string;
  color: string;
  note?: string;
}

export interface MappeNote {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  imageDataUrl?: string;
  attachmentType?: 'note' | 'collegeblock' | 'scan' | 'pdf' | 'doc';
  notebookName?: string;
  pageNumber?: number;
  attachmentName?: string;
  attachmentDataUrl?: string;
}

export interface OrdnerMappe {
  id: string;
  ce: string;       // z.B. "CE 01" oder "CE Pflege"
  subject: string;  // z.B. "Mathematik" oder CE-Fachname
  teacher: string;  // z.B. "Hr. Weber"
  color: string;
  notes: MappeNote[];
  createdAt: number;
  updatedAt: number;
}

export type HomeworkPriority = 'normal' | 'hoch';

export interface HomeworkItem {
  id: string;
  title: string;
  subject: string;
  ce?: string;
  dueDate: string; // "YYYY-MM-DD"
  dueTime?: string; // "HH:MM"
  notes?: string;
  priority: HomeworkPriority;
  completed: boolean;
  color?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AiTutorMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
}

export interface ScannedDocRecord {
  id: string;
  title: string;
  subject: string;
  content: string;
  googleDocId?: string;
  googleDocUrl?: string;
  imageDataUrl?: string;
  attachmentType?: 'scan' | 'pdf' | 'doc';
  attachmentName?: string;
  attachmentDataUrl?: string;
  sourceDevice: 'smartphone' | 'tablet';
  syncStatus: 'local' | 'pending' | 'scanning' | 'synced' | 'docs_linked';
  createdAt: number;
  updatedAt: number;
}

export interface WindowLayoutState {
  openApps: AppId[];
  focusedApp: AppId | null;
  minimizedApps: AppId[];
  splitMode: boolean; // Tablet/Desktop side-by-side: Fachbuch + Collegeblock
}

export interface LivePairRequest {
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
