/**
 * Typed error hierarchy for the plugin. Callers can do precise
 * `instanceof` checks (e.g. `BotDetectionError`) to drive retry logic.
 */

export class YouTubePluginError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "YouTubePluginError";
    this.code = code;
  }
}

/**
 * Thrown when YouTube returns a 403 / "Sign-in required" / PoToken
 * challenge on the primary streaming client. Triggers automatic
 * fallback in {@link InnertubeEngine.getStreamUrl}.
 */
export class BotDetectionError extends YouTubePluginError {
  public readonly client: string;
  constructor(client: string, message: string) {
    super("BOT_DETECTION", `[${client}] ${message}`);
    this.name = "BotDetectionError";
    this.client = client;
  }
}

/**
 * Thrown when neither primary nor fallback client can produce a
 * playable stream URL.
 */
export class StreamUnavailableError extends YouTubePluginError {
  constructor(videoId: string, reason: string) {
    super("STREAM_UNAVAILABLE", `No playable stream for ${videoId}: ${reason}`);
    this.name = "StreamUnavailableError";
  }
}

export class InvalidYouTubeUrlError extends YouTubePluginError {
  constructor(url: string) {
    super("INVALID_URL", `Not a supported YouTube URL: ${url}`);
    this.name = "InvalidYouTubeUrlError";
  }
}

/**
 * Recognises the common bot-detection / sign-in-required error
 * fingerprints that can come back from InnerTube regardless of client.
 */
export function isBotDetectionError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes("403") ||
    msg.includes("sign in") ||
    msg.includes("sign-in") ||
    msg.includes("login_required") ||
    msg.includes("login required") ||
    msg.includes("bot") ||
    msg.includes("potoken") ||
    msg.includes("po_token") ||
    msg.includes("age") && msg.includes("restrict") ||
    msg.includes("confirm you're not a bot")
  );
}
