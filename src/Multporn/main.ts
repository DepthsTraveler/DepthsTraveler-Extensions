import {
  type AdvancedSearchForm,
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
import { BASE, type ComicInfo, type ListItem, parseComic, parseGallery, parseIndex, parseList } from "./parser";
import type pbconfig from "./pbconfig";
import { MultpornSearchForm, type MultpornSearchMeta, sortParams } from "./searchForm";
import { getHiddenTagsText, getUseOriginals, MultpornSettingsForm } from "./settings";

type MultpornMetadata = { page: number };
type MultpornQueryMetadata = { search?: MultpornSearchMeta };

/** Where a name typed in search is looked up, and what its page lists. */
interface Lookup {
  id: string;
  label: string;
  /** Address start of the pages this looks up, e.g. "manga/" for manga series. */
  prefix: string;
  /** Index pages to find a name on: one per first letter, or one list of everything. */
  index: (letter: string, page: number) => string;
  /** Only comics whose address starts with this are kept from the looked-up page. */
  keep: string;
}

const SECTION_LOOKUPS: Lookup[] = [
  { id: "comics", label: "Comics", prefix: "comics/", index: (l) => `/alphabetical_order_comics/${l}`, keep: "comics/" },
  { id: "manga", label: "Manga", prefix: "manga/", index: (l) => `/alphabetical_order_manga/${l}`, keep: "hentai_manga/" },
  {
    id: "gay",
    label: "Gay",
    prefix: "gay_porn_comics/",
    index: (_l, page) => `/gay_porn_comics?rule34=2${page ? `&page=${page}` : ""}`,
    keep: "gay_porn_comics/",
  },
];

const ARTIST_LOOKUPS: Lookup[] = [
  // Comics and gay comics share artist pages.
  {
    id: "comics",
    label: "Comics",
    prefix: "authors_comics/",
    index: (l, page) => `/alphabetical_order_authors/${l}${page ? `?page=${page}` : ""}`,
    keep: "comics/",
  },
  {
    id: "gay",
    label: "Gay",
    prefix: "authors_comics/",
    index: (l, page) => `/alphabetical_order_authors/${l}${page ? `?page=${page}` : ""}`,
    keep: "gay_porn_comics/",
  },
  {
    id: "uploads",
    label: "Uploads",
    prefix: "user_content/artists/",
    // One list of every uploads artist, about 300 a page.
    index: (_l, page) => `/user_content/artists${page ? `?page=${page}` : ""}`,
    keep: "mp",
  },
  {
    id: "manga",
    label: "Manga",
    prefix: "authors_hentai_comics/",
    index: (l, page) => `/authors_hentai/alphabetical/${l}${page ? `?page=${page}` : ""}`,
    keep: "hentai_manga/",
  },
];

const TAG_PAGES: { id: string; label: string; path: string; keep: string }[] = [
  { id: "comics", label: "Comics", path: "category", keep: "comics/" },
  { id: "manga", label: "Manga", path: "category_hentai", keep: "hentai_manga/" },
  { id: "gay", label: "Gay", path: "category_gay", keep: "gay_porn_comics/" },
];

/** Sort menu entries: "<mode>-<section>". */
const SEARCH_MODES: SortingOption[] = [
  { id: "title-all", label: "Title" },
  { id: "section-all", label: "Section: All" },
  ...SECTION_LOOKUPS.map((l) => ({ id: `section-${l.id}`, label: `Section: ${l.label}` })),
  { id: "artist-all", label: "Artist: All" },
  { id: "artist-comics", label: "Artist: Comics" },
  { id: "artist-gay", label: "Artist: Gay" },
  { id: "artist-uploads", label: "Artist: Uploads" },
  { id: "artist-manga", label: "Author: Manga" },
  { id: "tag-all", label: "Tag: All" },
  ...TAG_PAGES.map((t) => ({ id: `tag-${t.id}`, label: `Tag: ${t.label}` })),
];

/** Readable kinds of item from the site's own search; anything else (videos, games, pictures) is skipped. */
const TITLE_KINDS = [/^comics\//, /^hentai_manga\//, /^gay_porn_comics\//, /^mp\d+$/];

/** A title search keeps reading result pages until it has this many comics. */
const MIN_TITLE_RESULTS = 10;
const MAX_TITLE_PAGES = 5;

/** Index pages read at most this many pages deep when looking up a name. */
const MAX_INDEX_PAGES = 15;

/** Lowercase letters and digits only, for comparing names. */
function simple(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
}

/** List pages sort by title unless told otherwise, and page with page=0,N. */
function listUrl(path: string, page: number, sort: string): string {
  return `${BASE}/${path}?${sort}&page=0,${page}`;
}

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

  async getAdvancedSearchForm(query: SearchQuery<MultpornQueryMetadata>): Promise<AdvancedSearchForm> {
    return new MultpornSearchForm(query.metadata?.search);
  }

  async getSearchResults(
    query: SearchQuery<MultpornQueryMetadata>,
    metadata: MultpornMetadata | undefined,
    sortingOption: SortingOption | undefined,
  ): Promise<PagedResults<SearchResultItem>> {
    const text = (query.title ?? "").trim();
    if (!text || searchAsksForExcluded(text)) return { items: [] };
    const sort = sortParams(query.metadata?.search);
    const page0 = metadata?.page ?? 0;
    if ((sortingOption?.id ?? "") === "title-all") return this.titleSearch(text, page0);
    const [mode, which] = (sortingOption?.id ?? "section-all").split("-");
    const page = metadata?.page ?? 0;
    let lists: { url: string; keep: string }[];
    let rest: string[] = [];
    if (mode === "tag") {
      // "oral, big tits": list Oral, keep comics that also have Big Tits.
      const wanted = text.split(",").map(normalize).filter(Boolean);
      if (!wanted[0] || wanted.some(isExcludedTag)) return { items: [] };
      rest = wanted.slice(1);
      const first = wanted[0];
      lists = TAG_PAGES.filter((t) => which === "all" || t.id === which).map((t) => ({
        url: listUrl(`${t.path}/${encodeURIComponent(first)}`, page, sort),
        keep: t.keep,
      }));
    } else {
      const lookups = (mode === "artist" ? ARTIST_LOOKUPS : SECTION_LOOKUPS).filter(
        (l) => which === "all" || l.id === which,
      );
      const found = await Promise.all(lookups.map(async (l) => ({ l, path: await this.lookUp(l, text) })));
      // Comics and gay comics share artist pages: read each page once, keep both.
      const byPath = new Map<string, string[]>();
      for (const { l, path } of found) if (path) byPath.set(path, [...(byPath.get(path) ?? []), l.keep]);
      lists = [...byPath].flatMap(([path, keeps]) => keeps.map((keep) => ({ url: listUrl(path, page, sort), keep })));
    }
    if (!lists.length) return { items: [] };

    const pages = await Promise.all(
      [...new Set(lists.map((l) => l.url))].map(async (url) => {
        try {
          return { url, ...parseList(await this.fetchText(url)) };
        } catch (e) {
          // No such tag, series or artist in this section (the site answers 404).
          if (e instanceof CloudflareError) throw e;
          return { url, items: [] as ListItem[], hasNext: false };
        }
      }),
    );
    const items = pages.flatMap((p) => {
      const keeps = lists.filter((l) => l.url === p.url).map((l) => l.keep);
      return p.items.filter((item) => keeps.some((k) => item.path.startsWith(k)));
    });
    const comics = (await this.readable(items)).filter(({ info }) => {
      if (!rest.length) return true;
      const has = new Set(info.tags.flatMap((t) => [normalize(t.slug), normalize(t.name)]));
      return rest.every((tag) => has.has(tag));
    });
    return {
      items: comics.map(({ item, info }) => ({
        mangaId: toMangaId(item.path),
        imageUrl: item.cover || info.cover,
        title: info.title || item.title,
        subtitle: info.authors[0],
        contentRating: ContentRating.ADULT,
      })),
      metadata: pages.some((p) => p.hasNext) ? { page: page + 1 } : undefined,
    };
  }

  /**
   * The site's own search, which matches titles across the whole site. Its
   * results mix in videos, games, pictures and series pages, so it reads more
   * result pages until it has enough comics. The site's search has its own
   * order; the sort in Filters doesn't apply here.
   */
  /** Comics already shown for the current title search; the site's pages overlap a little. */
  private titleShown = { text: "", ids: new Set<string>() };

  private async titleSearch(text: string, page: number): Promise<PagedResults<SearchResultItem>> {
    if (page === 0 || this.titleShown.text !== text) this.titleShown = { text, ids: new Set() };
    const shown = this.titleShown.ids;
    const comics: { item: ListItem; info: ComicInfo }[] = [];
    let current = page;
    let more = true;
    for (let loaded = 0; loaded < MAX_TITLE_PAGES && more; loaded++) {
      const url = `${BASE}/search?search_api_views_fulltext=${encodeURIComponent(text)}${current > 0 ? `&page=${current}` : ""}`;
      const { items, hasNext } = parseList(await this.fetchText(url));
      const fresh = items.filter((item) => TITLE_KINDS.some((k) => k.test(item.path)) && !shown.has(item.path));
      for (const item of fresh) shown.add(item.path);
      comics.push(...(await this.readable(fresh)));
      current++;
      more = hasNext;
      if (comics.length >= MIN_TITLE_RESULTS) break;
    }
    return {
      items: comics.map(({ item, info }) => ({
        mangaId: toMangaId(item.path),
        imageUrl: item.cover || info.cover,
        title: info.title || item.title,
        subtitle: info.authors[0],
        contentRating: ContentRating.ADULT,
      })),
      metadata: more ? { page: current } : undefined,
    };
  }

  /** Name lookups already made this session, e.g. "manga/|frieren" -> "manga/frieren_beyond_journeys_end". */
  private lookups = new Map<string, string | undefined>();

  /**
   * Finds the series or artist page for a typed name using the site's A to Z
   * index: an exact name wins, then names starting with it, then names
   * containing it, the shortest first. "frieren" finds "Frieren: Beyond
   * Journey's End".
   */
  private async lookUp(lookup: Lookup, text: string): Promise<string | undefined> {
    const target = simple(text);
    if (!target) return undefined;
    const key = `${lookup.prefix}|${lookup.index("A", 0)}|${target}`;
    if (this.lookups.has(key)) return this.lookups.get(key);
    const first = target[0] ?? "a";
    const letter = /[a-z]/.test(first) ? first.toUpperCase() : first;
    let best: { path: string; rank: number; length: number } | undefined;
    for (let page = 0; page < MAX_INDEX_PAGES; page++) {
      let index: { items: { path: string; name: string }[]; hasNext: boolean };
      try {
        index = parseIndex(await this.fetchText(`${BASE}${lookup.index(letter, page)}`), lookup.prefix);
      } catch (e) {
        if (e instanceof CloudflareError) throw e;
        break;
      }
      for (const { path, name } of index.items) {
        const n = simple(name);
        const rank = n === target ? 0 : n.startsWith(target) ? 1 : n.includes(target) ? 2 : -1;
        if (rank < 0) continue;
        if (!best || rank < best.rank || (rank === best.rank && n.length < best.length)) {
          best = { path, rank, length: n.length };
        }
      }
      if (best?.rank === 0 || !index.hasNext) break;
    }
    this.lookups.set(key, best?.path);
    return best?.path;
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
