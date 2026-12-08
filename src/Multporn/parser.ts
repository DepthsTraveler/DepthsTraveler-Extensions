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
  /** Artist or author pages, e.g. "authors_comics/aarokira". */
  authorPaths: string[];
  /** Breadcrumb names, e.g. ["Home", "Comics Russian", "Kammoner"]. */
  crumbs: string[];
  /** The uploads language field ("English"), when there is one. */
  languageField: string | undefined;
  rating: number | undefined;
  votes: number | undefined;
  views: number | undefined;
  /** Pages in the gallery, counted from the page's own list of page thumbnails. */
  pageCount: number | undefined;
}

export interface GalleryPage {
  large: string;
  original: string;
}

export function absolute(url: string | undefined): string {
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
  const authorFields = '.field[class*="field-name-field-author"], .field[class*="field-name-field-artist"]';
  const authors = names(authorFields);
  const authorPaths = $(authorFields)
    .find("a[href]")
    .toArray()
    .map((el) => ($(el).attr("href") ?? "").split("?")[0]?.replace(/^\//, "") ?? "")
    .filter((p) => /^(authors[a-z_]*|user_content\/artists)\/[^/]+$/.test(p));
  const crumbs = $('[typeof="v:Breadcrumb"] a, .breadcrumb a')
    .toArray()
    .map((el) => $(el).text().trim())
    .filter(Boolean);
  const languageField = $('.field[class*="language"] a').first().text().trim() || undefined;
  const number = (text: string | undefined) => {
    const n = Number((text ?? "").replace(/,/g, ""));
    return Number.isFinite(n) && text ? n : undefined;
  };
  const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const rating = number(plain.match(/Average:\s*([\d.]+)/)?.[1]);
  const votes = number(plain.match(/\(\s*([\d,]+)\s*votes?\s*\)/)?.[1]);
  const views = number(plain.match(/([\d,]+)\s*views\b/)?.[1]);
  const thumbs = (html.match(/<p class="jb-image">/g) ?? []).length;
  // Unfinished comics are also filed under an "Ongoing" section.
  const sectionLinks = $('.field[class*="group"], .field[class*="field-name-field-section"]').find("a").toArray();
  const ongoing = sectionLinks.some((el) => /\/ongoings?\b/i.test($(el).attr("href") ?? ""));
  const sections = sectionLinks
    .filter((el) => !/\/ongoings?\b/i.test($(el).attr("href") ?? ""))
    .map((el) => $(el).text().trim())
    .filter(Boolean);
  const status = ongoing ? "Ongoing" : "Completed";
  const config = html.match(/"configUrl":"([^"]+)"/)?.[1]?.replace(/\\\//g, "/");
  // Some uploads have no og:image; then use the first page. The page list sits
  // inside <noscript>, which cheerio reads as text, so it's matched directly.
  const cover =
    $('meta[property="og:image"]').attr("content") ||
    html.match(/<p class="jb-image"><img src="([^"]+)"/)?.[1] ||
    $(".field[class*='field-name-field-'] img").first().attr("src") ||
    "";
  return {
    title,
    cover: absolute(cover),
    tags,
    authors: [...new Set(authors)],
    sections: [...new Set(sections)],
    status,
    galleryUrl: config ? absolute(config) : undefined,
    authorPaths: [...new Set(authorPaths)],
    crumbs,
    languageField,
    rating,
    votes,
    views,
    pageCount: thumbs || undefined,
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

/** Extracts image URLs directly from <img> tags. Useful for picture and GIF albums. */
export function parseImages(html: string): GalleryPage[] {
  const $ = cheerio.load(html);
  const images: GalleryPage[] = [];
  const seen = new Set<string>();

  // Target common image containers for galleries
  $('.field-item img, .gallery-item img, .view-content img, .jb-image img, article img').each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src');
    if (!src || !src.match(/\.(jpe?g|png|gif|webp)/i)) return;
    
    const url = absolute(src);
    if (seen.has(url)) return;
    seen.add(url);
    
    images.push({ large: url, original: url });
  });

  return images;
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

// --- Picture‑section parsing -------------------------------------------------

/** The picture listing pages (Pictures, Hentai, GIF, Artist Albums) use a grid of links. */
export function parsePictureGrid(html: string): { items: ListItem[]; hasNext: boolean } {
  const $ = cheerio.load(html);
  const items: ListItem[] = [];
  const seen = new Set<string>();

  // Each cell contains a link with the category name and a preview image.
  $(".view-content .views-field-name a, .view-content .views-field-title a, .view-content td > div > strong > a").each((_, el) => {
    const href = ($(el).attr("href") ?? "").split("?")[0] ?? "";
    if (!href.startsWith("/")) return;
    const path = href.slice(1);
    if (!path || seen.has(path)) return;

    const cell = $(el).closest("td");
    const img = cell.find("img").first();
    const cover = absolute(img.attr("src")) || "";

    seen.add(path);
    items.push({ path, title: $(el).text().trim(), cover });
  });

  return { items, hasNext: $(".pager-next a").length > 0 };
}

/** From a category page (e.g. /pictures/a_hat_in_time) find all album links. */
export function parsePictureAlbums(html: string): { path: string; title: string }[] {
  const $ = cheerio.load(html);
  const albums: { path: string; title: string }[] = [];
  const seen = new Set<string>();

  // Expanded selector to catch more link patterns
  $('.view-content a[href*="_album"], .views-field-title a[href*="_album"], .views-field-name a[href*="_album"], .views-field-title a, .views-field-name a').each((_, el) => {
    const href = ($(el).attr("href") ?? "").split("?")[0] ?? "";
    if (!href.startsWith("/")) return;
    const path = href.slice(1);
    
    // Skip pagination, category links, etc.
    if (!path || seen.has(path) || path.includes('?') || path.includes('page=')) return;
    
    seen.add(path);
    const title = $(el).text().trim() || path.split("/").pop()?.replace(/_/g, " ") || "Album";
    albums.push({ path, title });
  });

  return albums;
}

/** Cover, title, rating, views etc. from a picture category page. */
export function parsePictureInfo(html: string, path: string): ComicInfo {
  const $ = cheerio.load(html);
  const title = $("h1#page-title").text().trim() || $("title").text().split("|")[0]?.trim() || path.split("/").pop() || "";
  const cover = absolute($('meta[property="og:image"]').attr("content") ?? "");
  const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  const rating = Number(plain.match(/Average:\s*([\d.]+)/)?.[1]);
  const votes   = Number(plain.match(/\(\s*([\d,]+)\s*votes?\s*\)/)?.[1].replace(/,/g, ""));
  const views   = Number(plain.match(/([\d,]+)\s*views\b/)?.[1].replace(/,/g, ""));

  // Picture categories have no real tags, but we keep the structure so the
  // existing filter can run.
  const tags: { slug: string; name: string }[] = [];

  return {
    title,
    cover,
    tags,
    authors: [],
    sections: [],
    status: "Completed",          // pictures are always static albums
    galleryUrl: undefined,        // set later from the album page
    authorPaths: [],
    crumbs: [],
    languageField: undefined,
    rating: Number.isFinite(rating) ? rating : undefined,
    votes: Number.isFinite(votes) ? votes : undefined,
    views: Number.isFinite(views) ? views : undefined,
    pageCount: undefined,
  };
}
