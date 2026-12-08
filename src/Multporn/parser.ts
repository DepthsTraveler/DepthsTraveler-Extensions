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
    const cover = absolute(img.attr("src")).replace(/\/styles\/blur_[a-z0-9_]+\//, "/styles/search_comics/");
    items.push({ path, title: $(el).text().trim(), cover });
  });
  return { items, hasNext: $(".pager-next a").length > 0 };
}

export function parseComic(html: string): ComicInfo {
  const $ = cheerio.load(html);
  const title = $("h1#page-title").text().trim() || $("title").text().split("|")[0]?.trim() || "";
  const tags: { slug: string; name: string }[] = [];
  $('.field[class*="field-name-field-"][class*="categor"] a[href], .field[class*="field-name-field-"][class*="-tags"] a[href]').each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const slug = href.match(/^\/category[a-z_]*\/([^/?#]+)/)?.[1];
    if (slug) tags.push({ slug: decodeURIComponent(slug), name: $(el).text().trim() });
  });
  const names = (selector: string) =>
    $(selector).find("a").toArray().map((el) => $(el).text().trim()).filter(Boolean);
  const authorFields = '.field[class*="field-name-field-author"], .field[class*="field-name-field-artist"]';
  const authors = names(authorFields);
  const authorPaths = $(authorFields)
    .find("a[href]")
    .toArray()
    .map((el) => ($(el).attr("href") ?? "").split("?")[0]?.replace(/^\//, "") ?? "")
    .filter((p) => /^(authors[a-z_]*|user_content\/artists)\/[^/]+$/.test(p));
  const crumbs = $('[typeof="v:Breadcrumb"] a, .breadcrumb a').toArray().map((el) => $(el).text().trim()).filter(Boolean);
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
  const sectionLinks = $('.field[class*="group"], .field[class*="field-name-field-section"]').find("a").toArray();
  const ongoing = sectionLinks.some((el) => /\/ongoings?\b/i.test($(el).attr("href") ?? ""));
  const sections = sectionLinks
    .filter((el) => !/\/ongoings?\b/i.test($(el).attr("href") ?? ""))
    .map((el) => $(el).text().trim())
    .filter(Boolean);
  const status = ongoing ? "Ongoing" : "Completed";
  const config = html.match(/"configUrl":"([^"]+)"/)?.[1]?.replace(/\\\//g, "/");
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

/** 
 * Named links on an index page whose address starts with prefix. 
 * Now scans all links and normalizes them to be robust across all site sections.
 */
export function parseIndex(html: string, prefix: string): { items: { path: string; name: string }[]; hasNext: boolean } {
  const $ = cheerio.load(html);
  const items: { path: string; name: string }[] = [];
  const seen = new Set<string>();
  
  $("a[href]").each((_, el) => {
    let href = ($(el).attr("href") ?? "").split("?")[0] ?? "";
    const name = $(el).text().trim();
    if (!name) return;
    
    // Normalize relative URLs
    if (!href.startsWith("/") && !href.startsWith("http")) href = `/${href}`;
    if (href.startsWith("http")) {
      try {
        href = new URL(href).pathname;
      } catch {}
    }
    
    if (!href.startsWith(`/${prefix}`)) return;
    const path = href.slice(1);
    
    // One level below the prefix: "manga/x", "user_content/artists/x".
    if (path.split("/").length !== prefix.split("/").length || seen.has(path)) return;
    seen.add(path);
    items.push({ path, name });
  });
  
  return { items, hasNext: $(".pager-next a").length > 0 };
}

// --- Picture‑section parsing -------------------------------------------------

/** From a category page (e.g. /pictures/a_hat_in_time) find all album links. */
export function parsePictureAlbums(html: string): { path: string; title: string }[] {
  const $ = cheerio.load(html);
  const albums: { path: string; title: string }[] = [];
  const seen = new Set<string>();

  // Grab any links within the main content area to avoid sidebars.
  $('.view-content a[href], .view-content .views-field-title a, .view-content .views-field-name a').each((_, el) => {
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
  
  // Robust cover extraction with multiple fallbacks
  const coverMeta = $('meta[property="og:image"]').attr("content");
  const coverImg = $('.view-content img, .jb-image img, .field-item img, article img').first().attr("src");
  const coverFallback = html.match(/<img[^>]+src="([^"]+)"/)?.[1];
  const cover = absolute(coverMeta || coverImg || coverFallback || "");
  
  const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  const rating = Number(plain.match(/Average:\s*([\d.]+)/)?.[1]);
  const votes   = Number(plain.match(/\(\s*([\d,]+)\s*votes?\s*\)/)?.[1].replace(/,/g, ""));
  const views   = Number(plain.match(/([\d,]+)\s*views\b/)?.[1].replace(/,/g, ""));

  const tags: { slug: string; name: string }[] = [];

  return {
    title,
    cover,
    tags,
    authors: [],
    sections: [],
    status: "Completed",
    galleryUrl: undefined,
    authorPaths: [],
    crumbs: [],
    languageField: undefined,
    rating: Number.isFinite(rating) ? rating : undefined,
    votes: Number.isFinite(votes) ? votes : undefined,
    views: Number.isFinite(views) ? views : undefined,
    pageCount: undefined,
  };
}
