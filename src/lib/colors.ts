export const SUBJECT_COLOR_PALETTE: string[] = [
  '#0284C7', // Himmelblau
  '#2563EB', // Königsblau
  '#1D4ED8', // Kobaltblau
  '#4F46E5', // Indigo
  '#6366F1', // Violettblau
  '#7C3AED', // Violett
  '#9333EA', // Lila
  '#C026D3', // Magenta
  '#DB2777', // Pink
  '#E11D48', // Rosérot
  '#DC2626', // Rot
  '#EA580C', // Orange
  '#F59E0B', // Bernstein
  '#D97706', // Ocker
  '#CA8A04', // Senfgelb
  '#84CC16', // Limette
  '#65A30D', // Olivgrün
  '#16A34A', // Grün
  '#059669', // Smaragd
  '#0D9488', // Petrol
  '#0891B2', // Türkis
  '#0EA5E9', // Hellblau
  '#475569', // Schiefergrau
  '#0F172A', // Nachtblau
];

export function normalizeHexColor(hex: string | undefined, fallback = '#0284C7'): string {
  const trimmed = (hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return fallback;
}
