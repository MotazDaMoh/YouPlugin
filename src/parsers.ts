/**
 * URL / ID parsers for YouTube. No network I/O — keep this pure so it
 * can be used from `validate()` which is called synchronously.
 */

import type { ParsedYouTubeUrl } from "../types/index.js";

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{13,42}$/;

/**
 * Parses any YouTube / YouTube Music / youtu.be URL and returns a
 * discriminated union describing what it references.
 *
 * Returns `null` when the URL is syntactically valid but does not point
 * to a YouTube resource this plugin can play.
 */
export function parseYouTubeUrl(raw: string): ParsedYouTubeUrl | null {
  if (typeof raw !== "string" || raw.length === 0) return null;

  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const isYouTubeHost =
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com" ||
    host === "youtu.be" ||
    host.endsWith(".youtube.com");

  if (!isYouTubeHost) return null;

  // youtu.be/<videoId>
  if (host === "youtu.be") {
    const id = url.pathname.slice(1).split("/")[0] ?? "";
    if (VIDEO_ID_RE.test(id)) {
      const listId = url.searchParams.get("list") ?? undefined;
      return { kind: "video", id, ...(listId ? { playlistId: listId } : {}) };
    }
    return null;
  }

  // /shorts/<videoId>
  const shortsMatch = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{11})/);
  if (shortsMatch && shortsMatch[1]) {
    return { kind: "video", id: shortsMatch[1] };
  }

  // /live/<videoId>
  const liveMatch = url.pathname.match(/^\/live\/([a-zA-Z0-9_-]{11})/);
  if (liveMatch && liveMatch[1]) {
    return { kind: "video", id: liveMatch[1] };
  }

  // /embed/<videoId>
  const embedMatch = url.pathname.match(/^\/embed\/([a-zA-Z0-9_-]{11})/);
  if (embedMatch && embedMatch[1]) {
    return { kind: "video", id: embedMatch[1] };
  }

  // /watch?v=<id>&list=<playlistId>
  if (url.pathname === "/watch") {
    const v = url.searchParams.get("v");
    if (v && VIDEO_ID_RE.test(v)) {
      const listId = url.searchParams.get("list") ?? undefined;
      return { kind: "video", id: v, ...(listId ? { playlistId: listId } : {}) };
    }
    // /watch?list=<playlistId>  (rare but valid)
    const list = url.searchParams.get("list");
    if (list && PLAYLIST_ID_RE.test(list)) {
      return { kind: "playlist", id: list };
    }
    return null;
  }

  // /playlist?list=<id>
  if (url.pathname === "/playlist") {
    const list = url.searchParams.get("list");
    if (list && PLAYLIST_ID_RE.test(list)) {
      return { kind: "playlist", id: list };
    }
    return null;
  }

  return null;
}

/**
 * Coarse validator used by `ExtractorPlugin.validate`. Synchronous and
 * allocation-light because it runs for every `play()` call.
 */
export function isSupportedYouTubeUrl(raw: string): boolean {
  return parseYouTubeUrl(raw) !== null;
}

/** Canonical `https://www.youtube.com/watch?v=<id>` form. */
export function canonicalVideoUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

/** Canonical `https://www.youtube.com/playlist?list=<id>` form. */
export function canonicalPlaylistUrl(id: string): string {
  return `https://www.youtube.com/playlist?list=${id}`;
}
