/**
 * The Hybrid Client Engine.
 *
 * The session is created *without* pinning `client_type` globally — it
 * stays generic so `search()` and metadata calls run on the default WEB
 * client (accurate, rich filters) while `getInfo(id, { client })`
 * overrides the client at the **method level** for stream extraction.
 * This avoids the "Client Mismatch" / "Session Locked" class of errors
 * that arise when people force a single client at session construction.
 *
 * If the primary streaming client (TV_EMBEDDED by default) returns a
 * 403 / sign-in / PoToken challenge, we transparently fall back to the
 * secondary client (ANDROID by default). Both are very rarely flagged
 * as bot traffic because they represent real first-party YouTube
 * clients that historically did not require PoToken.
 */

import { ProxyAgent, setGlobalDispatcher, type Dispatcher } from "undici";
import { Innertube, UniversalCache, YT } from "youtubei.js";
import type {
  HybridClientStrategy,
  SearchResult,
  StreamOptions,
  YouTubePluginOptions,
} from "../types/index.js";
import {
  BotDetectionError,
  InvalidYouTubeUrlError,
  StreamUnavailableError,
  YouTubePluginError,
  isBotDetectionError,
} from "./errors.js";
import {
  canonicalPlaylistUrl,
  canonicalVideoUrl,
  parseYouTubeUrl,
} from "./parsers.js";

const DEFAULT_STRATEGY: HybridClientStrategy = {
  search: "WEB",
  stream: "TV_EMBEDDED",
  streamFallback: "ANDROID",
};

export interface EngineVideoInfo {
  id: string;
  title: string;
  url: string;
  duration: number;
  isLive: boolean;
  views: number;
  likes: number | undefined;
  thumbnail: string | undefined;
  ageRestricted: boolean;
  uploader: {
    name: string | undefined;
    url: string | undefined;
  };
}

export interface EnginePlaylistInfo {
  id: string;
  title: string;
  url: string;
  thumbnail: string | undefined;
  videos: EngineVideoInfo[];
}

/**
 * Low-level wrapper around a single shared {@link Innertube} session.
 * Intentionally independent from DisTube so it can also be reused
 * standalone (tests, CLIs, other bots).
 */
export class InnertubeEngine {
  private innertube: Innertube | null = null;
  private initPromise: Promise<Innertube> | null = null;
  private readonly options: YouTubePluginOptions;
  public readonly strategy: HybridClientStrategy;

  constructor(options: YouTubePluginOptions = {}) {
    this.options = options;
    this.strategy = { ...DEFAULT_STRATEGY, ...(options.clients ?? {}) };
    if (options.proxy) {
      this.applyProxy(options.proxy);
    }
  }

