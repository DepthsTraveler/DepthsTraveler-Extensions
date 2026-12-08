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
import { ComicCache } from "./cache";
import { isAllowed, isExcludedTag, normalize, parseTagList, searchAsksForExcluded } from "./filter";
import { comicLanguage } from "./language";
import { MultpornInterceptor } from "./interceptor";
import {
  BASE,
  type ComicInfo,
  type ListItem,
  absolute,
  parseComic,
  parseGallery,
  parseImages,
  parseIndex,
  parseList,
  parsePictureAlbums,
  parsePictureInfo,
} from "./parser";
import type pbconfig from "./pbconfig";
import { defaultSearch, MultpornSearchForm, type MultpornSearchMeta, passesFilters, sortParams } from "./searchForm";
import { seriesKey } from "./series";
import {
  getBuiltinRows,
  getHiddenArtists,
  getHiddenSeries,
  getHiddenTagsText,
  getSharpCovers,
  getLanguage,
  getRowNames,
  setSiteChecker,
  getUseOriginals,
  MultpornSettingsForm,
  type RowKind,
} from "./settings";

type MultpornMetadata = { page: number };
type MultpornQueryMetadata = { search?: MultpornSearchMeta };

interface Lookup {
  id: string;
  label: string;
  prefix: string;
  index: (letter: string, page: number) => string;
  keep: string;
}

const PICTURE_RE = /^(pictures|hentai|gif|authors_albums)\//;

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
  {
    id: "uploads",
    label: "Uploads",
    prefix: "user_content/sections/",
    index: (_l, page) => `/user_content/sections${page ? `?page=${page}` : ""}`,
    keep: "mp",
  },
  {
    id: "pictures",
    label: "Pictures",
    prefix: "pictures/",
    index: (_l, page) => `/pictures?rule77=7${page ? `&page=${page}` : ""}`,
    keep: "pictures/",
  },
  {
    id: "hentai",
    label: "Hentai",
    prefix: "hentai/",
    index: (_l, page) => `/hentai?r=4${page ? `&page=${page}` : ""}`,
    keep: "hentai/",
  },
  {
    id: "gif",
    label: "GIF",
    prefix: "gif/",
    index: (_l, page) => `/gif${page ? `?page=${page}` : ""}`,
    keep: "gif/",
  },
  {
    id: "albums",
    label: "Artist Albums",
    prefix: "authors_albums/",
    index: (_l, page) => `/authors?r=4${page ? `&page=${page}` : ""}`,
    keep: "authors_albums/",
  },
];

const CHARACTER_LOOKUPS: Lookup[] = [
  { id: "comics", label: "Comics", prefix: "characters/", index: (l) => `/alphabetical_order_characters/${l}`, keep: "" },
  {
    id: "manga",
    label: "Manga",
    prefix: "characters_hentai/",
    index: (_l, page) => `/characters_hentai?r=5${page ? `&page=${page}` : ""}`,
    keep: "hentai_manga/",
  },
];

