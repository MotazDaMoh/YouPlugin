/**
 * Public types for @distube/youtubei plugin.
 *
 * This module centralizes every exported type so consumers can import from
 * `@distube/youtubei/types` or `@distube/youtubei` directly.
 */

import type { Dispatcher } from "undici";

/**
 * YouTube InnerTube client used for streaming/metadata calls.
 *
 * The plugin uses a {@link HybridClientStrategy | hybrid strategy}: the
 * session stays flexible (default WEB for accurate search & rich filters),
 * while streaming / metadata overrides the client at the method level to
 * TV_EMBEDDED or ANDROID — these clients rarely require PoToken and are
 * far less likely to be flagged as bot traffic.
 */
export type StreamClient = "TV_EMBEDDED" | "ANDROID" | "IOS" | "WEB" | "MWEB";

/**
 * The InnerTube client used for search() and metadata extraction.
 *
 * WEB is strongly recommended: it returns the richest search results and
 * exposes the most filters (duration, upload date, features…). The session
 * defaults to WEB so calls like `innertube.search(query)` implicitly run
 * on WEB even without an explicit override.
 */
export type SearchClient = "WEB" | "MWEB";

/**
 * Full hybrid strategy definition — which client is used for each
 * category of call. Methods on {@link InnertubeEngine} consult this
 * mapping at invocation time.
 */
export interface HybridClientStrategy {
  /** Client used for `innertube.search(...)` and basic metadata. */
  search: SearchClient;
  /**
   * Primary client used for `getInfo(id, { client })` stream extraction.
   * Defaults to `TV_EMBEDDED` (highest success rate without PoToken).
   */
  stream: StreamClient;
  /**
   * Fallback client tried if the primary stream client returns a
   * `403` / `Sign-in required` / PoToken error. Defaults to `ANDROID`.
   */
  streamFallback: StreamClient;
}

/**
 * Proxy configuration for all HTTP traffic made by the underlying
 * InnerTube session. Accepts either a plain URL string (e.g.
 * `http://user:pass@host:3128`) or a pre-built undici
 * {@link Dispatcher} for full control (e.g. rotating pools).
 */
export type ProxyConfig = string | Dispatcher;

/**
 * Options passed to the {@link YouTubePlugin} constructor.
 */
export interface YouTubePluginOptions {
  /**
   * Raw cookie header string to attach to every InnerTube request.
   *
   * Example: `"VISITOR_INFO1_LIVE=...; CONSENT=YES+...; SID=..."`.
   *
   * Recommended for production bots: reduces 429/bot-challenge rates
   * dramatically and unlocks age-restricted / premium-only content.
   */
  cookie?: string;
  /**
   * Optional proxy configuration. Accepts either a URL string or a
   * pre-built undici Dispatcher.
   */
  proxy?: ProxyConfig;
  /**
   * Override the default {@link HybridClientStrategy}.
   *
   * @default { search: "WEB", stream: "TV_EMBEDDED", streamFallback: "ANDROID" }
   */
  clients?: Partial<HybridClientStrategy>;
  /**
   * Whether to use youtubei.js' `UniversalCache` for player / session
   * data. Caching dramatically reduces cold-start latency and bot-risk.
   *
   * @default true
   */
  cache?: boolean;
  /**
   * Max number of results returned by `searchSong` / `search` when no
   * explicit limit is supplied.
   *
   * @default 1
   */
  searchLimit?: number;
  /**
   * Preferred audio quality passed to `chooseFormat`.
   *
   * @default "best"
   */
  quality?: "best" | "bestefficiency" | "best_audio" | "best_video";
  /**
   * Language for InnerTube responses (hl). Falls back to `en`.
   */
  language?: string;
  /**
   * Geographic location for InnerTube responses (gl). Falls back to `US`.
   */
  location?: string;
  /**
   * Number of related songs returned by `getRelatedSongs`.
   *
   * @default 10
   */
  relatedLimit?: number;
  /**
   * Optional PoToken – forwarded to `getInfo({ po_token })`. Only set
   * this when you have a valid PoToken generator; leaving it unset is
   * the norm for the hybrid strategy (TV_EMBEDDED / ANDROID do not
   * require one).
   */
  poToken?: string;
  /**
   * Optional visitor data string paired with a PoToken.
   */
  visitorData?: string;
}

/**
 * Minimal search result emitted by {@link InnertubeEngine.search}. The
 * full youtubei.js `Video` object is also exposed via `raw` for callers
 * that need it.
 */
export interface SearchResult {
  id: string;
  title: string;
  url: string;
  duration: number;
  isLive: boolean;
  views: number;
  thumbnail: string | undefined;
  uploader: {
    name: string | undefined;
    url: string | undefined;
  };
}

/**
 * Parsed YouTube URL category – returned by the internal URL parser and
 * used by `YouTubePlugin.validate` / `.resolve` to branch between video
 * and playlist handling.
 */
export type ParsedYouTubeUrl =
  | { kind: "video"; id: string; playlistId?: string }
  | { kind: "playlist"; id: string };

/**
 * Options accepted by {@link InnertubeEngine.getStreamUrl}. Typically
 * callers only set `tryFallback: false` when they want to fail fast on
 * the primary client.
 */
export interface StreamOptions {
  tryFallback?: boolean;
}
