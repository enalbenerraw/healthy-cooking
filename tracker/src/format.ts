import type { FdcNutrients } from '@healthy-cooking/shared';

/** Compact one-liner of nutrient values, with a "(per 100g)" suffix. */
export function formatNutrients(n: FdcNutrients): string {
  const parts: string[] = [];
  parts.push(n.kcal !== undefined ? `${Math.round(n.kcal)} kcal` : 'kcal:?');
  parts.push(n.protein_g !== undefined ? `${n.protein_g.toFixed(1)}g P` : 'P:?');
  parts.push(n.carbs_g !== undefined ? `${n.carbs_g.toFixed(1)}g C` : 'C:?');
  parts.push(n.fat_g !== undefined ? `${n.fat_g.toFixed(1)}g F` : 'F:?');
  parts.push(n.fiber_g !== undefined ? `${n.fiber_g.toFixed(1)}g Fi` : 'Fi:?');
  return `${parts.join(' · ')}  (per 100g)`;
}

/** Right-pad to a fixed width for column-style terminal output. */
export function pad(text: string, width: number): string {
  if (text.length >= width) return text;
  return text + ' '.repeat(width - text.length);
}
