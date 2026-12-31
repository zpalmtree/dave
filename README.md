# Dave

Dave is a chat bot. It runs on Discord and Uproar (uproar.chat) at the same time; the Uproar side is optional and stays off until you configure it (see [Uproar](#uproar-uproarchat) below).

https://github.com/user-attachments/assets/80d7947d-5c55-492e-8d2b-d8d7986ead96

The operator-hosted Discord bots' data practices and privacy contact are described
in the [Dave and Sluglicious privacy policy](PRIVACY.md).

Use `$privacy` to open buttons for the policy, status, opt-out/opt-in and deletion
requests. `$privacy optout` stops processing your messages; `$privacy optin` resumes (substitute the bot's
configured prefix). You can also mention the bot followed by `privacy optout`
or `privacy optin`. No holder role is required. The preference persists for that
bot across restarts; set it separately on each bot. `$privacy delete` opens a
confirmation to request deletion and opt out. `$privacy status` shows the saved
request reference and status. Submitting a request is not immediate erasure.

The configured operator (`config.god`) sees a **Review deletion requests** button
in their privacy panel. The queue and review responses are ephemeral and
operator-only. Review applicable bot records, saved features, worker/media files,
logs, backups and provider-side records before marking a request completed; the
completion button records the outcome and does not delete data itself.

Routine usage logs no longer save command arguments. Startup removes existing
argument values from the active bot database while preserving command counts
and metadata. Saved quotes, reminders and other intentional feature data retain
their existing behavior; this is not a universal 30-day retention policy.

If Discord rejects Message Content access at login, the bot reconnects without
that intent so mention-based privacy controls remain available. Ordinary prefix
commands and automatic features are limited until access is restored. Restart
the bot after restoring the intent to enable full functionality again.

## Operator subscription routing

The Discord owner (`config.god`) can run personal OpenAI chat, image generation,
image edits and transcript cleanup through Codex with ChatGPT. Personal Claude
chat runs through Claude Code. The broker uses the same routing for OpenAI and
Anthropic planning, review, keyframes and still edits. Each CLI must be signed in
on the operator's computer. When a plan reaches its usage limit, the request runs
on that provider's paid API instead. The bot skips the plan for five minutes and
then checks it again, so calls return to the plan after it resets. A missing login,
a failed request or a dropped connection stops the selected request without a paid
retry. The spend ledger
records these calls as `codex/…` or `claude-code/…` with zero API cost. They
consume plan usage and are subject to each provider's limits and billing settings.

Other users and Uproar continue to use the bot's existing providers. Speech
recognition (including timed lyrics), custom fine-tunes, Google, xAI, Meta
and other independent services can still incur API costs. Keep the bot's
API configuration for those features. Never upload a CLI login to the server.

1. In the workstation checkout, build with `yarn build`. Check that
   `codex login status` uses ChatGPT and choose a personal Claude profile.
   Run `CLAUDE_CONFIG_DIR="$HOME/.claude-profiles/personal" node scripts/plan-worker.mjs --check openai anthropic`.
2. Review `scripts/systemd/dave-plan.service` for your checkout, CLI paths,
   resource slice and Claude profile. The SSH alias defaults to `dave` and can
   be set with `DAVE_PLAN_SSH_HOST`. Install the unit in `~/.config/systemd/user/`,
   run `systemctl --user daemon-reload` and `systemctl --user enable --now dave-plan.service`.
   This forwards a private Unix socket through SSH. No public listener is needed.
3. On the server, verify `test -S ~/.config/dave-plan/worker.sock`. In that
   private folder, create `providers.json` containing `["openai","anthropic"]`
   or just the selected provider. Restart both bots and the broker after
   draining active jobs. The setting is read once at startup.

Use `systemctl --user status dave-plan.service` on the workstation to check
the link. Restart that unit after updating the workstation code. Stopping the
unit keeps the server's plan selection in force. To always use API billing, remove the corresponding provider (or the file for both), drain
active jobs, and restart the bots and broker.

## Using multiple reference images

Attach the images to your command, reply to an illustrated message, or do both.
The bots number uploads on your command first and continue with the images
on the direct reply. Built-in character portraits have a separate slot.
For example, attach a logo, a phone screenshot and a sign in that order.

```text
$oalgo Show the logo from image 1 on the phone screen from image 2. Cut to the sign in image 3.
$gimage Put the logo from image 1 above the sign from image 3.
$claude Compare the lettering in images 1 and 3.
```

All [video commands](VIDEO_GENERATION.md#discord-commands), including the fast
versions, take up to three PNG, JPEG or still WebP uploads of up to 20 MiB each.
`$grokimage`, `$qwenimage` and `$qwenedit` also take up to three references.
`$cimage`, `$gimage`, `$caption` and `$removebg` use the references together
in one output. ChatGPT, Claude, Grok and Gemini can compare multiple images.
The individual providers' request and file limits still apply.

## Tweet previews

Share an X or Twitter post or article link in an ordinary Discord message.
The bot fetches up to four distinct posts via FxTwitter. Discord previews
start without reactions. The sender can add ❌ to the bot's message within
one minute to remove it. Uproar keeps its legacy embeds and reaction.

The bot checks the language of the linked post, each displayed quote and any
immediate parent separately. It sends non-English public captions to Gemini
and displays the English translation in place of the original. Timeline cards label each
translated caption with its source language, such as “Translated from French”.
Captions over 4,000 characters skip translation. Temporary Gemini errors are
retried twice, the last time on Flash-Lite. If a translation is still unavailable,
the timeline card keeps that author's original text alongside the media and any
successful translations. Community Notes stay in the language supplied by
FxTwitter. The local link preview skips translation.

### X previews in Discord

Both bots render X cards in Discord channels where they can attach files.
The repost count includes quote posts. On timeline cards, posts under 24
hours old show their age when the image was generated (for
example, `12h`). Older posts show the date in New York time.
The bot [fits the author name](http://localhost:4199/?set=text#author-name)
using the width of the lettering, emoji, badge, handle and date. When the
line gets crowded, the handle moves below the name. A standalone text post
then shows the time, views and actions below the text. Replies, quotes and
media keep the date with the handle. Very wide names can use two lines.

A linked reply includes its immediate parent when available. The bot never walks
the rest of the thread. When media appears in a separate gallery, the parent,
gallery and reply [share one Discord frame](http://localhost:4199/?set=text#reply-photos).
Published Community Notes appear under the relevant post when supplied by FxTwitter.

For a quote within a quote, the bot can show a third author with up to two
lines and one thumbnail. Adjacent authors must differ, and only one post
in the chain can have media. Replies, reposts, Community Notes and sensitive
or unavailable quotes stop the preview early. An article, poll or link card
cannot be the third post. When the first two posts qualify, the bot uses
the supplied quote or looks up the middle post once. It never follows a
fourth post. These checks use the information available through FxTwitter.

The original message keeps its X link. With Manage Messages permission, the bot
asks Discord to hide the original embed as soon as it starts the lookup. If
delivery fails, it asks Discord to restore any embed it hid. The bot leaves
previously suppressed embeds alone.

Image cards follow X's timeline, measured from about 250 public posts in December 2026:

- One photo keeps its shape, up to 510 of X's pixels tall, aligned with the text.
  In a quote it fills the width. Portraits there are centered and cropped to 3:4.
- Quoted text stops after X's five lines. The cut is measured at X's own type
  size, so both show the same words even though the card's lettering is larger.
  A quoted reply names the account it answers and gets four lines.
- When both posts have photos, the quoted one becomes a square beside its text.
- A linked [long post](http://localhost:4199/?set=text#long-post) appears in full,
  as on X's post page. The card's lettering shrinks before any words are cut. That
  leaves room for about 3,000 characters of English, or
  [1,400 with two photos and a quoted photo](http://localhost:4199/?set=text#long-photos).
  A longer one
  [fills the card](http://localhost:4199/?set=text#show-more) before “Show more”.
  A long post above a reply stops where X's timeline does, after 280 weighted
  characters. A quoted one gets the same five lines as any quote.
- A [link card](http://localhost:4199/?set=text#link-card) appears only when the
  post has no photos or quote, and never inside a quote.
- [Polls](http://localhost:4199/?set=text#poll) and Community Notes are drawn on the card.
- Mentions that X hides at the start of a reply are left out.

Some differences are deliberate. The lettering is larger than X's so it stays
readable on a phone. Three or more photos appear together where X scrolls them
sideways. Videos keep Discord's player with selectable text. Square company avatars
and affiliate badges are missing because FxTwitter doesn't supply them.

Very long cards show up to 42 wrapped lines, then cut the text to fill the card.
Above a video player the excerpt is shorter: 14 lines for a single post, or 12
shared across authors. Use the X link in the original message to read the rest.

Discord fits an image into a preview about 350 pixels high. For a tall card the
bot tries several widths and keeps the one with the
[largest lettering](http://localhost:4199/?set=photos#two-sentences), then
rechecks the author line.

When the text would still be too small, each author gets selectable Discord text
under their X byline, followed by their original photos. Both posts
share one Discord frame. A thin divider labeled “Quoted post” separates
the two authors, with both avatars aligned on the left. These previews
omit the engagement row and share Discord's text budget between authors.
Reply threads keep their image captions and sensitive photos retain spoiler controls.

When a separate gallery would crop a pair of photos into squares, the bot
fits both photos into one expandable JPEG at their original proportions.
This works for the linked post, its quote and the parent of a reply. Image
commands still see both originals in order. Two square photos keep their
individual controls. Spoilers, mixed media and pairs that cannot be combined
stay in Discord's regular gallery.

For a quote with 5 to 20 photos, the bot combines the album into one
expandable JPEG below the selectable caption, even when the linked post
has a video. The image preserves each photo's proportions and reading
order, with up to 4,096 pixels on the longer edge for zooming. Image
commands still use the originals. If a download fails, the renderer is
busy or the album exceeds the attachment budget, Discord shows the
originals in its regular gallery. Reply threads, spoilers and mixed-media
albums keep their usual layouts. Old private gallery buttons still work.

Links to other sites stay clickable below the image or under their author's
selectable text. For a post with a [YouTube video](http://localhost:4199/?set=text#youtube),
the bot looks up the title and still on YouTube and draws them in a card like X's.
If the lookup fails, the link still appears. Long lists of links are cut to five.

When one author shares an external link and the other shares photos, the
link stays clickable. Image replies use the actual photos.

An X Article with a photo cover appears under its author's introduction,
inside the quote when quoted. The card frames the cover with an X Article
badge, the headline and up to three lines of preview text. If the card
would make the post text too small or the cover can't be downloaded, the
bot keeps the same order with selectable text around the original image.
Image replies still use the original cover. See the
[article examples](http://localhost:4199/?set=photos#article).

For native galleries, Dave sends small original photos and MP4s with the
bylines so Discord can display them without first fetching them from X.
Up to four files share a 900 ms download deadline and an 8 MiB budget
including the bylines. Slow or oversized files keep their original URLs.
Spoilers and looping GIFs stay on their existing delivery paths.

Compact posts, photo-only posts and quotes normally appear as one expandable
image. Photo grids preserve each image's proportions, including pairs of screenshots.
Very wide pairs stack within the same image. Inline albums of five or more photos
use multiple rows in reading order. The renderer fits up to 20 photos across
the linked post and quote. Larger sets, failed downloads and sets whose
original image keys won't fit in the filename use native galleries of up to
ten items each in the same message.

Above selectable text, the bot draws the avatar, name, handle, timestamp
and any translation label directly on a 1,024-pixel-wide canvas. The extra
pixels keep the lettering sharp on high-density displays. At a message
width of 600 pixels the avatar is about 28 pixels across.

For a standalone video, the title, caption and Community Note appear as native
Discord text above the player. The text wraps to the available width and follows
the reader's font settings. Paragraphs use compact spacing, and arrow or bullet
lists use Discord bullets. Very long captions show an excerpt. A video without
text goes directly below the header.

When a post or its quote has a video, both captions use selectable Discord
text, including when the other post has a photo album. Each author's media
appears below their caption. Both posts share one frame with aligned avatars
and a “Quoted post” divider, even for a self-quote.
If a batch reaches Discord's ten-file limit, the bot can combine the
quoted caption and the two-line excerpt in one image.
Reply threads keep their connected captions with a small video icon
beside the author who supplied the clip. Full image captions inside the
player frame use a 1,024-pixel canvas. Captions with photos keep their higher
resolution for zooming. A divider separates independent X links in the same message.
Videos, GIFs and spoilers keep Discord's controls. The bot omits media
descriptions on these Discord cards to avoid the mobile ALT overlay.
If a photo cannot load or the post is too tall, the bot can use native galleries.

For the renderer, install Liberation Sans, DejaVu Sans, Noto Color Emoji, IPAGothic and
WenQuanYi Zen Hei (Debian package `fonts-wqy-zenhei`) for the bot user before
starting the process. Add the Noto Sans fonts and Noto Serif Tibetan from the Debian
package `fonts-noto-core` too. Without them, [decorative symbols](http://localhost:4199/?set=text#author-symbols)
and scripts such as Thai and Hindi appear as empty boxes in names. The renderer
reads `/usr/share/fonts` and `~/.fonts` when it starts. Run `yarn build && node scripts/tweet-image-preview/serve.mjs`
to [preview replies and nested quotes](http://localhost:4199/?set=text#depth),
[check photo quotes](http://localhost:4199/?set=photos),
[check photo galleries](http://localhost:4199/?set=galleries),
[check video and photo quotes](http://localhost:4199/?set=media#video-album) or
[compare video layouts](http://localhost:4199/?set=players). The combined MP4
example uses local FFmpeg and the sample clip in `artifacts/tweet-options/flower.mp4`.

### Fallback previews

When Discord attachments are unavailable or a card cannot render, the bot
can use native embeds or message components. These show the quote under the
original caption and omit engagement counts and dates. Articles include a
title, excerpt and cover when available. The bot reuses translated captions.
If no card can be built, the regular FxTwitter preview remains available.

Run `yarn build && node scripts/serve-tweet-translation-showcase.mjs` to
[preview fallback messages](http://localhost:4197/) or [view a quoted photo with an avatar](http://localhost:4197/avatars).

## Prerequisites

* yarn
* node

## Setup

* Go [here](https://discordapp.com/developers/applications/me#top) to make a bot.
* Give your bot a name, and then click `Create Application`.
* Scroll down to `Create a Bot User` and click that.
* Note down the `Client ID` for later.
* Now you can get your bot token by clicking `click to reveal` in the bot user section.
* Copy the file `src/Config.ts.example` to `src/Config.ts` (`cp src/Config.ts.example src/Config.ts`)
* Enter your token in `Config.ts`.
* **Don't reveal this token to anyone!**
* Next you need to get the Channel ID you want the bot to run in.
* In Discord, follow these steps-

   1. Click on `User Settings`(small gear icon to right of name in the bottom left)

   2. Click on `Appearance`

   3. Enable `Developer Mode`.

* Edit this link, replacing the string of numbers after `client_id=` with the Client ID you noted down earlier.
`https://discord.com/oauth2/authorize?client_id=446154284514541579&scope=bot&permissions=268437568`
* Open said link and choose the server you wish to add the bot to. You must have `Manage Server` permissions.

## Configuration

Copy `lib/Config.ts.example` to `lib/Config.ts` and fill in the relevant fields.

You can disable functions in `lib/CommandDefinitions.ts` if you can't be bothered to get the API keys and don't want errors.

* Cat API: https://thecatapi.com/signup
* Exchange rates: https://docs.openexchangerates.org/docs/authentication
* Youtube API: https://developers.google.com/youtube/v3/docs
* Weather API: https://openweathermap.org/price

## Personal stream alerts

Dave mentions only the bot operator (`config.god`) when a watched channel goes
live. Place the following settings in `~/.config/dave-stream-watch.json` or use
`STREAM_WATCH_CONFIG_FILE` to select another file. Replace the example IDs with
the bot user ID and a server text channel ID. Restart the bot after changes.
Only the selected bot runs the watcher. Removing the file disables it on restart.

```json
{
  "botUserId": "100000000000000001",
  "channelId": "100000000000000002",
  "targets": [
    { "twitch": "Jerma985" },
    { "twitch": "JermasLavaLamp" },
    { "twitch": "xQc", "kick": "xqc" }
  ]
}
```

Every minute Dave checks public Twitch status via IVR and any paired Kick
channels via Kick's channel endpoint. Provider caching or outages can delay
alerts. These requests send only public channel names. Simulcasts share one
ping and include links to the feeds live at detection. Starts less than five
minutes apart for the same target count as one session. Failed sends retry
while live. The adjacent `.state.json` stores the activation time and up to
100 recent broadcast identifiers, channel names and start times. Keep it across
restarts. First activation silently records streams already in progress.

Run `yarn build && node scripts/serve-stream-watch-showcase.mjs` for the
[fixture preview](http://localhost:8769/). It never posts to Discord.

## Codex reset alerts

The optional watcher uses direct account polling as its only source. The desktop
monitor checks the signed-in Codex account every 60 seconds and forwards confirmed
usage resets and banked credit increases to the bot. Alerts ping the `@codex` role
(`1560349689025532064`) and link to the Codex usage page. All other mentions are
disabled. There are no public tracker requests or scheduled-reset announcements.

Create `~/.config/dave-codex-resets.json` (or set `CODEX_RESET_WATCH_CONFIG_FILE`):

```json
{
  "botUserId": "446154284514541579",
  "channelId": "746507379310461010"
}
```

Only the selected bot runs the watcher, preventing duplicate alerts across the two
deployment tracks. It needs View Channel, Send Messages, and Embed Links permissions.
The `@codex` role must be mentionable, or the bot must have Mention Everyone permission.
Restart the bots after configuring it. No API key is required.

The adjacent `.state.json` file stores seen events and a persistent delivery queue.
Keep it across restarts. The first valid observation feed silently baselines history;
later polls catch observations missed during bot downtime and retry failed deliveries.
Missing configuration disables the watcher; invalid state fails closed. Use a new
config/state path when changing the destination. Upgrading automatically discards
queued public tracker alerts and correlation history while preserving account-event
deduplication and pending confirmed observations. Missing or invalid feeds are logged;
confirmed queued alerts still retry, but no new resets are inferred.

### Direct Codex account monitoring

`scripts/codex-usage-watch.mjs` reads the signed-in local CLI's
[`account/rateLimits/read`](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt)
once per invocation. It starts no model turns and never redeems reset credits.
Two samples at least 30 seconds apart must confirm either an early usage drop or an
increase in available reset credits. Usage must drop by at least five percentage
points to at most 5%, before its normal reset time. The confirmation may include
new usage as long as it stays below the pre-reset usage. A fresh window's reset
deadline may advance while it settles, but by no more than the elapsed time between
checks (rounded up to a whole second); backward or larger jumps are rejected.

Normal rollovers, account/plan/window changes, polling gaps over five minutes,
unknown credit inventories, and observed personal credit redemptions do not trigger
usage-reset alerts. Complete, unchanged credit IDs also allow detection on accounts
with banked credits. Alerts use concise titles: “Codex banked reset awarded” for
credit increases and “Codex usage reset” for usage drops, without descriptions or
footers. Both reflect the monitored account; grants are not verified globally. Very small
usage drops, resets while the desktop is offline, or resets without comparable
account data may be missed. The desktop monitor must be running to detect new resets.

The monitor keeps its baseline, pending confirmation, and seven days of observations
in `~/.local/state/dave-codex-usage.json` (mode 0600). It forwards only confirmed
observations over SSH to `dave:~/.config/dave-codex-resets.json.usage.json`, using an
atomic replacement. Credentials, account IDs, credit IDs, and usage percentages are
never forwarded. Delivery failures retry from saved observations on the next run.
The bot reads this feed every 60 seconds and deduplicates by observation ID. Separate
confirmed account events remain separate alerts, even when they occur close together.

On the signed-in WSL desktop, build the project, verify batch SSH access to `dave`,
then install the supplied user timer:

```sh
yarn build
mkdir -p ~/.config/systemd/user
cp scripts/systemd/dave-codex-usage.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now dave-codex-usage.timer
systemctl --user start dave-codex-usage.service
journalctl --user -u dave-codex-usage.service -n 10
```

The timer polls every 60 seconds; confirmation plus the bot's own polling normally
adds about one to three minutes from a detectable account change. It runs only while
the desktop's WSL user services are available. The supplied unit assumes this clone
is at `~/Code/js/dave` and Node is at `/usr/bin/node`. Override `CODEX_USAGE_CODEX`,
`CODEX_USAGE_STATE_FILE`, or `CODEX_USAGE_REMOTE` in a systemd drop-in if needed.
The receiver uses the default bot config path; custom bot config paths need a
matching receiver-path adjustment. Stop monitoring with
`systemctl --user disable --now dave-codex-usage.timer`. Preserve the local state
and bot state files across restarts to avoid losing baselines and deduplication.

## Uproar (uproar.chat)

Dave can run on Uproar alongside Discord. It stays Discord-only until you set both
`uproarBotId` and `uproarBotToken` in `lib/Config.ts`; leave them blank to disable it.

Dave connects to Uproar by **dialing out** over a WebSocket, the same way it connects to
Discord's gateway, so there is nothing to host: no public URL, webhook, or open port.

To wire it up:

* Create a bot on Uproar: either an **account-level agent** (Settings > Bots > *My Agents*),
  which you then admit into any server, or a **server-owned** bot (a server's
  Settings > Bots). The bot's **token is shown once**, at creation, inside the returned URL
  (`https://uproar.chat/api/bots/<id>/<token>`). Copy it immediately; it is stored hashed and
  never shown again. If you lose it, regenerate a new one.
* Add the bot to the server(s) and channel(s) you want it in. For an account-level agent,
  share its handle (`bot.xxxxxxxx`) and have a server admin admit it (Server Settings > Bots).
  Give the bot **View Channel** and **Send Messages** in those channels, plus **Attach Files**
  (for the image commands) and **Add Reactions** (for polls and paginated replies).
* Fill in the Uproar fields in `lib/Config.ts`:
  * `uproarBotId` — the bot's id (the `<id>` in the URL above)
  * `uproarBotToken` — the execute token (the `<token>` shown once)
  * `uproarBaseUrl` — defaults to `https://uproar.chat`; only change it if you self-host Uproar
* Build and start as usual (below). Commands work exactly as on Discord, with the same `prefix`.

## Installation

`yarn install`

## Compilation

`yarn build`

## Running

`yarn start`
