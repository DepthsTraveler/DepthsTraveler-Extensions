/**
 * Parts of one series usually share an artist and a title up to a part
 * number: "Adult time", "Adult time 2"; "Heaven or Hell 2: A Devilish Angel's
 * Love Story", "Heaven or Hell 2.5: The Love War...". This splits a title into
 * that shared start and the part number.
 */
const PART = /^(.*?)[\s:,\-–]+(?:(?:part|chapter|ch\.?|vol\.?|volume|episode|ep\.?|book|issue|#)\s*)?(\d+(?:\.\d+)?)(?=$|[\s:,.\-–!?)])/i;
const ROMAN_PART = /^(.*?)[\s:,\-–]+(?:part|chapter|vol\.?|volume|episode|book)\s+([ivx]+)\b/i;

function simple(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/&#0?39;|['’]/g, "").replace(/[^a-z0-9]/g, "");
}

function roman(text: string): number {
  const values: Record<string, number> = { i: 1, v: 5, x: 10 };
  let total = 0;
  const chars = text.toLowerCase().split("");
  chars.forEach((c, i) => {
    const v = values[c] ?? 0;
    const next = values[chars[i + 1] ?? ""] ?? 0;
    total += v < next ? -v : v;
  });
  return total;
}

export function seriesKey(title: string): { base: string; part: number | undefined } {
  const clean = title.replace(/&#0?39;/g, "'").trim();
  const r = clean.match(ROMAN_PART);
  if (r?.[1] && simple(r[1]).length >= 3) return { base: simple(r[1]), part: roman(r[2] ?? "") };
  const m = clean.match(PART);
  if (m?.[1] && simple(m[1]).length >= 3) return { base: simple(m[1]), part: Number(m[2]) };
  return { base: simple(clean), part: undefined };
}
