import {
  type AdvancedSearchForm,
  type Chapter,
  type ChapterDetails,
  ContentRating,
  type DiscoverSection,
  type DiscoverSectionItem,
  DiscoverSectionType,
  type ExtensionImpl,
  type Form,
  type PagedResults,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
  type TagSection,
} from "@paperback/types";
import {
  type Album,
  albumId,
  albumProgress,
  albumTitle,
  formatMonth,
  isAlbumId,
  loadAlbumMonth,
  parseAlbumId,
  syncAlbum,
} from "./album";
import { isAllowed, parseTagList, searchAsksForExcluded } from "./filter";
import type { BooruPost, R34Metadata } from "./models";
import type pbconfig from "./pbconfig";
import { defaultSearch, passesFilters, R34SearchForm, type R34SearchMeta } from "./searchForm";
import {
  getCredentials,
  getHiddenArtistsText,
  getHiddenSeriesText,
  getHiddenTagsText,
  getHomeRows,
  getHomeSites,
  getHomeSorts,
  getSharpThumbnails,
  R34SettingsForm,
} from "./settings";
import { R34Interceptor } from "./interceptor";
import { getSite, SITES, type Site, type SortOrder } from "./sites";

const SORT_LABELS: Record<SortOrder, string> = { new: "Newest", score: "Popular", gif: "GIFs" };
/** Home rows per site, in this order. */
const HOME_ORDER: SortOrder[] = ["score", "new", "gif"];
const HOME_TITLES: Record<SortOrder, string> = { score: "Popular", new: "Latest", gif: "GIFs" };

/** Paperback IDs allow letters, digits and ._-@()[]%?#+=/&: only. */
function sortId(site: Site, sort: SortOrder): string {
  return `${site.id}-${sort}`;
}

function parseSortId(id: string): [string, SortOrder] {
  const [siteId, sort] = id.split("-");
  return [siteId ?? "", (sort ?? "new") as SortOrder];
}

function isUsable(site: Site): boolean {
  return !site.needsKey || !!getCredentials(site.id as "rule34xxx" | "gelbooru");
}

function pretty(tag: string): string {
  return tag.replace(/_/g, " ").trim();
}

