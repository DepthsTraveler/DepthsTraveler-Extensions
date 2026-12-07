import {
  type Chapter,
  type ChapterDetails,
  CloudflareError,
  ContentRating,
  type Cookie,
  CookieStorageInterceptor,
  type DiscoverSection,
  type DiscoverSectionItem,
  DiscoverSectionType,
  type ExtensionImpl,
  type Form,
  type PagedResults,
  type Request,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
  type TagSection,
} from "@paperback/types";
import { isAllowed, isExcludedTag, normalize, parseTagList, searchAsksForExcluded } from "./filter";
import { MultpornInterceptor } from "./interceptor";
import { BASE, type ComicInfo, type ListItem, parseComic, parseGallery, parseList } from "./parser";
import type pbconfig from "./pbconfig";
import { getHiddenTagsText, getUseOriginals, MultpornSettingsForm } from "./settings";

type MultpornMetadata = { page: number };

/** Sections of the site, by the start of an item's address. */
const KINDS: { id: string; label: string; matches: (path: string) => boolean; tagPath?: string }[] = [
  { id: "comics", label: "Comics", matches: (p) => p.startsWith("comics/"), tagPath: "category" },
  { id: "manga", label: "Manga", matches: (p) => p.startsWith("hentai_manga/"), tagPath: "category_hentai" },
  { id: "gay", label: "Gay", matches: (p) => p.startsWith("gay_porn_comics/"), tagPath: "category_gay" },
  { id: "uploads", label: "Uploads", matches: (p) => /^mp\d+$/.test(p) },
];

/** Sort menu entries: "title-<kind>" searches names, "tag-<kind>" lists everything with a tag. */
const SEARCH_MODES: SortingOption[] = [
  { id: "title-all", label: "Title: All" },
  ...KINDS.map((k) => ({ id: `title-${k.id}`, label: `Title: ${k.label}` })),
  { id: "tag-all", label: "Tag: All" },
  ...KINDS.filter((k) => k.tagPath).map((k) => ({ id: `tag-${k.id}`, label: `Tag: ${k.label}` })),
];

/** A title search keeps reading pages until it has this many matches for the chosen section. */
const MIN_RESULTS = 10;
const MAX_PAGES_PER_LOAD = 5;

const SECTIONS: { id: string; title: string; path: string }[] = [
  { id: "new", title: "New", path: "/new?rule34=2" },
  { id: "best", title: "Best", path: "/best?rule34=2" },
  { id: "updated-comics", title: "Updated Comics", path: "/updated_comics" },
  { id: "updated-manga", title: "Updated Manga", path: "/updated_manga" },
];

const CHALLENGE_MARKERS = ["cf-chl-", "Just a moment...", "Attention Required! | Cloudflare", "Checking your browser"];

/** Comics are checked a few at a time, so a list page doesn't fire dozens of requests at once. */
const CHECK_BATCH = 8;

