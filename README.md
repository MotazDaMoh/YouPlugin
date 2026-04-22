# @distube/youtubei

A high-performance, production-ready **DisTube ExtractorPlugin** powered by
[`youtubei.js`](https://github.com/LuanRT/YouTube.js) (InnerTube), built from
the ground up with a **strict Hybrid Client Strategy** to stay below YouTube's
bot-detection radar in high-traffic music bots.

- Zero `ytdl-core`. 100% InnerTube via `youtubei.js`.
- Strict TypeScript — no `any`, exhaustive error handling.
- Native `fetch` (Node.js 20+/24+).
- Full DisTube v5 support: Videos, **Playlists**, **Live Streams**, related songs, search.
- Automatic client fallback on `403` / "Sign-in required" / PoToken challenges.
- Proxy & cookie support for production deployments.

---

## The Hybrid Client Strategy

> The core design principle: **the session is flexible, the client is chosen per
> method call.**

Most YouTube libraries pin a single `client_type` globally when creating the
`Innertube` session. That's the fastest way to get "Client Mismatch" or
"Session Locked" errors when you try to switch between searching (where
**WEB** is by far the most accurate) and streaming (where **WEB** frequently
demands a PoToken and throws `Sign-in required`).

`@distube/youtubei` takes a different approach:

| Call type                     | InnerTube client used | Why |
|-------------------------------|-----------------------|-----|
| `search()` / metadata         | **WEB** (session default) | Richest filters, highest accuracy, fullest metadata. |
| `getInfo()` / stream URL      | **TV_EMBEDDED** *(primary)* | Historically does **not** require PoToken. Lowest bot-flagging rate. |
| Fallback if primary fails     | **ANDROID** *(secondary)* | Different client → different bot-detection signal. Rarely blocked when TV_EMBEDDED is. |

```ts
// Session is created generic — no global client_type pin.
const yt = await Innertube.create({ cache: new UniversalCache(true) });

// Search runs on WEB (session default, rich filters).
const results = await yt.search(query, { type: "video" });

// Streaming overrides the client at the METHOD level.
const info = await yt.getInfo(videoId, "TV_EMBEDDED");
//                                     ^^^^^^^^^^^^^
//   Client override lives on the call, not the session.
```

On any `403` / "Sign-in required" / PoToken-looking error the plugin
**automatically retries on `ANDROID`** before bubbling the error up as a
typed `BotDetectionError`.

---

## Install

```bash
npm install @distube/youtubei youtubei.js distube discord.js
```

Peer dependencies: `distube@^5.0.0`.

---

## Quick start (TypeScript)

```ts
import { Client, GatewayIntentBits } from "discord.js";
import { DisTube } from "distube";
import { YouTubePlugin } from "@distube/youtubei";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

const distube = new DisTube(client, {
  plugins: [
    new YouTubePlugin({
      cookie: process.env.YT_COOKIE,          // optional, strongly recommended
      proxy: process.env.HTTP_PROXY,          // optional
      clients: {                              // defaults shown
        search: "WEB",
        stream: "TV_EMBEDDED",
        streamFallback: "ANDROID",
      },
      searchLimit: 5,
      relatedLimit: 10,
    }),
  ],
});

await client.login(process.env.DISCORD_TOKEN);
```

---

## Configuration reference

```ts
interface YouTubePluginOptions {
  cookie?: string;                    // Raw Cookie header to attach to every InnerTube request
  proxy?: string | Dispatcher;        // undici ProxyAgent URL or prebuilt Dispatcher
  clients?: {                         // Override the Hybrid Client Strategy
    search?: "WEB" | "MWEB";
    stream?: "TV_EMBEDDED" | "ANDROID" | "IOS" | "WEB" | "MWEB";
    streamFallback?: "TV_EMBEDDED" | "ANDROID" | "IOS" | "WEB" | "MWEB";
  };
  cache?: boolean;                    // UniversalCache on/off (default: on)
  searchLimit?: number;               // searchSong() and engine.search() cap  (default: 1)
  relatedLimit?: number;              // getRelatedSongs() cap                  (default: 10)
  quality?: "best" | "bestefficiency" | "best_audio" | "best_video"; // (default: "best")
  language?: string;                  // Accept-Language / hl (default: "en")
  location?: string;                  // gl parameter         (default: "US")
  poToken?: string;                   // Rarely needed — TV_EMBEDDED / ANDROID typically don't require one
  visitorData?: string;               // Pair with poToken when you have one
}
```

### Cookies

Cookies unlock age-restricted / members-only content and massively reduce
rate-limit / bot-challenge errors in production. Copy the full `Cookie:`
header from a logged-in browser session and pass it via the `cookie` option.

### Proxy

Accepts either a URL string (`http://user:pass@host:3128`) or any `undici`
`Dispatcher` (e.g. a pool of rotating proxies). The plugin calls
`setGlobalDispatcher(...)`, so every `fetch` made by `youtubei.js` routes
through it automatically.

---

## Supported URL shapes

The built-in URL parser handles every common YouTube URL:

- `https://www.youtube.com/watch?v=<videoId>`
- `https://www.youtube.com/watch?v=<videoId>&list=<playlistId>`
- `https://youtu.be/<videoId>`
- `https://www.youtube.com/shorts/<videoId>`
- `https://www.youtube.com/live/<videoId>` *(live streams)*
- `https://www.youtube.com/embed/<videoId>`
- `https://www.youtube.com/playlist?list=<playlistId>`
- `https://music.youtube.com/watch?v=<videoId>`

`validate()` is synchronous and allocation-light so it can run on every
`distube.play()` call without measurable overhead.

---

## Examples

Three fully functional setups live under [`examples/`](./examples):

| Folder              | Module system | Entry file     |
|---------------------|---------------|----------------|
| [`examples/ts`](./examples/ts)   | TypeScript    | `index.ts`     |
| [`examples/esm`](./examples/esm) | ESM (`.mjs`)  | `index.mjs`    |
| [`examples/cjs`](./examples/cjs) | CommonJS      | `index.cjs`    |

Each example:

1. Instantiates a Discord.js v14 client with the required intents.
2. Creates a `DisTube` instance with `YouTubePlugin` attached.
3. Wires up `!play <query-or-url>` as the demo command.
4. Falls back to a dry-run `searchSong()` when `DISCORD_TOKEN` is not set,
   so you can smoke-test the plugin without a real bot.

Run any example:

```bash
cd examples/<ts|esm|cjs>
npm install
DISCORD_TOKEN=... npm start
```

---

## Error handling

All errors thrown by the plugin extend `YouTubePluginError`:

```ts
import {
  YouTubePlugin,
  BotDetectionError,
  StreamUnavailableError,
  InvalidYouTubeUrlError,
  isBotDetectionError,
} from "@distube/youtubei";

try {
  const url = await youtube.engine.getStreamUrl(videoId);
} catch (err) {
  if (err instanceof BotDetectionError) {
    // Both primary AND fallback clients were challenged — rotate proxy / cookies.
  } else if (err instanceof StreamUnavailableError) {
    // Video exists but has no playable format (DRM, region-locked…).
  } else if (err instanceof InvalidYouTubeUrlError) {
    // Never reached if you call validate() first, but safe-guarded anyway.
  }
}
```

`isBotDetectionError(err)` is also exported as a free function for use
outside of the class hierarchy.

---

## Plugin architecture

```
src/
├── index.ts              # public entry — re-exports
├── YouTubePlugin.ts      # DisTube ExtractorPlugin wrapper
├── InnertubeEngine.ts    # Hybrid Client engine (session + method-level client overrides)
├── parsers.ts            # pure URL/ID parsers (no I/O — safe for validate())
└── errors.ts             # typed error hierarchy + isBotDetectionError()
types/
└── index.ts              # every exported type
examples/
├── ts/                   # TypeScript example
├── esm/                  # ESM (.mjs) example
└── cjs/                  # CommonJS (.cjs) example
```

---

## FAQ

**Q: Why not pin `client_type` globally in `Innertube.create()`?**
A: Because `search()` is most accurate on WEB, and streams are most reliable
on TV_EMBEDDED / ANDROID. Pinning one client forces you to either accept
bad search results or constant PoToken challenges. The hybrid pattern lets
you have both.

**Q: Do I need a PoToken?**
A: Almost never with TV_EMBEDDED or ANDROID. If you insist on the WEB
client for streaming (not recommended), pass `poToken` + `visitorData`.

**Q: How is this different from `@distube/youtube`?**
A: `@distube/youtube` uses `ytdl-core`. This plugin uses `youtubei.js`
(InnerTube) exclusively — no scraped HTML, no deprecated mobile-web
parsers, no ytdl-core dependency chain.

---

## License

MIT — see [LICENSE](./LICENSE).
