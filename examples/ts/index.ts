/**
 * Strict TypeScript example — Discord.js v14 + DisTube v5 + @distube/youtubei.
 *
 * Run with `DISCORD_TOKEN=... npm start`. The plugin's Hybrid Client
 * Strategy keeps search on WEB and streams on TV_EMBEDDED (with an
 * ANDROID fallback) so production bots stay below YouTube's bot-
 * detection radar.
 */

import { Client, GatewayIntentBits, Events, type Message } from "discord.js";
import { DisTube, Events as DisTubeEvents } from "distube";
import { YouTubePlugin } from "@distube/youtubei";

const TOKEN = process.env["DISCORD_TOKEN"];
if (!TOKEN) {
  console.error(
    "[example-ts] Set DISCORD_TOKEN to run this example end-to-end; falling back to dry-run.",
  );
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

// Construct the plugin. Cookies and a proxy are optional; both
// dramatically improve reliability on production bots.
const youtube = new YouTubePlugin({
  cookie: process.env["YT_COOKIE"] ?? undefined,
  proxy: process.env["HTTP_PROXY"] ?? undefined,
  // Full hybrid override (these are also the built-in defaults):
  clients: {
    search: "WEB",
    stream: "TV_EMBEDDED",
    streamFallback: "ANDROID",
  },
  searchLimit: 5,
  relatedLimit: 10,
});

const distube = new DisTube(client, {
  plugins: [youtube],
  emitNewSongOnly: true,
  savePreviousSongs: true,
});

distube
  .on(DisTubeEvents.PLAY_SONG, (queue, song) => {
    queue.textChannel?.send(`Now playing: **${song.name}** — ${song.formattedDuration}`);
  })
  .on(DisTubeEvents.ADD_SONG, (queue, song) => {
    queue.textChannel?.send(`Queued **${song.name}** (${song.formattedDuration})`);
  })
  .on(DisTubeEvents.ERROR, (error) => {
    console.error("[DisTube error]", error);
  });

client.once(Events.ClientReady, (ready) => {
  console.log(`[example-ts] Logged in as ${ready.user.tag}`);
});

client.on(Events.MessageCreate, async (message: Message) => {
  if (!message.guild || message.author.bot) return;
  if (!message.content.startsWith("!play ")) return;
  const query = message.content.slice("!play ".length).trim();
  if (!query) return;
  const voice = message.member?.voice.channel;
  if (!voice) {
    await message.reply("Join a voice channel first.");
    return;
  }
  try {
    await distube.play(voice, query, {
      textChannel: message.channel.isTextBased() ? (message.channel as Message["channel"]) : undefined,
      member: message.member ?? undefined,
    });
  } catch (err) {
    console.error("[example-ts] play failed", err);
    await message.reply(`Failed to play: ${(err as Error).message}`);
  }
});

if (TOKEN) {
  void client.login(TOKEN);
} else {
  // Dry-run: still exercise the extractor so users can verify the
  // plugin works without a Discord token.
  void (async () => {
    const song = await youtube.searchSong("Daft Punk - Get Lucky", {});
    console.log("[example-ts] searchSong result:", song?.toString());
  })();
}