const ARTIST_LOOKUPS: Lookup[] = [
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

const SEARCH_MODES: SortingOption[] = [
  { id: "title-all", label: "Title" },
  { id: "section-all", label: "Section: All" },
  ...SECTION_LOOKUPS.map((l) => ({ id: `section-${l.id}`, label: `Section: ${l.label}` })),
  { id: "character-all", label: "Character: All" },
  { id: "character-comics", label: "Character: Comics" },
  { id: "character-manga", label: "Character: Manga" },
  { id: "artist-all", label: "Artist: All" },
  { id: "artist-comics", label: "Artist: Comics" },
  { id: "artist-gay", label: "Artist: Gay" },
  { id: "artist-uploads", label: "Artist: Uploads" },
  { id: "artist-manga", label: "Author: Manga" },
  { id: "tag-all", label: "Tag: All" },
  ...TAG_PAGES.map((t) => ({ id: `tag-${t.id}`, label: `Tag: ${t.label}` })),
];

const TITLE_KINDS = [/^comics\//, /^hentai_manga\//, /^gay_porn_comics\//, /^mp\d+$/];

const MIN_TITLE_RESULTS = 10;
const MAX_TITLE_PAGES = 5;
const MAX_INDEX_PAGES = 15;

function simple(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
}

function listUrl(path: string, page: number, sort: string): string {
  return `${BASE}/${path}?${sort}&page=0,${page}`;
}

function coverOf(item: ListItem, info: ComicInfo): string {
  const cover = item.cover || info.cover;
  return getSharpCovers() ? cover.replace("/styles/search_comics/", "/styles/taxonomy_comics/") : cover;
}

function shortCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

function stats(info: ComicInfo): string | undefined {
  const parts = [info.views !== undefined ? `${shortCount(info.views)} views` : "", info.rating !== undefined ? `★${info.rating}` : ""];
  return parts.filter(Boolean).join(" · ") || info.authors[0];
}

const MAX_FILL_PAGES = 5;
const MIN_FILL = 6;
const MAX_PARTS = 30;

const ROW_SORTS: Record<string, { sort: string; reverse: boolean; label: string }> = {
  newest: { sort: "created", reverse: false, label: "" },
  oldest: { sort: "created", reverse: true, label: "Oldest" },
  title: { sort: "title", reverse: false, label: "A to Z" },
  views: { sort: "totalcount", reverse: false, label: "Most viewed" },
  rating: { sort: "value", reverse: false, label: "Top rated" },
};

function parseRow(text: string): { name: string; sortKey: string } {
  const m = text.match(/^(.*?)\s*\((newest|oldest|title|views|rating)\)\s*$/i);
  return m ? { name: (m[1] ?? "").trim(), sortKey: (m[2] ?? "newest").toLowerCase() } : { name: text.trim(), sortKey: "newest" };
}

function rowId(kind: RowKind, sortKey: string, name: string): string {
  return `row:${kind}:${sortKey}:${toMangaId(name)}`;
}

function tagRowQuery(name: string): string {
  return name.replace(/\s*\+\s*/g, ", ").replace(/\s+-\s*/g, ", -");
}

const SECTIONS: { id: string; title: string; path: string; keep?: string }[] = [
  { id: "new", title: "New", path: "/new?rule34=2" },
  { id: "best", title: "Best", path: "/best?rule34=2" },
  { id: "updated-comics", title: "Updated Comics", path: "/updated_comics" },
  { id: "updated-manga", title: "Updated Manga", path: "/updated_manga" },
  { id: "random", title: "Random", path: "/random?rule34=2" },
  { id: "user-uploads", title: "User Uploads", path: "/new?rule34=2", keep: "mp" },
  { id: "hentai-manga", title: "Hentai Manga", path: "/new?rule34=2", keep: "hentai_manga/" },
];

const MAX_RANDOM_LOADS = 10;
const CHALLENGE_MARKERS = ["cf-chl-", "Just a moment...", "Attention Required! | Cloudflare", "Checking your browser"];
const CHECK_BATCH = 8;

function toMangaId(path: string): string {
  return path.replace(/[^A-Za-z0-9._\-@()[\]%?#+=/&:]/g, (c) =>
    encodeURIComponent(c).replace(/[!'*~]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`),
  );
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
  private cache = new ComicCache();

  async initialise(): Promise<void> {
    this.interceptor.registerInterceptor();
    this.cookies.registerInterceptor();
  }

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

  private hiddenTags(): Set<string> {
    return parseTagList(getHiddenTagsText());
  }

  private allowed(info: ComicInfo): boolean {
    if (info.tags.length === 0) return false;
    const starts = (names: string[], hidden: string[]) =>
      hidden.some((h) => {
        const target = simple(h);
        return !!target && names.some((n) => simple(n).startsWith(target));
      });
    if (starts(info.authors, getHiddenArtists()) || starts(info.sections, getHiddenSeries())) return false;
    return isAllowed(
      info.tags.flatMap((t) => [t.slug, t.name]),
      this.hiddenTags(),
    );
  }

  private async comic(path: string, fresh = false): Promise<ComicInfo> {
    if (!fresh) {
      const cached = this.cache.get(path);
      if (cached) return cached;
    }
    const info = parseComic(await this.fetchText(`${BASE}/${path}`));
    this.cache.set(path, info);
    return info;
  }

  private inLanguage(info: ComicInfo): boolean {
    const wanted = getLanguage();
    return wanted === "all" || comicLanguage(info) === wanted;
  }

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
        if (entry?.info.galleryUrl && this.allowed(entry.info) && this.inLanguage(entry.info)) results.push(entry);
      }
    }
    this.cache.flush();
    return results;
  }

  private async loadComic(path: string): Promise<ComicInfo> {
    const info = await this.comic(path, true);
    this.cache.flush();
    if (!info.galleryUrl || !this.allowed(info)) throw new Error("This comic isn't available.");
    return info;
  }

  private async pictureInfo(path: string): Promise<ComicInfo> {
    const html = await this.fetchText(`${BASE}/${path}`);
    return parsePictureInfo(html, path);
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    const prefix: Record<RowKind, string> = { tag: "Tag: ", series: "", character: "Character: ", artist: "Artist: " };
    const custom: DiscoverSection[] = (["tag", "series", "character", "artist"] as RowKind[]).flatMap((kind) =>
      getRowNames(kind).map((text) => {
        const { name, sortKey } = parseRow(text);
        const label = ROW_SORTS[sortKey]?.label;
        return {
          id: rowId(kind, sortKey, name),
          title: `${prefix[kind]}${name}${label ? ` · ${label}` : ""}`,
          type: DiscoverSectionType.simpleCarousel,
        };
      }),
    );
    const builtin = new Set(getBuiltinRows());
    return [
      ...SECTIONS.filter((s) => builtin.has(s.id)).map((s) => ({ id: s.id, title: s.title, type: DiscoverSectionType.simpleCarousel })),
      ...custom,
    ];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: MultpornMetadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const page = metadata?.page ?? 0;
    let comics: { item: ListItem; info: ComicInfo }[];
    let next: number | undefined;
    const custom = section.id.match(/^row:(tag|series|character|artist):([a-z]+):(.+)$/);
    if (custom) {
      const mode = custom[1] === "series" ? "section" : (custom[1] as string);
      const rowSort = ROW_SORTS[custom[2] ?? "newest"] ?? ROW_SORTS.newest;
      const name = decodeURIComponent(custom[3] ?? "");
      const text = mode === "tag" ? tagRowQuery(name) : name;
      const sort = sortParams({ ...defaultSearch(), status: "any", minRating: "0", minPages: "0", sort: rowSort?.sort ?? "created", reverse: rowSort?.reverse ?? false });
      const result = await this.listSearch(mode, "all", text, page, sort);
      comics = result.comics;
      next = result.next;
    } else {
      const source = SECTIONS.find((s) => s.id === section.id);
      if (!source) return { items: [] };
      if (source.id === "random") {
        const { items } = parseList(await this.fetchText(`${BASE}${source.path}`));
        comics = await this.readable(items);
        next = page + 1 < MAX_RANDOM_LOADS ? page + 1 : undefined;
        return {
          items: comics.map(({ item, info }) => ({
            type: "simpleCarouselItem",
            mangaId: toMangaId(item.path),
            imageUrl: coverOf(item, info),
            title: info.title || item.title,
            subtitle: stats(info),
            contentRating: ContentRating.ADULT,
          })),
          metadata: next !== undefined ? { page: next } : undefined,
        };
      }
      comics = [];
      next = page;
      for (let read = 0; read < MAX_FILL_PAGES && next !== undefined; read++) {
        const { items, hasNext } = parseList(await this.fetchText(`${BASE}${withPage(source.path, next)}`));
        const filtered = source.keep ? items.filter((item) => item.path.startsWith(source.keep!)) : items;
        comics.push(...(await this.readable(filtered)));
        next = hasNext ? next + 1 : undefined;
        if (comics.length >= MIN_FILL) break;
      }
    }
    return {
      items: comics.map(({ item, info }) => ({
        type: "simpleCarouselItem",
        mangaId: toMangaId(item.path),
        imageUrl: coverOf(item, info),
        title: info.title || item.title,
        subtitle: stats(info),
        contentRating: ContentRating.ADULT,
      })),
      metadata: next !== undefined ? { page: next } : undefined,
    };
  }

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
    const meta = query.metadata?.search ?? defaultSearch();
    const sort = sortParams(meta);
    const page0 = metadata?.page ?? 0;
    if ((sortingOption?.id ?? "") === "title-all") return this.titleSearch(text, page0, meta);
    const [mode, which] = (sortingOption?.id ?? "section-all").split("-");
    const { comics, next } = await this.listSearch(mode ?? "section", which ?? "all", text, page0, sort, meta);
    return {
      items: comics.map(({ item, info }) => ({
        mangaId: toMangaId(item.path),
        imageUrl: coverOf(item, info),
        title: info.title || item.title,
        subtitle: stats(info),
        contentRating: ContentRating.ADULT,
      })),
      metadata: next !== undefined ? { page: next } : undefined,
    };
  }

  private async listSearch(
    mode: string,
    which: string,
    text: string,
    page: number,
    sort: string,
    meta?: MultpornSearchMeta,
  ): Promise<{ comics: { item: ListItem; info: ComicInfo }[]; next: number | undefined }> {
    const comics: { item: ListItem; info: ComicInfo }[] = [];
    let next: number | undefined = page;
    for (let read = 0; read < MAX_FILL_PAGES && next !== undefined; read++) {
      const result = await this.listPage(mode, which, text, next, sort, meta);
      comics.push(...result.comics);
      next = result.next;
      if (comics.length >= MIN_FILL) break;
    }
    return { comics, next };
  }

  private async listPage(
    mode: string,
    which: string,
    text: string,
    page: number,
    sort: string,
    meta?: MultpornSearchMeta,
  ): Promise<{ comics: { item: ListItem; info: ComicInfo }[]; next: number | undefined }> {
    if (!text || searchAsksForExcluded(text)) return { comics: [], next: undefined };
    let lists: { url: string; keep: string }[];
    let rest: string[] = [];
    let without: string[] = [];
    let picturePaths: string[] = [];

    if (mode === "tag") {
      const terms = text.split(",").map((t) => t.trim()).filter(Boolean);
      const wanted = terms.filter((t) => !t.startsWith("-")).map(normalize).filter(Boolean);
      without = terms.filter((t) => t.startsWith("-")).map(normalize).filter(Boolean);
      if (!wanted[0] || wanted.some(isExcludedTag)) return { comics: [], next: undefined };
      rest = wanted.slice(1);
      const first = wanted[0];
      lists = TAG_PAGES.filter((t) => which === "all" || t.id === which).map((t) => ({
        url: listUrl(`${t.path}/${encodeURIComponent(first)}`, page, sort),
        keep: t.keep,
      }));
    } else {
      const pool = mode === "artist" ? ARTIST_LOOKUPS : mode === "character" ? CHARACTER_LOOKUPS : SECTION_LOOKUPS;
      const lookups = pool.filter((l) => which === "all" || l.id === which);
      const found = await Promise.all(lookups.map(async (l) => ({ l, path: await this.lookUp(l, text) })));
      const byPath = new Map<string, string[]>();
      for (const { l, path } of found) {
        if (!path) continue;
        if (PICTURE_RE.test(path)) {
          picturePaths.push(path);
        } else {
          byPath.set(path, [...(byPath.get(path) ?? []), l.keep]);
        }
      }
      lists = [...byPath].flatMap(([path, keeps]) => keeps.map((keep) => ({ url: listUrl(path, page, sort), keep })));
    }

    const pictureComics: { item: ListItem; info: ComicInfo }[] = [];
    if (page === 0) {
      for (const path of picturePaths) {
        try {
          const info = await this.pictureInfo(path);
          pictureComics.push({ item: { path, title: info.title, cover: info.cover }, info });
        } catch (e) {
          if (e instanceof CloudflareError) throw e;
        }
      }
    }

    if (!lists.length) {
      return { comics: pictureComics.filter(({ info }) => passesFilters(meta, info)), next: undefined };
    }

    const pages = await Promise.all(
      [...new Set(lists.map((l) => l.url))].map(async (url) => {
        try {
          return { url, ...parseList(await this.fetchText(url)) };
        } catch (e) {
          if (e instanceof CloudflareError) throw e;
          return { url, items: [] as ListItem[], hasNext: false };
        }
      }),
    );
    const items = pages.flatMap((p) => {
      const keeps = lists.filter((l) => l.url === p.url).map((l) => l.keep);
      return p.items.filter((item) => keeps.some((k) => item.path.startsWith(k)));
    });
    const comicComics = (await this.readable(items)).filter(({ info }) => {
      if (!passesFilters(meta, info)) return false;
      if (!rest.length && !without.length) return true;
      const has = new Set(info.tags.flatMap((t) => [normalize(t.slug), normalize(t.name)]));
      return rest.every((tag) => has.has(tag)) && !without.some((tag) => has.has(tag));
    });
    if (pages.length > 1) {
      if (sort.includes("sort_by=title")) comicComics.sort((a, b) => a.info.title.localeCompare(b.info.title, "en", { sensitivity: "base" }));
      if (sort.includes("sort_by=totalcount")) comicComics.sort((a, b) => (b.info.views ?? 0) - (a.info.views ?? 0));
      if (sort.includes("sort_by=value")) comicComics.sort((a, b) => (b.info.rating ?? 0) - (a.info.rating ?? 0));
      if (sort.includes("sort_order=") && /sort_by=(title)&sort_order=DESC|sort_by=(totalcount|value)&sort_order=ASC/.test(sort)) comicComics.reverse();
    }
    const comics = [...pictureComics.filter(({ info }) => passesFilters(meta, info)), ...comicComics];
    return { comics, next: pages.some((p) => p.hasNext) ? page + 1 : undefined };
  }

  private titleShown = { text: "", ids: new Set<string>() };

  private async titleSearch(text: string, page: number, meta?: MultpornSearchMeta): Promise<PagedResults<SearchResultItem>> {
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
      comics.push(...(await this.readable(fresh)).filter(({ info }) => passesFilters(meta, info)));
      current++;
      more = hasNext;
      if (comics.length >= MIN_TITLE_RESULTS) break;
    }
    return {
      items: comics.map(({ item, info }) => ({
        mangaId: toMangaId(item.path),
        imageUrl: coverOf(item, info),
        title: info.title || item.title,
        subtitle: stats(info),
        contentRating: ContentRating.ADULT,
      })),
      metadata: more ? { page: current } : undefined,
    };
  }

  private lookups = new Map<string, string | undefined>();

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

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const path = toPath(mangaId);
    const isPicture = PICTURE_RE.test(path);
    const info = isPicture ? await this.pictureInfo(path) : await this.loadComic(path);
    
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
    const numbers = [
      info.views !== undefined ? `${info.views.toLocaleString("en-US")} views` : "",
      info.rating !== undefined ? `rated ${info.rating} out of 5${info.votes !== undefined ? ` (${info.votes} votes)` : ""}` : "",
    ].filter(Boolean);
    const about = [
      info.authors.length ? `By ${info.authors.join(", ")}.` : "",
      info.sections.length ? `${info.sections.join(", ")}.` : "",
      numbers.length ? `${numbers.join(", ")}.`.replace(/^./, (c) => c.toUpperCase()) : "",
    ]
      .filter(Boolean)
      .join(" ");
    return {
      mangaId,
      mangaInfo: {
        primaryTitle: info.title,
        secondaryTitles: [],
        thumbnailUrl: info.cover || `${BASE}/favicon.png`,
        synopsis: about || (isPicture ? "Picture album on multporn.net." : "Comic on multporn.net."),
        author: info.authors.join(", ") || undefined,
        contentRating: ContentRating.ADULT,
        status: info.status,
        tagGroups,
        shareUrl: `${BASE}/${toPath(mangaId)}`,
      },
    };
  }

  private async seriesParts(path: string, info: ComicInfo): Promise<{ path: string; info: ComicInfo }[]> {
    const self = { path, info };
    const { base } = seriesKey(info.title);
    if (base.length < 3 || !info.authorPaths.length) return [self];
    const query = info.title.replace(/&#0?39;/g, "'").split(/[\s:,\-–]+(?:part|chapter|ch\.?|vol\.?|volume|episode|book|issue|#)?\s*\d/i)[0] ?? info.title;
    let items: ListItem[];
    try {
      items = parseList(await this.fetchText(`${BASE}/search?search_api_views_fulltext=${encodeURIComponent(query)}`)).items;
    } catch (e) {
      if (e instanceof CloudflareError) throw e;
      return [self];
    }
    const kind = (p: string) => (p.includes("/") ? p.split("/")[0] : "mp");
    const candidates = items
      .filter((item) => item.path !== path && kind(item.path) === kind(path) && seriesKey(item.title).base === base)
      .slice(0, MAX_PARTS);
    const authors = new Set(info.authorPaths);
    const parts = (await this.readable(candidates))
      .filter(({ info: other }) => other.authorPaths.some((a) => authors.has(a)))
      .map(({ item, info: other }) => ({ path: item.path, info: other }));
    return [self, ...parts].sort((a, b) => {
      const pa = seriesKey(a.info.title).part ?? 1;
      const pb = seriesKey(b.info.title).part ?? 1;
      return pa - pb || a.info.title.length - b.info.title.length || a.info.title.localeCompare(b.info.title);
    });
  }

  private async pageCount(info: ComicInfo): Promise<number> {
    return parseGallery(await this.fetchText(info.galleryUrl ?? "")).length;
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const path = toPath(sourceManga.mangaId);
    const isPicture = PICTURE_RE.test(path);

    if (isPicture) {
      const html = await this.fetchText(`${BASE}/${path}`);
      const info = parsePictureInfo(html, path);
      
      // If the page has a Juicebox config, it's a single album (e.g. GIFs, some pictures).
      // Ignore any links to other albums to prevent unwanted chapters.
      let albums = /"configUrl":"/.test(html) ? [] : parsePictureAlbums(html);
      
      // Fallback: If no distinct albums are found, treat the current page as a single album.
      if (albums.length === 0) {
        const hasJuicebox = /"configUrl":"/.test(html);
        const hasImages = parseImages(html).length > 0;
        
        if (hasJuicebox || hasImages) {
          albums = [{ path, title: info.title }];
        } else {
          throw new Error("No albums or images found in this category.");
        }
      }

      // Fetch page counts for each album
      const counts: number[] = [];
      for (let i = 0; i < albums.length; i += 6) {
        const batch = albums.slice(i, i + 6);
        const batchCounts = await Promise.all(batch.map(async (album) => {
          try {
            const albumHtml = await this.fetchText(`${BASE}/${album.path}`);
            // Try Juicebox first
            const config = albumHtml.match(/"configUrl":"([^"]+)"/)?.[1]?.replace(/\\\//g, "/");
            if (config) {
              const xml = await this.fetchText(absolute(config));
              return parseGallery(xml).length;
            }
            // Fallback to direct <img> parsing
            return parseImages(albumHtml).length;
          } catch (e) {
            if (e instanceof CloudflareError) throw e;
            return 0;
          }
        }));
        counts.push(...batchCounts);
      }

      return albums.map((album, i) => ({
        chapterId: `${toMangaId(album.path)}@${counts[i] ?? 0}`,
        sourceManga,
        title: `${album.title} (${counts[i] ?? 0} pages)`,
        chapNum: i + 1,
        langCode: "en",
        sortingIndex: i,
      }));
    }

    const info = await this.loadComic(path);
    const found = await this.seriesParts(path, info);
    const parts: { path: string; info: ComicInfo }[] = [];
    for (let i = 0; i < found.length; i += 6) {
      parts.push(
        ...(await Promise.all(
          found.slice(i, i + 6).map(async (p) => (p.path === path ? p : { path: p.path, info: await this.comic(p.path, true).catch(() => p.info) })),
        )),
      );
    }
    this.cache.flush();
    const counts: number[] = [];
    for (const part of parts) counts.push(part.info.pageCount ?? (await this.pageCount(part.info).catch(() => 0)));
    return parts.map((part, i) => ({
      chapterId: `${toMangaId(part.path)}@${counts[i] ?? 0}`,
      sourceManga,
      title: `${parts.length > 1 ? part.info.title : "Comic"} (${counts[i] ?? 0} pages)`,
      chapNum: i + 1,
      langCode: "en",
      sortingIndex: i,
    }));
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const at = chapter.chapterId.lastIndexOf("@");
    const path = at > 0 ? toPath(chapter.chapterId.slice(0, at)) : toPath(chapter.sourceManga.mangaId);
    const isPicture = PICTURE_RE.test(path);
    
    if (isPicture) {
      const albumHtml = await this.fetchText(`${BASE}/${path}`);
      
      // Try to find Juicebox config first
      const config = albumHtml.match(/"configUrl":"([^"]+)"/)?.[1]?.replace(/\\\//g, "/");
      let pages;
      
      if (config) {
        pages = parseGallery(await this.fetchText(absolute(config)));
      }
      
      // Fallback: parse images directly from HTML
      if (!pages || pages.length === 0) {
        pages = parseImages(albumHtml);
      }

      if (pages.length === 0) throw new Error("No images found on this page.");
      
      const originals = getUseOriginals();
      return {
        id: chapter.chapterId,
        mangaId: chapter.sourceManga.mangaId,
        pages: pages.map((p) => (originals ? p.original : p.large)),
      };
    }

    const info = await this.loadComic(path);
    const pages = parseGallery(await this.fetchText(info.galleryUrl ?? ""));
    if (!pages.length) throw new Error("This comic has no pages.");
    const originals = getUseOriginals();
    return {
      id: chapter.chapterId,
      mangaId: chapter.sourceManga.mangaId,
      pages: pages.map((p) => (originals ? p.original : p.large)),
    };
  }

  async getSettingsForm(): Promise<Form> {
    return new MultpornSettingsForm(checkSites);
  }
}

