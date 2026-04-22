/**
 * @distube/youtubei — public entry point.
 *
 * ```ts
 * import { YouTubePlugin } from "@distube/youtubei";
 * import { DisTube } from "distube";
 *
 * const distube = new DisTube(client, {
 *   plugins: [new YouTubePlugin({ cookie: process.env.YT_COOKIE })],
 * });
 * ```
 */

export { YouTubePlugin } from "./YouTubePlugin.js";
export { InnertubeEngine } from "./InnertubeEngine.js";
export {
  YouTubePluginError,
  BotDetectionError,
  StreamUnavailableError,
  InvalidYouTubeUrlError,
  isBotDetectionError,
} from "./errors.js";
export {
  parseYouTubeUrl,
  isSupportedYouTubeUrl,
  canonicalVideoUrl,
  canonicalPlaylistUrl,
} from "./parsers.js";
export type {
  YouTubePluginOptions,
  HybridClientStrategy,
  SearchClient,
  StreamClient,
  ProxyConfig,
  SearchResult,
  ParsedYouTubeUrl,
  StreamOptions,
} from "../types/index.js";

/** Default export so `require('@distube/youtubei')` returns the plugin. */
import { YouTubePlugin } from "./YouTubePlugin.js";
export default YouTubePlugin;