function tagId(value: string): string {
  return value.replace(/\s+/g, "_").replace(/[^a-zA-Z0-9._\-@()[\]%?#+=/&:]/g, "") || "tag";
}

function postTitle(post: BooruPost, siteName: string): string {
  const characters = post.characters.slice(0, 2).map(pretty);
  const series = post.copyrights[0] ? pretty(post.copyrights[0]) : "";
  const artist = post.artists[0] ? pretty(post.artists[0]) : "";
  let title = characters.join(", ");
  if (series && !title) title = series;
  else if (series) title += ` (${series})`;
  if (artist) title = title ? `${title} by ${artist}` : `by ${artist}`;
  return title || `${siteName} #${post.id}`;
}

/** Small preview, or the mid-size image when Sharper thumbnails is on. */
function thumb(post: BooruPost): string {
  return getSharpThumbnails() ? post.sampleUrl || post.previewUrl : post.previewUrl;
}

/** A filtered search reads on until it has this many posts, up to MAX_FILL_PAGES pages. */
const MIN_FILL = 12;
const MAX_FILL_PAGES = 5;

/** Paperback IDs allow only letters, digits and ._-@()[]%?#+=/&: */
function safeId(text: string): string {
  return text.replace(/[^A-Za-z0-9._\-@()[\]%?#+=/&:]/g, (c) =>
    encodeURIComponent(c).replace(/[!'*~]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`),
  );
}

const ROW_SORT_WORDS: Record<string, SortOrder> = {
  new: "new",
  newest: "new",
  latest: "new",
  score: "score",
  popular: "score",
  gif: "gif",
  gifs: "gif",
};

/**
 * A custom home row as typed: "e621: dragon -feral (score)". The site is
 * optional (the first site on the home page is used) and so is the sort.
 */
function parseRow(text: string, fallback: Site): { site: Site; tags: string[]; sort: SortOrder } {
  let rest = text.trim();
  let site = fallback;
  const siteMatch = rest.match(/^([a-z0-9.]+)\s*:\s*(.*)$/i);
  if (siteMatch) {
    const name = (siteMatch[1] ?? "").toLowerCase().replace(/\./g, "");
    const found = SITES.find((s) => s.id === name || s.name.toLowerCase().replace(/\./g, "") === name || s.name.toLowerCase().replace(/\./g, "").startsWith(name));
    if (found) {
      site = found;
      rest = siteMatch[2] ?? "";
    }
  }
  let sort: SortOrder = "new";
  const sortMatch = rest.match(/^(.*?)\s*\(([a-z]+)\)\s*$/i);
  if (sortMatch && ROW_SORT_WORDS[(sortMatch[2] ?? "").toLowerCase()]) {
    sort = ROW_SORT_WORDS[(sortMatch[2] ?? "").toLowerCase()] ?? "new";
    rest = sortMatch[1] ?? "";
  }
  if (!site.sorts.includes(sort)) sort = "new";
  return { site, tags: rest.split(/\s+/).filter(Boolean), sort };
}

function encodeId(post: BooruPost): string {
  return `${post.site}:${post.id}`;
}

function decodeId(mangaId: string): { site: Site; postId: string } {
  const [siteId, postId] = mangaId.split(":");
  if (!siteId || !postId) throw new Error("This post link isn't valid.");
  return { site: getSite(siteId), postId };
}

export class R34Extension implements ExtensionImpl<typeof pbconfig> {
  private interceptor = new R34Interceptor("r34-images");

  async initialise(): Promise<void> {
    this.interceptor.registerInterceptor();
  }

  /** Hidden tags, artists and series together: on these sites they're all tags. */
  private hiddenTags(): Set<string> {
    return parseTagList([getHiddenTagsText(), getHiddenArtistsText(), getHiddenSeriesText()].join(" "));
  }

  private visible(posts: BooruPost[]): BooruPost[] {
    const hidden = this.hiddenTags();
    return posts.filter((post) => isAllowed(post, hidden));
  }

  /** A single post, or an error if it doesn't exist or isn't allowed. */
  private async loadPost(mangaId: string): Promise<{ site: Site; post: BooruPost }> {
    const { site, postId } = decodeId(mangaId);
    const post = await site.getPost(postId);
    if (!post || !isAllowed(post, this.hiddenTags())) {
      throw new Error("This post isn't available.");
    }
    return { site, post };
  }

  // Home page -----------------------------------------------------------------

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    const home = new Set(getHomeSites());
    const sorts = new Set(getHomeSorts());
    const sites = SITES.filter((site) => home.has(site.id) && isUsable(site));
    const fallback = sites[0] ?? SITES.find(isUsable) ?? getSite("e621");
    const custom = getHomeRows().map((text) => {
      const row = parseRow(text, fallback);
      const label = row.sort === "score" ? " · Popular" : row.sort === "gif" ? " · GIFs" : "";
      return {
        id: `row:${row.site.id}:${row.sort}:${safeId(row.tags.join(" "))}`,
        title: `${row.site.name}: ${row.tags.join(" ").replace(/_/g, " ")}${label}`,
        type: DiscoverSectionType.simpleCarousel,
      };
    });
    const builtin = sites.flatMap((site) =>
      HOME_ORDER.filter((sort) => sorts.has(sort) && site.sorts.includes(sort)).map((sort) => ({
        id: sortId(site, sort),
        title: `${site.name}: ${HOME_TITLES[sort]}`,
        type: DiscoverSectionType.simpleCarousel,
      })),
    );
    return [...custom, ...builtin];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: R34Metadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const custom = section.id.match(/^row:([a-z0-9]+):([a-z]+):(.*)$/);
    let site: Site;
    let sort: SortOrder;
    let tags: string[] = [];
    if (custom) {
      site = getSite(custom[1] ?? "");
      sort = (custom[2] ?? "new") as SortOrder;
      tags = decodeURIComponent(custom[3] ?? "").split(/\s+/).filter(Boolean);
      if (searchAsksForExcluded(tags)) return { items: [] };
    } else {
      const [siteId, sortOrder] = parseSortId(section.id);
      site = getSite(siteId);
      sort = sortOrder;
    }
    const page = metadata?.page ?? 1;
    const result = await site.search(tags, page, sort);
    return {
      items: this.visible(result.posts).map((post) => ({
        type: "simpleCarouselItem",
        mangaId: encodeId(post),
        imageUrl: thumb(post),
        title: postTitle(post, site.name),
        subtitle: `★ ${post.score}`,
        contentRating: post.rating,
      })),
      metadata: result.hasMore ? { page: page + 1 } : undefined,
    };
  }

  // Search ----------------------------------------------------------------------

  async getSortingOptions(): Promise<SortingOption[]> {
    return SITES.filter(isUsable).flatMap((site) =>
      site.sorts.map((sort) => ({ id: sortId(site, sort), label: `${site.name}: ${SORT_LABELS[sort]}` })),
    );
  }

  async getAdvancedSearchForm(query: SearchQuery<{ search?: R34SearchMeta }>): Promise<AdvancedSearchForm> {
    return new R34SearchForm(query.metadata?.search);
  }

  async getSearchResults(
    query: SearchQuery<{ search?: R34SearchMeta } & R34Metadata>,
    metadata: R34Metadata | undefined,
    sortingOption: SortingOption | undefined,
  ): Promise<PagedResults<SearchResultItem>> {
    const fallback = SITES.find(isUsable) ?? getSite("e621");
    const [siteId, sort] = parseSortId(sortingOption?.id || sortId(fallback, "new"));
    const site = getSite(siteId);
    const tags = (query.title ?? "").trim().split(/\s+/).filter(Boolean);
    if (searchAsksForExcluded(tags)) return { items: [] };

    const filters = query.metadata?.search ?? defaultSearch();
    const page = metadata?.page ?? 1;
    // Score and rating filters can leave a page nearly empty; read on.
    let next: number | undefined = page;
    const posts: BooruPost[] = [];
    let firstVisible: BooruPost | undefined;
    for (let read = 0; read < MAX_FILL_PAGES && next !== undefined; read++) {
      const result = await site.search(tags, next, sort);
      const visible = this.visible(result.posts);
      firstVisible ??= visible[0];
      posts.push(...visible.filter((post) => passesFilters(filters, post)));
      next = result.hasMore ? next + 1 : undefined;
      if (posts.length >= MIN_FILL) break;
    }
    const items: SearchResultItem[] = posts.map((post) => ({
      mangaId: encodeId(post),
      imageUrl: thumb(post),
      title: postTitle(post, site.name),
      subtitle: `★ ${post.score}`,
      contentRating: post.rating,
    }));
    // First result: the whole search as an album that can go in the library.
    if (page === 1 && tags.length > 0 && firstVisible) {
      const album: Album = { site, sort: sort === "gif" ? "gif" : "new", tags };
      items.unshift({
        mangaId: albumId(site, album.sort, tags),
        imageUrl: thumb(posts[0] ?? firstVisible),
        title: albumTitle(album),
        subtitle: "Every post in one place",
        contentRating: ContentRating.ADULT,
      });
    }
    return { items, metadata: next !== undefined ? { page: next } : undefined };
  }

  // Albums ----------------------------------------------------------------------

  private async albumDetails(mangaId: string): Promise<SourceManga> {
    const album = parseAlbumId(mangaId);
    if (searchAsksForExcluded(album.tags)) throw new Error("This album isn't available.");
    const first = this.visible((await album.site.search(album.tags, 1, album.sort)).posts)[0];
    const progress = albumProgress(mangaId);
    const loaded = !progress
      ? ""
      : progress.done
        ? ` All ${progress.posts} posts are loaded.`
        : ` ${progress.posts} posts loaded so far; older posts keep loading each time the album refreshes.`;
    return {
      mangaId,
      mangaInfo: {
        primaryTitle: albumTitle(album),
        secondaryTitles: [],
        thumbnailUrl: first ? thumb(first) : "https://rule34.xxx/favicon.ico",
        synopsis: `Posts from ${album.site.name} tagged ${album.tags.join(" ")}${album.sort === "gif" ? ", GIFs only" : ""}, one chapter per upload month. Add it to your library and library updates bring in new posts.${loaded}`,
        contentRating: ContentRating.ADULT,
        status: "Ongoing",
        tagGroups: [
          {
            id: "search",
            title: "Search",
            tags: album.tags.map((t) => ({ id: tagId(t), title: pretty(t) })),
          },
        ],
      },
    };
  }

  private async albumChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const album = parseAlbumId(sourceManga.mangaId);
    if (searchAsksForExcluded(album.tags)) return [];
    const months = await syncAlbum(sourceManga.mangaId, album, (p) => this.visible(p));
    // Volume = year and chapter = month, so numbers stay the same as older
    // months fill in below them.
    return months.map((m) => ({
      chapterId: m.month,
      sourceManga,
      title: `${formatMonth(m)} (${m.count} post${m.count === 1 ? "" : "s"})`,
      volume: m.year,
      chapNum: m.monthNumber,
      langCode: "en",
      publishDate: new Date(m.year, m.monthNumber - 1, 1),
      sortingIndex: m.year * 12 + m.monthNumber,
    }));
  }

  private async albumChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const mangaId = chapter.sourceManga.mangaId;
    let pages = loadAlbumMonth(mangaId, chapter.chapterId);
    if (!pages) {
      await this.albumChapters(chapter.sourceManga);
      pages = loadAlbumMonth(mangaId, chapter.chapterId);
    }
    if (!pages?.length) throw new Error("This month isn't loaded in the album yet. Refresh the album.");
    return { id: chapter.chapterId, mangaId, pages };
  }

  // Posts -----------------------------------------------------------------------

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    if (isAlbumId(mangaId)) return this.albumDetails(mangaId);
    const { site, post } = await this.loadPost(mangaId);
    const named = new Set([...post.artists, ...post.characters, ...post.copyrights]);
    const groups: [string, string, string[]][] = [
      ["artists", "Artists", post.artists],
      ["characters", "Characters", post.characters],
      ["copyrights", "Series", post.copyrights],
      ["tags", "Tags", post.tags.filter((t) => !named.has(t)).slice(0, 80)],
    ];
    const tagGroups: TagSection[] = groups
      .filter(([, , tags]) => tags.length > 0)
      .map(([id, title, tags]) => ({
        id,
        title,
        tags: tags.map((t) => ({ id: tagId(t), title: pretty(t) })),
      }));

    return {
      mangaId,
      mangaInfo: {
        primaryTitle: postTitle(post, site.name),
        secondaryTitles: [`${site.name} #${post.id}`],
        thumbnailUrl: thumb(post),
        synopsis: `${site.name} post #${post.id}. Score ${post.score}.`,
        author: post.artists.map(pretty).join(", ") || undefined,
        rating: undefined,
        contentRating: post.rating === ContentRating.EVERYONE ? ContentRating.EVERYONE : post.rating,
        status: "Completed",
        tagGroups,
      },
    };
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    if (isAlbumId(sourceManga.mangaId)) return this.albumChapters(sourceManga);
    const { postId } = decodeId(sourceManga.mangaId);
    return [
      {
        chapterId: postId,
        sourceManga,
        title: "Image",
        chapNum: 1,
        langCode: "en",
      },
    ];
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    if (isAlbumId(chapter.sourceManga.mangaId)) return this.albumChapterDetails(chapter);
    const { post } = await this.loadPost(chapter.sourceManga.mangaId);
    return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, pages: [post.fileUrl] };
  }

  // Settings ----------------------------------------------------------------------

  async getSettingsForm(): Promise<Form> {
    return new R34SettingsForm();
  }
}

export const R34 = new R34Extension();
