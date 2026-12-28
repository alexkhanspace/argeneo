/** Découpe un texte collé en étapes (lignes numérotées « 1. », « 2) » ou paragraphes). */
export function splitSteps(text: string): string[] {
  const cleaned = text.replace(/\r/g, '').trim();
  if (!cleaned) return [];
  const numbered = cleaned.split(/\n(?=\s*(?:\d+\s*[.)-]|étape\s*\d+|etape\s*\d+|[-•*])\s*)/i);
  const parts = numbered.length >= 2 ? numbered : cleaned.split(/\n\s*\n|\n/);
  return parts
    .map((p) =>
      p
        .replace(/^\s*(?:\d+\s*[.)-]|étape\s*\d+\s*[:.-]?|etape\s*\d+\s*[:.-]?|[-•*])\s*/i, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}
