import type { ComicInfo } from "./parser";

export const LANGUAGES = [
  { id: "all", title: "All languages" },
  { id: "english", title: "English" },
  { id: "russian", title: "Russian" },
  { id: "german", title: "German" },
  { id: "chinese", title: "Chinese" },
  { id: "japanese", title: "Japanese" },
  { id: "korean", title: "Korean" },
];

/**
 * A comic's language, from (in order) the uploads language field, the
 * "Comics Russian/Deutsch/Chinese" breadcrumb, or the alphabet most of its
 * title is written in. Anything else counts as English.
 */
export function comicLanguage(info: ComicInfo): string {
  const field = (info.languageField ?? "").toLowerCase();
  for (const lang of ["english", "russian", "german", "chinese", "japanese", "korean"]) {
    if (field.includes(lang)) return lang;
  }
  if (field.includes("deutsch")) return "german";
  if (field) return "other";

  const crumbs = info.crumbs.join(" ").toLowerCase();
  if (/comics russian|russian/.test(crumbs)) return "russian";
  if (/deutsch|german/.test(crumbs)) return "german";
  if (/chinese/.test(crumbs)) return "chinese";

  const title = info.title;
  const count = (re: RegExp) => (title.match(re) ?? []).length;
  const latin = count(/[A-Za-z]/g);
  const kana = count(/[぀-ヿ]/g);
  const hangul = count(/[가-힯]/g);
  const cyrillic = count(/[Ѐ-ӿ]/g);
  const han = count(/[一-鿿]/g);
  if (kana + hangul + cyrillic + han > latin) {
    if (kana) return "japanese";
    if (hangul) return "korean";
    if (cyrillic) return "russian";
    return "chinese";
  }
  return "english";
}
