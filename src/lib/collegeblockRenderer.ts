import type { NotebookPage, PaperTone, PaperType, Stroke } from '../types/os';

export const COLLEGEBLOCK_LOGICAL_W = 1200;
export const COLLEGEBLOCK_LOGICAL_H = 1600;

export function drawPaperBackground(
  ctx: CanvasRenderingContext2D,
  paperType: PaperType,
  paperTone: PaperTone
): void {
  ctx.save();
  ctx.fillStyle = paperTone === 'creme' ? '#FAF7EF' : '#FFFFFF';
  ctx.fillRect(0, 0, COLLEGEBLOCK_LOGICAL_W, COLLEGEBLOCK_LOGICAL_H);

  const edgeGrad = ctx.createLinearGradient(0, 0, 36, 0);
  edgeGrad.addColorStop(0, 'rgba(15, 23, 42, 0.04)');
  edgeGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, 36, COLLEGEBLOCK_LOGICAL_H);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(76, 128);
  ctx.lineTo(COLLEGEBLOCK_LOGICAL_W - 48, 128);
  ctx.stroke();

  if (paperType === 'liniert') {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.lineWidth = 1.3;
    for (let y = 188; y <= COLLEGEBLOCK_LOGICAL_H - 64; y += 54) {
      ctx.beginPath();
      ctx.moveTo(76, y);
      ctx.lineTo(COLLEGEBLOCK_LOGICAL_W - 48, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(225, 29, 72, 0.34)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(156, 48);
    ctx.lineTo(156, COLLEGEBLOCK_LOGICAL_H - 48);
    ctx.stroke();
  } else if (paperType === 'kariert') {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.36)';
    ctx.lineWidth = 1.1;
    const step = 36;
    for (let x = 96; x <= COLLEGEBLOCK_LOGICAL_W - 48; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 144);
      ctx.lineTo(x, COLLEGEBLOCK_LOGICAL_H - 64);
      ctx.stroke();
    }
    for (let y = 144; y <= COLLEGEBLOCK_LOGICAL_H - 64; y += step) {
      ctx.beginPath();
      ctx.moveTo(96, y);
      ctx.lineTo(COLLEGEBLOCK_LOGICAL_W - 48, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(225, 29, 72, 0.32)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(168, 48);
    ctx.lineTo(168, COLLEGEBLOCK_LOGICAL_H - 48);
    ctx.stroke();
  } else if (paperType === 'punktiert') {
    ctx.fillStyle = 'rgba(100, 116, 139, 0.45)';
    const step = 38;
    for (let x = 96; x <= COLLEGEBLOCK_LOGICAL_W - 54; x += step) {
      for (let y = 166; y <= COLLEGEBLOCK_LOGICAL_H - 64; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const punchYs = [250, 590, 1010, 1350];
  for (const py of punchYs) {
    ctx.fillStyle = paperTone === 'creme' ? '#ECE6D6' : '#E2E8F0';
    ctx.beginPath();
    ctx.arc(42, py, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  ctx.restore();
}

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke): void {
  if (stroke.points.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = 0.34;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
  } else {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
  }

  const pts = stroke.points;

  if (stroke.tool === 'line' && pts.length >= 2) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (pts.length === 1) {
    ctx.fillStyle = stroke.color;
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, stroke.width / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const hasPressure =
    stroke.tool === 'pen' &&
    pts.some((p) => typeof p.p === 'number' && p.p > 0 && p.p !== 0.5);

  if (!hasPressure) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  } else {
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const pressure = curr.p ?? 0.5;
      const factor = 0.55 + pressure * 0.9;
      ctx.lineWidth = Math.max(1, stroke.width * factor);
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.stroke();
    }
  }

  ctx.restore();
}

export function renderNotebookPageToDataUrl(
  page: NotebookPage,
  options?: { mimeType?: 'image/png' | 'image/jpeg'; quality?: number; scale?: number }
): string {
  const scale = options?.scale ?? 1;
  const w = Math.round(COLLEGEBLOCK_LOGICAL_W * scale);
  const h = Math.round(COLLEGEBLOCK_LOGICAL_H * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.save();
  if (scale !== 1) ctx.scale(scale, scale);

  drawPaperBackground(ctx, page.paperType, page.paperTone);

  for (const s of page.strokes) {
    if (s.tool === 'highlighter') drawStroke(ctx, s);
  }
  for (const s of page.strokes) {
    if (s.tool !== 'highlighter') drawStroke(ctx, s);
  }

  ctx.fillStyle = '#334155';
  ctx.font = '600 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillText((page.title || 'Collegeblock').slice(0, 48), 174, 96);

  ctx.fillStyle = '#64748B';
  ctx.font = '500 22px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(page.dateLabel || '', COLLEGEBLOCK_LOGICAL_W - 56, 96);
  ctx.textAlign = 'left';
  ctx.fillText(`S. ${page.pageNumber}`, 84, 96);
  ctx.restore();

  const out = canvas.toDataURL(options?.mimeType ?? 'image/jpeg', options?.quality ?? 0.88);
  canvas.width = 0;
  canvas.height = 0;
  return out;
}
