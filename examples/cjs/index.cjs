/**
 * CommonJS example — uses `require()` end-to-end.
 *
 * Run:
 *   DISCORD_TOKEN=... node index.cjs
 */

const { Client, GatewayIntentBits, Events } = require("discord.js");
const { DisTube, Events: DisTubeEvents } = require("distube");
const { YouTubePlugin } = require("@distube/youtubei");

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
    if (queue.textChannel) {
      queue.textChannel.send(
        `Now playing: **${song.name}** — ${song.formattedDuration}`,
      );
    }
  })
  .on(DisTubeEvents.ERROR, (error) => {
    console.error("[DisTube error]", error);
  });

client.once(Events.ClientReady, (ready) => {
  console.log(`[example-cjs] Logged in as ${ready.user.tag}`);
});

client.on(Events.MessageCreate, async (message) => {
  if (!message.guild || message.author.bot) return;
  if (!message.content.startsWith("!play ")) return;
  const query = message.content.slice("!play ".length).trim();
  const voice = message.member && message.member.voice && message.member.voice.channel;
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
    console.error("[example-cjs] play failed", err);
    await message.reply(`Failed to play: ${err.message}`);
  }
});

(async () => {
  if (TOKEN) {
    await client.login(TOKEN);
  } else {
    const song = await youtube.searchSong("Daft Punk - Get Lucky", {});
    console.log(
      "[example-cjs] searchSong result:",
      song ? song.toString() : null,
    );
  }
})();
