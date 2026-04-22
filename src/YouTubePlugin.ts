/**
 * DisTube ExtractorPlugin wrapper over {@link InnertubeEngine}.
 *
 * Why `ExtractorPlugin` and not `InfoExtractorPlugin` / `PlayableExtractorPlugin`?
 * - `ExtractorPlugin` lets us resolve both URLs and free-text search queries
 *   into a full `Song` / `Playlist`, return a stream URL, AND expose related
 *   songs with a single class — which is exactly what a production bot needs
 *   from a YouTube source.
 */

import { ExtractorPlugin, Playlist, Song } from "distube";
import type { ResolveOptions } from "distube";
import {
  InnertubeEngine,
  type EnginePlaylistInfo,
  type EngineVideoInfo,
} from "./InnertubeEngine.js";
import { isSupportedYouTubeUrl, parseYouTubeUrl } from "./parsers.js";
import type { YouTubePluginOptions } from "../types/index.js";

const SOURCE_NAME = "youtube";

export class YouTubePlugin extends ExtractorPlugin {
  public readonly engine: InnertubeEngine;
  private readonly searchLimit: number;
  private readonly relatedLimit: number;

  constructor(options: YouTubePluginOptions = {}) {
    super();
    this.engine = new InnertubeEngine(options);
    this.searchLimit = options.searchLimit ?? 1;
    this.relatedLimit = options.relatedLimit ?? 10;
  }

  override validate(url: string): boolean {
    return isSupportedYouTubeUrl(url);
  }

  override async resolve<T>(
    url: string,
    options: ResolveOptions<T>,
  ): Promise<Song<T> | Playlist<T>> {
    const parsed = parseYouTubeUrl(url);
    if (!parsed) {
      // validate() already filtered, but be defensive.
      throw new Error(`Unsupported YouTube URL: ${url}`);
    }

    if (parsed.kind === "playlist") {
      const playlist = await this.engine.getPlaylistInfo(parsed.id);
      return this.toPlaylist(playlist, options);
    }

    // Video (may also carry a playlistId, but DisTube's resolve contract
    // returns either a single Song or a Playlist — we choose Song here
    // because the user clicked a specific video).
    const info = await this.engine.getVideoInfo(parsed.id);
    return this.toSong(info, options);
  }

  override async searchSong<T>(
    query: string,
    options: ResolveOptions<T>,
  ): Promise<Song<T> | null> {
    const results = await this.engine.search(query, this.searchLimit);
    const first = results[0];
    if (!first) return null;
    // Upgrade to a full video info so durations / ageRestricted are accurate.
    try {
      const info = await this.engine.getVideoInfo(first.id);
      return this.toSong(info, options);
    } catch {
      // Fall back to search-level data if metadata lookup fails.
      return this.toSong(
        {
          id: first.id,
          title: first.title,
          url: first.url,
          duration: first.duration,
          isLive: first.isLive,
          views: first.views,
          likes: undefined,
          thumbnail: first.thumbnail,
          ageRestricted: false,
          uploader: first.uploader,
        },
        options,
      );
    }
  }

  override async getStreamURL<T>(song: Song<T>): Promise<string> {
    const id = song.id || this.extractIdFromSong(song);
    if (!id) {
      throw new Error("Cannot derive YouTube video id from song");
    }
    return this.engine.getStreamUrl(id);
  }

  override async getRelatedSongs(song: Song): Promise<Song[]> {
    const id = song.id || this.extractIdFromSong(song);
    if (!id) return [];
    const related = await this.engine.getRelated(id, this.relatedLimit);
    return related.map((r) => this.toSong(r, {}));
  }

  // ---------------------------------------------------------------------
  // Mappers
  // ---------------------------------------------------------------------

  private toSong<T>(info: EngineVideoInfo, options: ResolveOptions<T>): Song<T> {
    return new Song<T>(
      {
        plugin: this,
        source: SOURCE_NAME,
        playFromSource: true,
        id: info.id,
        name: info.title,
        isLive: info.isLive,
        duration: info.duration,
        url: info.url,
        thumbnail: info.thumbnail,
        views: info.views,
        likes: info.likes,
        uploader: info.uploader,
        ageRestricted: info.ageRestricted,
      },
      options,
    );
  }

  private toPlaylist<T>(
    info: EnginePlaylistInfo,
    options: ResolveOptions<T>,
  ): Playlist<T> {
    const songs = info.videos.map((v) => this.toSong(v, options));
    return new Playlist<T>(
      {
        source: SOURCE_NAME,
        id: info.id,
        name: info.title,
        url: info.url,
        thumbnail: info.thumbnail,
        songs,
      },
      options,
    );
  }

  private extractIdFromSong(song: Song): string | undefined {
    if (song.id) return song.id;
    if (song.url) {
      const parsed = parseYouTubeUrl(song.url);
      if (parsed && parsed.kind === "video") return parsed.id;
    }
    return undefined;
  }
}
