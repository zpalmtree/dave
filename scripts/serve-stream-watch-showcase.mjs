// Render the bot's actual serialized Discord output using synthetic provider data.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { MessagePayload, Options } from 'discord.js';
import { liveStreams, deliverStreams } from '../dist/StreamWatch.js';

const revision = createHash('sha256').update(readFileSync(new URL('../lib/StreamWatch.ts', import.meta.url))).digest('hex').slice(0, 12);
const user = '100000000000000001';
const targets = [{ twitch: 'Jerma985' }, { twitch: 'JermasLavaLamp' }, { twitch: 'xQc', kick: 'xqc' }];
const start = Date.parse('2026-12-10T02:00:00Z');
const fixture = (login, id, title, displayName) => ({ login, stream: {
    id, title, type: 'live', createdAt: new Date(start).toISOString(), game: { displayName },
} });
const twitch = [fixture('jerma985', '1', 'The late night variety show', 'Retro'),
    fixture('jermaslavalamp', '2', 'Fishing in Stranglethorn Vale', 'World of Warcraft'),
    fixture('xqc', '3', 'Chat picks the next game', 'Just Chatting')];
const kick = { slug: 'xqc', livestream: { id: 4, session_title: 'One more race', is_live: true,
    start_time: '2026-12-10 02:00:06', categories: [{ name: 'Trackmania' }] } };
const [main, alt, xqc, second] = await liveStreams(targets, async url => url.includes('kick.com') ? kick : twitch);
const fresh = () => ({ armedAt: start - 60_000, seen: [] });
async function run(feeds, state = fresh(), fail = false) {
    const sent = [], warnings = [];
    await deliverStreams(state, feeds, user, async message => {
        if (fail) throw Error('Discord unavailable');
        sent.push(MessagePayload.create({ client: { options: Options.createDefault() } }, message).resolveBody().body);
    }, async () => {}, warning => warnings.push(warning));
    return { sent, warnings };
}

const active = fresh();
const examples = [
    ['Main channel', (await run([main])).sent[0]],
    ['Second channel', (await run([alt])).sent[0]],
    ['Simulcast', (await run([xqc, second], active)).sent[0]],
    ['Kick only', (await run([second])).sent[0]],
    ['Twitch only', (await run([xqc])).sent[0]],
    ['Missing title and category', (await run([{ ...alt, title: '', game: '' }])).sent[0]],
];
const failure = await run([main], fresh(), true);
const quiet = [
    ['Disabled', 'Without a configuration file the watcher stays off.'],
    ['Checking', 'Dave waits for the stream services to respond.'],
    ['Offline', 'No watched channel is live.', await run([])],
    ['First check', 'The stream started before alerts were enabled.', await run([alt], { armedAt: start + 1, seen: [] })],
    ['Repeat check', 'Dave already announced this broadcast.', await run([xqc, second], active)],
    ['Failed delivery', failure.warnings[0], failure],
];
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const format = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
function render([name, body]) {
    const embed = body.embeds[0];
    const mention = body.allowed_mentions.users[0];
    const line = escape(body.content.replace(`<@${mention}>`, '@you')).replace('@you', '<b>@you</b>').replace(/\*\*(.+?)\*\*/, '<strong>$1</strong>');
    return `<article><h3>${name}</h3><div>${line}</div>
        <section style="border-color:#${embed.color.toString(16)}"><strong>${escape(embed.title)}</strong>
        <small>${escape(embed.footer.text)} · ${format.format(new Date(embed.timestamp))}</small></section>
        <nav>${body.components[0].components.map(b => `<a href="${escape(b.url)}" target="_blank" rel="noreferrer">${escape(b.label)} <span>↗</span></a>`).join('')}</nav></article>`;
}
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dave · Stream alerts</title><style>
*{box-sizing:border-box}body{margin:0;background:#15151b;color:#f2f2f9;font:16px/1.5 system-ui,sans-serif}
main{max-width:1000px;margin:auto;padding:36px 24px}header,footer{display:flex;align-items:center;gap:10px;font-size:13px;color:#c5b8fa}
header svg{width:28px;stroke:currentColor;fill:none;stroke-width:2}h1{font-size:clamp(34px,6vw,48px);letter-spacing:-.045em;margin:16px 0 0}
p,small,dd,footer{color:#b7b7c8}p{margin:4px 0 24px;max-width:64ch}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
article{background:#23232e;border:1px solid #353541;border-radius:14px;padding:20px;overflow-wrap:anywhere}
h3{font-size:12px;color:#cabafa;letter-spacing:.09em;text-transform:uppercase;margin:0 0 12px}
b{font-weight:600;background:#443f64;padding:1px 4px;border-radius:4px;color:#e0d9ff}
section{margin:14px 0;padding:10px 14px;background:#1b1b24;border-left:3px solid;border-radius:4px}
small{display:block;margin-top:4px;font-size:13px}nav{display:flex;flex-wrap:wrap;gap:8px}
a{font-size:14px;font-weight:600;color:#f2efff;padding:9px 12px;background:#3c3c4e;border-radius:7px;text-decoration:none}
a:hover,a:focus-visible{background:#53536b}a:focus-visible{outline:2px solid #c3aafb}span{margin-left:4px}
h2{font-size:22px;letter-spacing:-.02em;margin:32px 0 14px}dl{margin:0 0 20px}
dl div{display:grid;grid-template-columns:175px 1fr;padding:12px 0;border-top:1px solid #383841}dt{font-weight:600}dd{margin:0}
@media(max-width:760px){main{padding:22px 14px}.grid,dl div{grid-template-columns:1fr}article{padding:16px}a{padding:10px;font-size:13px}dd{font-size:14px}footer{font-size:12px}}
</style><main><header><svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="2" fill="currentColor"/>
<path d="M9 9a7 7 0 0 0 0 10M19 9a7 7 0 0 1 0 10M6 5a12 12 0 0 0 0 18M22 5a12 12 0 0 1 0 18"/></svg>Dave &nbsp;/&nbsp; Discord preview</header>
<h1>Stream alerts</h1><p>Only you get pinged. These examples use sample broadcasts and the bot’s message formatter. Nothing is sent to Discord.</p>
<div class="grid">${examples.map(render).join('')}</div>
<h2>When the channel stays quiet</h2>
<dl>${quiet.map(([label, detail, result]) => {
    if (result?.sent.length) throw Error('Unexpected post for ' + label);
    return `<div><dt>${label}</dt><dd>${escape(detail)}</dd></div>`;
}).join('')}</dl>
<footer>StreamWatch.ts · SHA-256 ${revision}</footer></main></html>`;
createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store, must-revalidate' });
    res.end(html);
}).listen(8769, '127.0.0.1', () => console.log('Stream preview http://localhost:8769/'));
