import * as cheerio from "cheerio";

export const BASE = "https://multporn.net";

export interface ListItem {
  /** Site path without the leading slash, e.g. "comics/empress_order". */
  path: string;
  title: string;
  cover: string;
}

export interface ComicInfo {
  title: string;
  cover: string;
  /** Slugs and shown names of every tag. */
  tags: { slug: string; name: string }[];
  authors: string[];
  sections: string[];
  status: "Ongoing" | "Completed";
  /** Address of the gallery's page list; missing for videos, games and series pages. */
  galleryUrl: string | undefined;
}

export interface GalleryPage {
  large: string;
  original: string;
}

function absolute(url: string | undefined): string {
  if (!url) return "";
  if (url.startsWith("//")) return `https:${url}`;
  if (url.startsWith("/")) return `${BASE}${url}`;
  return url;
}

/** Items on the site's list pages (New, Best, Updated, search), both layouts. */
export function parseList(html: string): { items: ListItem[]; hasNext: boolean } {
  const $ = cheerio.load(html);
  const items: ListItem[] = [];
  const seen = new Set<string>();
  $(".view-content .views-field-title a, .view-content td strong a").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    if (!href.startsWith("/") || href.startsWith("//")) return;
    const path = href.slice(1).split("?")[0] ?? "";
    if (!path || seen.has(path)) return;
    seen.add(path);
    const cell = $(el).closest(".views-row, td");
    const img = cell.find("img").first();
    // Lists show some explicit covers through a blurred image style; the
    // comic's own page shows them unblurred, so ask for the normal list size.
    const cover = absolute(img.attr("src")).replace(/\/styles\/blur_[a-z0-9_]+\//, "/styles/search_comics/");
    items.push({ path, title: $(el).text().trim(), cover });
  });
  return { items, hasNext: $(".pager-next a").length > 0 };
}

export function parseComic(html: string): ComicInfo {
  const $ = cheerio.load(html);
  const title = $("h1#page-title").text().trim() || $("title").text().split("|")[0]?.trim() || "";
  const tags: { slug: string; name: string }[] = [];
  // Comics and manga keep tags in a *category* field, gay comics in field-gay-tags.
  $('.field[class*="field-name-field-"][class*="categor"] a[href], .field[class*="field-name-field-"][class*="-tags"] a[href]').each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const slug = href.match(/^\/category[a-z_]*\/([^/?#]+)/)?.[1];
    if (slug) tags.push({ slug: decodeURIComponent(slug), name: $(el).text().trim() });
  });
  const names = (selector: string) =>
    $(selector)
      .find("a")
      .toArray()
      .map((el) => $(el).text().trim())
      .filter(Boolean);
  const authors = names('.field[class*="field-name-field-author"], .field[class*="field-name-field-artist"]');
  // Unfinished comics are also filed under an "Ongoing" section.
  const sectionLinks = $('.field[class*="group"], .field[class*="field-name-field-section"]').find("a").toArray();
  const ongoing = sectionLinks.some((el) => /\/ongoings?\b/i.test($(el).attr("href") ?? ""));
  const sections = sectionLinks
    .filter((el) => !/\/ongoings?\b/i.test($(el).attr("href") ?? ""))
    .map((el) => $(el).text().trim())
    .filter(Boolean);
  const status = ongoing ? "Ongoing" : "Completed";
  const config = html.match(/"configUrl":"([^"]+)"/)?.[1]?.replace(/\\\//g, "/");
  const cover =
    $('meta[property="og:image"]').attr("content") ??
    $(".jb-image img, .field[class*='field-name-field-'] img").first().attr("src");
  return {
    title,
    cover: absolute(cover),
    tags,
    authors: [...new Set(authors)],
    sections: [...new Set(sections)],
    status,
    galleryUrl: config ? absolute(config) : undefined,
  };
}

/** The gallery's page list (juicebox XML), in reading order. */
export function parseGallery(xml: string): GalleryPage[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  return $("image")
    .toArray()
    .map((el) => {
      const a = $(el).attr() ?? {};
      const original = a.linkURL || a.largeImageURL || a.imageURL || "";
      return { large: a.largeImageURL || a.imageURL || original, original };
    })
    .filter((p) => p.large);
}

/** Named links on an index page (series or artists) whose address starts with prefix. */
export function parseIndex(html: string, prefix: string): { items: { path: string; name: string }[]; hasNext: boolean } {
  const $ = cheerio.load(html);
  const items: { path: string; name: string }[] = [];
  const seen = new Set<string>();
  $(".view-content a[href]").each((_, el) => {
    const href = ($(el).attr("href") ?? "").split("?")[0] ?? "";
    const name = $(el).text().trim();
    if (!name || !href.startsWith(`/${prefix}`)) return;
    const path = href.slice(1);
    // One level below the prefix: "manga/x", "user_content/artists/x".
    if (path.split("/").length !== prefix.split("/").length || seen.has(path)) return;
    seen.add(path);
    items.push({ path, name });
  });
  return { items, hasNext: $(".pager-next a").length > 0 };
}