export const Multporn = new MultpornExtension();

const checkSites = async (): Promise<{ name: string; status: string }[]> => {
  const withTimeout = <T,>(work: Promise<T>) =>
    Promise.race([
      work,
      Application.sleep(20).then(() => {
        throw new Error("timeout");
      }),
    ]);
  const explain = (e: unknown) => {
    if (e instanceof CloudflareError) return "Cloudflare check needed";
    const message = (e as Error).message ?? "";
    return /timeout/i.test(message) ? "Not responding" : `Error: ${message.slice(0, 60)}`;
  };
  let first: string | undefined;
  let list: string;
  try {
    const result = await withTimeout(Multporn.getDiscoverSectionItems({ id: "new" } as DiscoverSection, undefined));
    first = (result.items[0] as { mangaId?: string } | undefined)?.mangaId;
    list = result.items.length ? `Working (${result.items.length} comics)` : "No comics came back";
  } catch (e) {
    list = explain(e);
  }
  let pages = "Not checked";
  if (first) {
    try {
      const manga = await withTimeout(Multporn.getMangaDetails(first));
      const chapters = await withTimeout(Multporn.getChapters(manga));
      const chapter = chapters[0];
      const details = chapter ? await withTimeout(Multporn.getChapterDetails(chapter)) : undefined;
      const count = details && "pages" in details ? details.pages.length : 0;
      pages = count ? `Working (${count} pages)` : "No pages came back";
    } catch (e) {
      pages = explain(e);
    }
  }
  return [
    { name: "New list", status: list },
    { name: "Comic pages", status: pages },
  ];
};
setSiteChecker(checkSites);
