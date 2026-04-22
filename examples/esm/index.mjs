/**
 * Pure ESM example — no TypeScript, no build step.
 *
 * Run:
 *   DISCORD_TOKEN=... node index.mjs
 *
 * The plugin works identically in ESM, CJS and TypeScript — only the
 * import syntax differs.
 */

import { Client, GatewayIntentBits, Events } from "discord.js";
import { DisTube, Events as DisTubeEvents } from "distube";
import { YouTubePlugin } from "@distube/youtubei";

const TOKEN = process.env.DISCORD_TOKEN;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

const youtube = new YouTubePlugin({
  cookie: process.env.YT_COOKIE,
  proxy: process.env.HTTP_PROXY,
  clients: {
    search: "WEB",
    stream: "TV_EMBEDDED",
    streamFallback: "ANDROID",
  },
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
  .on(DisTubeEvents.ERROR, (error) => {
    console.error("[DisTube error]", error);
  });

client.once(Events.ClientReady, (ready) => {
  console.log(`[example-esm] Logged in as ${ready.user.tag}`);
});

client.on(Events.MessageCreate, async (message) => {
  if (!message.guild || message.author.bot) return;
  if (!message.content.startsWith("!play ")) return;
  const query = message.content.slice("!play ".length).trim();
  const voice = message.member?.voice.channel;
  if (!voice) {
    await message.reply("Join a voice channel first.");
    return;
  }
  try {
    await distube.play(voice, query, {
      textChannel: message.channel,
      member: message.member,
    });
  } catch (err) {
    console.error("[example-esm] play failed", err);
    await message.reply(`Failed to play: ${err.message}`);
  }
});

if (TOKEN) {
  await client.login(TOKEN);
} else {
  const song = await youtube.searchSong("Daft Punk - Get Lucky", {});
  console.log("[example-esm] searchSong result:", song?.toString());
}
