import type { MappeNote, OrdnerMappe } from '../types/os';

function sanitizeFileName(raw: string, fallback = 'Dokument'): string {
  const cleaned = String(raw || fallback)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 96);
  return cleaned || fallback;
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30000);
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const parts = dataUrl.split(',');
  const base64 = (parts[1] || '').trim();
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface NormalizedJpeg {
  jpegBytes: Uint8Array;
  width: number;
  height: number;
}

async function normalizeImageDataUrlToJpeg(dataUrl: string): Promise<NormalizedJpeg> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Bild konnte nicht geladen werden.'));
    el.src = dataUrl;
  });

  const maxW = 1654;
  const maxH = 2339;
  let w = img.naturalWidth || img.width || 1200;
  let h = img.naturalHeight || img.height || 1600;

  if (w > maxW || h > maxH) {
    const ratio = Math.min(maxW / w, maxH / h);
    w = Math.max(1, Math.round(w * ratio));
    h = Math.max(1, Math.round(h * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas-Kontext nicht verfügbar.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const jpegUrl = canvas.toDataURL('image/jpeg', 0.9);
  canvas.width = 0;
  canvas.height = 0;

  return {
    jpegBytes: dataUrlToUint8Array(jpegUrl),
    width: w,
    height: h,
  };
}

function buildPdfFromJpegs(images: NormalizedJpeg[]): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0]; // object 0 unused
  let currentOffset = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    currentOffset += bytes.length;
  };
  const pushText = (txt: string) => {
    pushBytes(encoder.encode(txt));
  };

  pushText('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const pageCount = images.length;
  // Object numbering:
  // 1: Catalog
  // 2: Pages
  // For page i (0..pageCount-1):
  //   pageObj = 3 + i * 3
  //   contentObj = 4 + i * 3
  //   imageObj = 5 + i * 3

  const pageKids: string[] = [];
  for (let i = 0; i < pageCount; i++) {
    pageKids.push(`${3 + i * 3} 0 R`);
  }

  // Obj 1: Catalog
  offsets[1] = currentOffset;
  pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets[2] = currentOffset;
  pushText(`2 0 obj\n<< /Type /Pages /Count ${pageCount} /Kids [ ${pageKids.join(' ')} ] >>\nendobj\n`);

  const a4W = 595.28;
  const a4H = 841.89;

  for (let i = 0; i < pageCount; i++) {
    const img = images[i];
    const pageObjId = 3 + i * 3;
    const contentObjId = 4 + i * 3;
    const imageObjId = 5 + i * 3;

    const scale = Math.min(a4W / img.width, a4H / img.height);
    const drawW = (img.width * scale).toFixed(2);
    const drawH = (img.height * scale).toFixed(2);
    const drawX = ((a4W - Number(drawW)) / 2).toFixed(2);
    const drawY = ((a4H - Number(drawH)) / 2).toFixed(2);

    const contentStream = `q\n${drawW} 0 0 ${drawH} ${drawX} ${drawY} cm\n/Im0 Do\nQ\n`;

    // Page object
    offsets[pageObjId] = currentOffset;
    pushText(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${a4W} ${a4H} ] /Resources << /XObject << /Im0 ${imageObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    // Content stream
    offsets[contentObjId] = currentOffset;
    pushText(
      `${contentObjId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
    );

    // Image XObject
    offsets[imageObjId] = currentOffset;
    pushText(
      `${imageObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(img.jpegBytes);
    pushText('\nendstream\nendobj\n');
  }

  const xrefOffset = currentOffset;
  const totalObjects = 2 + pageCount * 3 + 1;
  pushText(`xref\n0 ${totalObjects}\n`);
  pushText('0000000000 65535 f \n');
  for (let id = 1; id < totalObjects; id++) {
    const off = String(offsets[id] ?? 0).padStart(10, '0');
    pushText(`${off} 00000 n \n`);
  }
  pushText(`trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const blobParts: BlobPart[] = chunks.map((u8) => {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    return copy.buffer;
  });
  return new Blob(blobParts, { type: 'application/pdf' });
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (ctx.measureText(word).width <= maxWidth) {
          current = word;
        } else {
          let slice = '';
          for (const ch of word) {
            if (ctx.measureText(slice + ch).width > maxWidth) {
              if (slice) lines.push(slice);
              slice = ch;
            } else {
              slice += ch;
            }
          }
          current = slice;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function renderTextNoteToPageDataUrls(note: MappeNote, mappeLabel: string): string[] {
  const width = 1240;
  const height = 1754;
  const marginX = 96;
  const contentW = width - marginX * 2;
  const dateLabel = new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(note.createdAt || Date.now()));

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = height;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return [];

  mctx.font = '26px "Segoe UI", Arial, sans-serif';
  const bodyLines = wrapTextLines(mctx, note.content || '(Kein Textinhalt)', contentW);
  measureCanvas.width = 0;
  measureCanvas.height = 0;

  const lineHeight = 38;
  const firstPageStartY = 270;
  const nextPageStartY = 120;
  const bottomLimit = height - 110;

  const pages: string[] = [];
  let lineIndex = 0;
  let pageNum = 1;

  while (lineIndex < bodyLines.length || pageNum === 1) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    let y = pageNum === 1 ? firstPageStartY : nextPageStartY;

    if (pageNum === 1) {
      ctx.fillStyle = '#0284C7';
      ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
      ctx.fillText(mappeLabel || 'LernOS Mein Ordner', marginX, 95);

      ctx.fillStyle = '#64748B';
      ctx.font = '20px "Segoe UI", Arial, sans-serif';
      ctx.fillText(dateLabel, width - marginX - ctx.measureText(dateLabel).width, 95);

      ctx.fillStyle = '#0F172A';
      ctx.font = '700 40px "Segoe UI", Arial, sans-serif';
      const titleLines = wrapTextLines(ctx, note.title || 'Notiz', contentW).slice(0, 2);
      let titleY = 152;
      for (const tl of titleLines) {
        ctx.fillText(tl, marginX, titleY);
        titleY += 48;
      }

      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(marginX, titleY + 4);
      ctx.lineTo(width - marginX, titleY + 4);
      ctx.stroke();

      y = titleY + 50;
    }

    ctx.fillStyle = '#1E293B';
    ctx.font = '26px "Segoe UI", Arial, sans-serif';
    while (lineIndex < bodyLines.length && y <= bottomLimit) {
      ctx.fillText(bodyLines[lineIndex], marginX, y);
      y += lineHeight;
      lineIndex++;
    }

    ctx.fillStyle = '#94A3B8';
    ctx.font = '18px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`Seite ${pageNum}`, marginX, height - 48);

    pages.push(canvas.toDataURL('image/jpeg', 0.92));
    canvas.width = 0;
    canvas.height = 0;
    pageNum++;
    if (lineIndex >= bodyLines.length) break;
  }

  return pages;
}

export function exportDataUrlFile(
  dataUrl: string,
  baseFileName: string,
  extension = 'png'
): void {
  if (!dataUrl) return;
  const cleanExt = extension.replace(/^\./, '').toLowerCase() || 'png';
  const bytes = dataUrlToUint8Array(dataUrl);
  const mime =
    cleanExt === 'jpg' || cleanExt === 'jpeg'
      ? 'image/jpeg'
      : cleanExt === 'pdf'
      ? 'application/pdf'
      : 'image/png';
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  triggerBlobDownload(blob, `${sanitizeFileName(baseFileName)}.${cleanExt}`);
}

export async function exportImagesAsPdf(
  imageDataUrls: string[],
  baseFileName: string
): Promise<void> {
  const validUrls = imageDataUrls.filter((u) => typeof u === 'string' && u.startsWith('data:'));
  if (validUrls.length === 0) return;

  const normalized: NormalizedJpeg[] = [];
  for (const url of validUrls) {
    normalized.push(await normalizeImageDataUrlToJpeg(url));
  }

  const pdfBlob = buildPdfFromJpegs(normalized);
  triggerBlobDownload(pdfBlob, `${sanitizeFileName(baseFileName)}.pdf`);
}

export async function exportMappeNoteAsPdf(
  note: MappeNote,
  mappeLabel: string
): Promise<void> {
  if (note.imageDataUrl) {
    await exportImagesAsPdf([note.imageDataUrl], `${mappeLabel}_${note.title || 'Blatt'}`);
    return;
  }
  const pageUrls = renderTextNoteToPageDataUrls(note, mappeLabel);
  await exportImagesAsPdf(pageUrls, `${mappeLabel}_${note.title || 'Notiz'}`);
}

export async function exportMappeAsPdf(
  mappe: OrdnerMappe,
  mappeLabel: string
): Promise<void> {
  const allPageUrls: string[] = [];
  for (const note of mappe.notes) {
    if (note.imageDataUrl) {
      allPageUrls.push(note.imageDataUrl);
    } else {
      allPageUrls.push(...renderTextNoteToPageDataUrls(note, mappeLabel));
    }
  }
  if (allPageUrls.length === 0) return;
  await exportImagesAsPdf(allPageUrls, `${mappeLabel}_Komplett`);
}

export function exportMappeNoteAsWord(
  note: MappeNote,
  mappeLabel: string
): void {
  const dateLabel = new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(note.createdAt || Date.now()));

  const htmlParagraphs = String(note.content || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line.trim() ? `<p>${escapeHtml(line)}</p>` : '<p><br/></p>'))
    .join('\n');

  const docHtml = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(note.title || 'Notiz')}</title>
<style>
  body { font-family: "Calibri", "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 2.2cm; line-height: 1.5; }
  .meta { color: #0284c7; font-size: 10pt; font-weight: 600; margin-bottom: 6pt; }
  .date { color: #64748b; font-size: 9.5pt; margin-bottom: 14pt; }
  h1 { font-size: 18pt; margin: 0 0 12pt 0; border-bottom: 1pt solid #e2e8f0; padding-bottom: 6pt; }
  p { font-size: 11.5pt; margin: 0 0 6pt 0; }
</style>
</head>
<body>
  <div class="meta">${escapeHtml(mappeLabel || 'LernOS Mein Ordner')}</div>
  <div class="date">${escapeHtml(dateLabel)}</div>
  <h1>${escapeHtml(note.title || 'Notiz')}</h1>
  ${htmlParagraphs}
</body>
</html>`;

  const blob = new Blob(['\uFEFF', docHtml], {
    type: 'application/msword;charset=utf-8',
  });
  triggerBlobDownload(blob, `${sanitizeFileName(`${mappeLabel}_${note.title || 'Notiz'}`)}.doc`);
}