  /**
   * Installs a process-wide undici dispatcher so every `fetch` made by
   * youtubei.js (which uses native fetch under the hood) routes through
   * the proxy. If a pre-built Dispatcher is supplied we use it verbatim.
   */
  private applyProxy(proxy: string | Dispatcher): void {
    try {
      const dispatcher: Dispatcher =
        typeof proxy === "string" ? new ProxyAgent({ uri: proxy }) : proxy;
      setGlobalDispatcher(dispatcher);
    } catch (err) {
      throw new YouTubePluginError(
        "PROXY_SETUP_FAILED",
        `Failed to configure proxy: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Lazily creates (and memoises) the InnerTube session. Concurrent
   * callers share the same in-flight promise.
   */
  public async getInnertube(): Promise<Innertube> {
    if (this.innertube) return this.innertube;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async (): Promise<Innertube> => {
      try {
        const config: Parameters<typeof Innertube.create>[0] = {
          cache: this.options.cache === false ? undefined : new UniversalCache(true),
          generate_session_locally: true,
          retrieve_player: true,
          lang: this.options.language ?? "en",
          location: this.options.location ?? "US",
        };
        if (this.options.cookie) {
          (config as Record<string, unknown>)["cookie"] = this.options.cookie;
        }
        if (this.options.visitorData) {
          (config as Record<string, unknown>)["visitor_data"] = this.options.visitorData;
        }
        if (this.options.poToken) {
          (config as Record<string, unknown>)["po_token"] = this.options.poToken;
        }
        const yt = await Innertube.create(config);
        this.innertube = yt;
        return yt;
      } catch (err) {
        this.initPromise = null;
        throw new YouTubePluginError(
          "INNERTUBE_INIT_FAILED",
          `Failed to initialize InnerTube: ${(err as Error).message}`,
        );
      }
    })();

    return this.initPromise;
  }

  /**
   * Search using the WEB client (session default) for rich, accurate
   * results. The user-facing `{ client: 'WEB' }` semantics are enforced
   * by the session itself; youtubei.js' `search()` ignores an explicit
   * client override because the search endpoint is WEB-only anyway.
   */
  public async search(query: string, limit: number): Promise<SearchResult[]> {
    const q = query.trim();
    if (!q) return [];
    const yt = await this.getInnertube();
    try {
      // youtubei.js' search() runs against the session client (WEB by
      // default). We keep the session WEB so search accuracy stays high.
      const searchResponse = await yt.search(q, { type: "video" });
      const videos = searchResponse.videos ?? [];
      const out: SearchResult[] = [];
      for (const v of videos) {
        if (out.length >= limit) break;
        const mapped = this.mapSearchNode(v);
        if (mapped) out.push(mapped);
      }
      return out;
    } catch (err) {
      throw new YouTubePluginError(
        "SEARCH_FAILED",
        `Search for "${q}" failed: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Resolves a single video (including live streams) to a normalised
   * {@link EngineVideoInfo}. Always uses WEB for metadata because its
   * response carries the richest fields (likes, description, etc.).
   */
  public async getVideoInfo(idOrUrl: string): Promise<EngineVideoInfo> {
    const id = this.normaliseVideoId(idOrUrl);
    const yt = await this.getInnertube();
    try {
      const info = await yt.getBasicInfo(id, this.strategy.search);
      return this.mapVideoInfo(info, id);
    } catch (err) {
      // Many metadata errors are also bot-challenges; retry with the
      // streaming client as a last resort (it has less metadata but
      // usually succeeds).
      if (isBotDetectionError(err)) {
        try {
          const info = await yt.getBasicInfo(id, this.strategy.stream);
          return this.mapVideoInfo(info, id);
        } catch {
          // fall through
        }
      }
      throw new YouTubePluginError(
        "METADATA_FAILED",
        `Failed to fetch metadata for ${id}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Resolves a YouTube playlist to a list of normalised videos.
   */
  public async getPlaylistInfo(idOrUrl: string): Promise<EnginePlaylistInfo> {
    const id = this.normalisePlaylistId(idOrUrl);
    const yt = await this.getInnertube();
    try {
      const playlist = await yt.getPlaylist(id);
      const videos: EngineVideoInfo[] = [];
      const items = playlist.videos ?? [];
      for (const item of items) {
        const mapped = this.mapPlaylistVideo(item);
        if (mapped) videos.push(mapped);
      }
      return {
        id,
        title: playlist.info?.title ?? "Untitled Playlist",
        url: canonicalPlaylistUrl(id),
        thumbnail: this.pickThumbnail(playlist.info?.thumbnails),
        videos,
      };
    } catch (err) {
      throw new YouTubePluginError(
        "PLAYLIST_FAILED",
        `Failed to fetch playlist ${id}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Core hybrid-client method: returns a playable audio URL for the
   * given video id. Automatically falls back to the secondary client
   * on 403 / bot-detection errors.
   */
  public async getStreamUrl(
    idOrUrl: string,
    options: StreamOptions = {},
  ): Promise<string> {
    const id = this.normaliseVideoId(idOrUrl);
    const yt = await this.getInnertube();

    const tryClient = async (client: HybridClientStrategy["stream"]): Promise<string> => {
      const info = await yt.getInfo(id, client);

      if (info.basic_info?.is_live) {
        const hls = info.streaming_data?.hls_manifest_url;
        if (typeof hls === "string" && hls.length > 0) return hls;
        const dash = info.streaming_data?.dash_manifest_url;
        if (typeof dash === "string" && dash.length > 0) return dash;
        throw new StreamUnavailableError(id, "live stream has no HLS/DASH manifest");
      }

      const format = this.chooseAudioFormat(info);
      if (!format) {
        throw new StreamUnavailableError(id, "no audio-only format available");
      }
      const url = format.decipher(yt.session.player);
      if (typeof url !== "string" || url.length === 0) {
        throw new StreamUnavailableError(id, "decipher returned empty URL");
      }
      return url;
    };

    try {
      return await tryClient(this.strategy.stream);
    } catch (err) {
      const shouldFallback =
        options.tryFallback !== false &&
        (isBotDetectionError(err) || err instanceof StreamUnavailableError);
      if (!shouldFallback) {
        if (err instanceof StreamUnavailableError) throw err;
        throw new YouTubePluginError(
          "STREAM_FAILED",
          `[${this.strategy.stream}] ${(err as Error).message}`,
        );
      }
      try {
        return await tryClient(this.strategy.streamFallback);
      } catch (fallbackErr) {
        if (isBotDetectionError(fallbackErr)) {
          throw new BotDetectionError(
            this.strategy.streamFallback,
            (fallbackErr as Error).message,
          );
        }
        if (fallbackErr instanceof StreamUnavailableError) throw fallbackErr;
        throw new YouTubePluginError(
          "STREAM_FAILED_FALLBACK",
          `Primary (${this.strategy.stream}) and fallback (${this.strategy.streamFallback}) both failed: ${(fallbackErr as Error).message}`,
        );
      }
    }
  }

  /**
   * Returns up to `limit` related videos for a given id. Uses WEB
   * because the related feed only populates reliably there.
   */
  public async getRelated(id: string, limit: number): Promise<EngineVideoInfo[]> {
    const yt = await this.getInnertube();
    try {
      const info = await yt.getInfo(id, this.strategy.search);
      const related = info.watch_next_feed ?? [];
      const out: EngineVideoInfo[] = [];
      for (const item of related) {
        if (out.length >= limit) break;
        const mapped = this.mapRelatedNode(item);
        if (mapped && mapped.id !== id) out.push(mapped);
      }
      return out;
    } catch (err) {
      throw new YouTubePluginError(
        "RELATED_FAILED",
        `Failed to fetch related for ${id}: ${(err as Error).message}`,
      );
    }
  }

  // ---------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------

  private normaliseVideoId(idOrUrl: string): string {
    if (/^[a-zA-Z0-9_-]{11}$/.test(idOrUrl)) return idOrUrl;
    const parsed = parseYouTubeUrl(idOrUrl);
    if (parsed && parsed.kind === "video") return parsed.id;
    throw new InvalidYouTubeUrlError(idOrUrl);
  }

  private normalisePlaylistId(idOrUrl: string): string {
    if (/^[a-zA-Z0-9_-]{13,42}$/.test(idOrUrl)) return idOrUrl;
    const parsed = parseYouTubeUrl(idOrUrl);
    if (parsed && parsed.kind === "playlist") return parsed.id;
    throw new InvalidYouTubeUrlError(idOrUrl);
  }

  /**
   * Picks the highest-bitrate audio-only format. Falls back to any
   * audio-carrying format if no adaptive audio track exists (very
   * rare, typically only on live-DVR fragments).
   */
  private chooseAudioFormat(info: YT.VideoInfo): ReturnType<YT.VideoInfo["chooseFormat"]> | null {
    try {
      return info.chooseFormat({ type: "audio", quality: "best" });
    } catch {
      try {
        return info.chooseFormat({ type: "audio", quality: "bestefficiency" });
      } catch {
        try {
          return info.chooseFormat({ quality: "best" });
        } catch {
          return null;
        }
      }
    }
  }

  private mapVideoInfo(info: YT.VideoInfo, fallbackId: string): EngineVideoInfo {
    const b = info.basic_info ?? {};
    const id = (b.id as string | undefined) ?? fallbackId;
    const title = (b.title as string | undefined) ?? "Unknown title";
    const duration = (b.duration as number | undefined) ?? 0;
    const views = (b.view_count as number | undefined) ?? 0;
    const likes = (b.like_count as number | undefined);
    const isLive = Boolean(b.is_live);
    const thumb = this.pickThumbnail(b.thumbnail);
    const author = (b.author as string | undefined);
    const channelId = (b.channel_id as string | undefined);
    return {
      id,
      title,
      url: canonicalVideoUrl(id),
      duration,
      isLive,
      views,
      likes,
      thumbnail: thumb,
      ageRestricted: Boolean(info.playability_status?.status === "LOGIN_REQUIRED"),
      uploader: {
        name: author,
        url: channelId ? `https://www.youtube.com/channel/${channelId}` : undefined,
      },
    };
  }

  private mapSearchNode(node: unknown): SearchResult | null {
    const n = node as Record<string, unknown>;
    const id =
      (n["id"] as string | undefined) ??
      (n["video_id"] as string | undefined);
    if (typeof id !== "string" || id.length === 0) return null;
    const title = this.stringifyText(n["title"]);
    const durationSec = this.extractDurationSeconds(n["duration"]);
    const isLive = Boolean(
      (n["is_live"] as boolean | undefined) ??
        (n["badges"] as unknown[] | undefined)?.some((b) =>
          String((b as Record<string, unknown>)["label"] ?? "")
            .toUpperCase()
            .includes("LIVE"),
        ),
    );
    const views = this.extractViewCount(n["view_count"]);
    const thumb = this.pickThumbnail((n["thumbnails"] as unknown[]) ?? (n["best_thumbnail"] as unknown));
    const author = n["author"] as Record<string, unknown> | undefined;
    return {
      id,
      title: title || "Unknown title",
      url: canonicalVideoUrl(id),
      duration: durationSec,
      isLive,
      views,
      thumbnail: thumb,
      uploader: {
        name: author ? this.stringifyText(author["name"]) : undefined,
        url: author && typeof author["url"] === "string" ? (author["url"] as string) : undefined,
      },
    };
  }

  private mapPlaylistVideo(node: unknown): EngineVideoInfo | null {
    const n = node as Record<string, unknown>;
    const id =
      (n["id"] as string | undefined) ??
      (n["video_id"] as string | undefined);
    if (typeof id !== "string" || id.length === 0) return null;
    const title = this.stringifyText(n["title"]);
    const duration = this.extractDurationSeconds(n["duration"]);
    const author = n["author"] as Record<string, unknown> | undefined;
    return {
      id,
      title: title || "Unknown title",
      url: canonicalVideoUrl(id),
      duration,
      isLive: Boolean(n["is_live"]),
      views: this.extractViewCount(n["view_count"]),
      likes: undefined,
      thumbnail: this.pickThumbnail(
        (n["thumbnails"] as unknown[]) ?? (n["best_thumbnail"] as unknown),
      ),
      ageRestricted: false,
      uploader: {
        name: author ? this.stringifyText(author["name"]) : undefined,
        url: author && typeof author["url"] === "string" ? (author["url"] as string) : undefined,
      },
    };
  }

  private mapRelatedNode(node: unknown): EngineVideoInfo | null {
    // Related feed items share shape with playlist videos.
    return this.mapPlaylistVideo(node);
  }

  private stringifyText(value: unknown): string {
    if (value === null || value === undefined) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (typeof value === "object") {
      const v = value as Record<string, unknown>;
      if (typeof v["text"] === "string") return v["text"] as string;
      if (typeof v["toString"] === "function") {
        try {
          const s = (v as { toString(): string }).toString();
          if (typeof s === "string" && s !== "[object Object]") return s;
        } catch {
          /* ignore */
        }
      }
    }
    return "";
  }

  private pickThumbnail(value: unknown): string | undefined {
    if (!value) return undefined;
    if (typeof value === "string") return value;
    if (Array.isArray(value)) {
      // Pick the largest entry by width*height when available.
      let best: { url: string; score: number } | null = null;
      for (const entry of value) {
        if (!entry || typeof entry !== "object") continue;
        const e = entry as Record<string, unknown>;
        const url = typeof e["url"] === "string" ? (e["url"] as string) : undefined;
        if (!url) continue;
        const w = typeof e["width"] === "number" ? (e["width"] as number) : 0;
        const h = typeof e["height"] === "number" ? (e["height"] as number) : 0;
        const score = w * h || url.length;
        if (!best || score > best.score) best = { url, score };
      }
      return best?.url;
    }
    if (typeof value === "object") {
      const v = value as Record<string, unknown>;
      if (typeof v["url"] === "string") return v["url"] as string;
      if (Array.isArray(v["thumbnails"])) return this.pickThumbnail(v["thumbnails"]);
    }
    return undefined;
  }

  private extractDurationSeconds(value: unknown): number {
    if (typeof value === "number") return Math.max(0, Math.floor(value));
    if (value && typeof value === "object") {
      const v = value as Record<string, unknown>;
      if (typeof v["seconds"] === "number") return v["seconds"] as number;
      if (typeof v["text"] === "string") return this.parseTimestamp(v["text"] as string);
    }
    if (typeof value === "string") return this.parseTimestamp(value);
    return 0;
  }

  private parseTimestamp(raw: string): number {
    const parts = raw.split(":").map((p) => parseInt(p, 10));
    if (parts.some((p) => Number.isNaN(p))) return 0;
    let total = 0;
    for (const p of parts) total = total * 60 + p;
    return total;
  }

  private extractViewCount(value: unknown): number {
    if (typeof value === "number") return value;
    if (value && typeof value === "object") {
      const v = value as Record<string, unknown>;
      if (typeof v["text"] === "string") {
        const match = (v["text"] as string).replace(/,/g, "").match(/\d+/);
        return match ? parseInt(match[0], 10) : 0;
      }
    }
    if (typeof value === "string") {
      const match = value.replace(/,/g, "").match(/\d+/);
      return match ? parseInt(match[0], 10) : 0;
    }
    return 0;
  }
}
