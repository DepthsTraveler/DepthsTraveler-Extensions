import type { ContentRating } from "@paperback/types";

export type SiteId = "rule34xxx" | "e621" | "danbooru" | "gelbooru" | "paheal" | "tbib" | "yandere";

export interface BooruPost {
  site: SiteId;
  id: string;
  /** Full-size image. */
  fileUrl: string;
  previewUrl: string;
  /** The site's mid-size version (about 850 px), when it has one. */
  sampleUrl?: string;
  /** All tags, flat. */
  tags: string[];
  artists: string[];
  characters: string[];
  copyrights: string[];
  score: number;
  rating: ContentRating;
  /** True for GIF files. */
  isGif: boolean;
  /** Upload time in ms since 1970, when the site gives one. */
  createdAt?: number;
  /** The file's MD5, the same on every site that has it: used to drop duplicates. */
  md5?: string;
  /** Set when this post is a variant of another (clothed/nude, censored/uncensored...). */
  parentId?: string;
  /** True when other posts are variants of this one. */
  hasChildren?: boolean;
  /** e621 lists the variant IDs directly. */
  childIds?: string[];
}

export interface PostPage {
  posts: BooruPost[];
  /** False when the site returned fewer posts than asked for. */
  hasMore: boolean;
  /** Lowest post ID the site sent, counting posts that were dropped. */
  lastId?: number;
}

export type R34Metadata = {
  page: number;
  /** Search tags after a misspelled tag was fixed on page 1. */
  tags?: string[];
};