/** Paperback IDs allow only letters, digits and ._-@()[]%?#+=/&: */
function toMangaId(path: string): string {
  return path.replace(/[^A-Za-z0-9._\-@()[\]%?#+=/&:]/g, (c) => encodeURIComponent(c));
}

function toPath(mangaId: string): string {
  return mangaId;
}

function withPage(path: string, page: number): string {
  if (page <= 0) return path;
  return `${path}${path.includes("?") ? "&" : "?"}page=${page}`;
}

export class MultpornExtension implements ExtensionImpl<typeof pbconfig> {
  private interceptor = new MultpornInterceptor("multporn");
  private cookies = new CookieStorageInterceptor({ storage: "stateManager" });
  /** Comic pages read this session, so a comic checked in a list isn't fetched again to open it. */
  private comics = new Map<string, ComicInfo>();

  async initialise(): Promise<void> {
    this.interceptor.registerInterceptor();
    this.cookies.registerInterceptor();
  }

  // Requests ----------------------------------------------------------------------

  private async fetchText(url: string): Promise<string> {
    const request: Request = { url, method: "GET" };
    const [response, data] = await Application.scheduleRequest(request);
    const body = Application.arrayBufferToUTF8String(data);
    const head = body.slice(0, 4000);
    const challenged =
      ((response.status === 403 || response.status === 503 || response.status === 429) && !/^\s*[[{]/.test(head)) ||
      (head.includes("challenges.cloudflare.com") && head.includes("Just a moment")) ||
      CHALLENGE_MARKERS.some((m) => head.includes(m) && response.status !== 200);
    if (challenged) {
      throw new CloudflareError(
        { url: `${BASE}/`, method: "GET", headers: { referer: `${BASE}/` } },
        "multporn.net is showing a Cloudflare check. Complete it, then try again.",
      );
    }
    if (response.status === 404) throw new Error("This comic isn't on multporn.net anymore.");
    if (response.status >= 400) throw new Error(`multporn.net returned an error (status ${response.status}).`);
    return body;
  }

  async saveCloudflareBypassCookies(cookies: Cookie[]): Promise<void> {
    for (const cookie of cookies) this.cookies.setCookie(cookie);
  }

  // Filtering -----------------------------------------------------------------------

  private hiddenTags(): Set<string> {
    return parseTagList(getHiddenTagsText());
  }

  /**
   * Picture albums and some comics carry no tags at all, so the filter has
   * nothing to check; those are left out.
   */
  private allowed(info: ComicInfo): boolean {
    if (info.tags.length === 0) return false;
    return isAllowed(
      info.tags.flatMap((t) => [t.slug, t.name]),
      this.hiddenTags(),
    );
  }

  private async comic(path: string): Promise<ComicInfo> {
    const cached = this.comics.get(path);
    if (cached) return cached;
    const info = parseComic(await this.fetchText(`${BASE}/${path}`));
    if (this.comics.size > 500) this.comics.clear();
    this.comics.set(path, info);
    return info;
  }

  /**
   * Keeps only readable comics that pass the filter. List pages show just a
   * comic's first few tags, so each comic's own page is checked for its full
   * tag list before it is shown. Videos, games and series pages have no
   * gallery and are left out.
   */
  private async readable(items: ListItem[]): Promise<{ item: ListItem; info: ComicInfo }[]> {
    const results: { item: ListItem; info: ComicInfo }[] = [];
    for (let i = 0; i < items.length; i += CHECK_BATCH) {
      const batch = items.slice(i, i + CHECK_BATCH);
      const checked = await Promise.all(
        batch.map(async (item) => {
          try {
            return { item, info: await this.comic(item.path) };
          } catch (e) {
            if (e instanceof CloudflareError) throw e;
            return undefined;
          }
        }),
      );
      for (const entry of checked) {
        if (entry?.info.galleryUrl && this.allowed(entry.info)) results.push(entry);
      }
    }
    return results;
  }

  private async loadComic(mangaId: string): Promise<ComicInfo> {
    const info = await this.comic(toPath(mangaId));
    if (!info.galleryUrl || !this.allowed(info)) throw new Error("This comic isn't available.");
    return info;
  }

  // Home page -----------------------------------------------------------------------

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return SECTIONS.map((s) => ({ id: s.id, title: s.title, type: DiscoverSectionType.simpleCarousel }));
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: MultpornMetadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const source = SECTIONS.find((s) => s.id === section.id);
    if (!source) return { items: [] };
    const page = metadata?.page ?? 0;
    const { items, hasNext } = parseList(await this.fetchText(`${BASE}${withPage(source.path, page)}`));
    const comics = await this.readable(items);
    return {
      items: comics.map(({ item, info }) => ({
        type: "simpleCarouselItem",
        mangaId: toMangaId(item.path),
        imageUrl: item.cover || info.cover,
        title: info.title || item.title,
        subtitle: info.authors[0],
        contentRating: ContentRating.ADULT,
      })),
      metadata: hasNext ? { page: page + 1 } : undefined,
    };
  }

  // Search --------------------------------------------------------------------------

  async getSortingOptions(): Promise<SortingOption[]> {
    return SEARCH_MODES;
  }

  async getSearchResults(
    query: SearchQuery<MultpornMetadata>,
    metadata: MultpornMetadata | undefined,
    sortingOption: SortingOption | undefined,
  ): Promise<PagedResults<SearchResultItem>> {
    const text = (query.title ?? "").trim();
    if (!text || searchAsksForExcluded(text)) return { items: [] };
    const [mode, kindId] = (sortingOption?.id ?? "title-all").split("-");
    const kinds = kindId === "all" ? KINDS : KINDS.filter((k) => k.id === kindId);
    const page = metadata?.page ?? 0;
    const result = mode === "tag" ? await this.tagSearch(text, kinds, page) : await this.titleSearch(text, kinds, page);
    return {
      items: result.comics.map(({ item, info }) => ({
        mangaId: toMangaId(item.path),
        imageUrl: item.cover || info.cover,
        title: info.title || item.title,
        subtitle: info.authors[0],
        contentRating: ContentRating.ADULT,
      })),
      metadata: result.next !== undefined ? { page: result.next } : undefined,
    };
  }

  /** The site's own search, narrowed to the chosen sections. */
  private async titleSearch(
    text: string,
    kinds: typeof KINDS,
    page: number,
  ): Promise<{ comics: { item: ListItem; info: ComicInfo }[]; next: number | undefined }> {
    const comics: { item: ListItem; info: ComicInfo }[] = [];
    let current = page;
    for (let loaded = 0; loaded < MAX_PAGES_PER_LOAD; loaded++) {
      const url = `${BASE}/search?search_api_views_fulltext=${encodeURIComponent(text)}${current > 0 ? `&page=${current}` : ""}`;
      const { items, hasNext } = parseList(await this.fetchText(url));
      const wanted = items.filter((item) => kinds.some((k) => k.matches(item.path)));
      comics.push(...(await this.readable(wanted)));
      current++;
      if (!hasNext) return { comics, next: undefined };
      if (comics.length >= MIN_RESULTS) break;
    }
    return { comics, next: current };
  }

  /**
   * Everything carrying a tag, from the site's tag pages. "oral" opens the
   * Oral tag page; "oral, big tits" opens Oral and keeps comics that also
   * have Big Tits.
   */
  private async tagSearch(
    text: string,
    kinds: typeof KINDS,
    page: number,
  ): Promise<{ comics: { item: ListItem; info: ComicInfo }[]; next: number | undefined }> {
    const wanted = text.split(",").map(normalize).filter(Boolean);
    const [first, ...rest] = wanted;
    if (!first || wanted.some(isExcludedTag)) return { comics: [], next: undefined };
    const sources = kinds.filter((k) => k.tagPath);
    const pages = await Promise.all(
      sources.map(async (k) => {
        try {
          return parseList(await this.fetchText(`${BASE}/${k.tagPath}/${encodeURIComponent(first)}${page > 0 ? `?page=${page}` : ""}`));
        } catch (e) {
          // No such tag in this section (the site answers 404).
          if (e instanceof CloudflareError) throw e;
          return { items: [], hasNext: false };
        }
      }),
    );
    const items = pages.flatMap((p) => p.items).filter((item) => sources.some((k) => k.matches(item.path)));
    const comics = (await this.readable(items)).filter(({ info }) => {
      const has = new Set(info.tags.flatMap((t) => [normalize(t.slug), normalize(t.name)]));
      return rest.every((tag) => has.has(tag));
    });
    return { comics, next: pages.some((p) => p.hasNext) ? page + 1 : undefined };
  }

  // Comics --------------------------------------------------------------------------

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const info = await this.loadComic(mangaId);
    const tagGroups: TagSection[] = [];
    if (info.tags.length) {
      tagGroups.push({
        id: "tags",
        title: "Tags",
        tags: info.tags.map((t) => ({ id: toMangaId(t.slug) || "tag", title: t.name || t.slug })),
      });
    }
    if (info.sections.length) {
      tagGroups.push({
        id: "sections",
        title: "Section",
        tags: info.sections.map((s) => ({ id: toMangaId(s.replace(/\s+/g, "_")) || "section", title: s })),
      });
    }
    const about = [info.authors.length ? `By ${info.authors.join(", ")}.` : "", info.sections.length ? `${info.sections.join(", ")}.` : ""]
      .filter(Boolean)
      .join(" ");
    return {
      mangaId,
      mangaInfo: {
        primaryTitle: info.title,
        secondaryTitles: [],
        thumbnailUrl: info.cover,
        synopsis: about || "Comic on multporn.net.",
        author: info.authors.join(", ") || undefined,
        contentRating: ContentRating.ADULT,
        status: info.status,
        tagGroups,
        shareUrl: `${BASE}/${toPath(mangaId)}`,
      },
    };
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    await this.loadComic(sourceManga.mangaId);
    return [{ chapterId: "1", sourceManga, title: "Comic", chapNum: 1, langCode: "en" }];
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const info = await this.loadComic(chapter.sourceManga.mangaId);
    const pages = parseGallery(await this.fetchText(info.galleryUrl ?? ""));
    if (!pages.length) throw new Error("This comic has no pages.");
    const originals = getUseOriginals();
    return {
      id: chapter.chapterId,
      mangaId: chapter.sourceManga.mangaId,
      pages: pages.map((p) => (originals ? p.original : p.large)),
    };
  }

  // Settings ------------------------------------------------------------------------

  async getSettingsForm(): Promise<Form> {
    return new MultpornSettingsForm();
  }
}

export const Multporn = new MultpornExtension();
