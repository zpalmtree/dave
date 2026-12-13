// Exercise the real message handler offline, with fixture Discord, FxTwitter and Gemini responses.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { ComponentType } from 'discord.js';
import { Response } from 'node-fetch';
import { convertTwitterLinks } from '../dist/ConvertTwitterLinks.js';
import { discordTweetPreview } from '../dist/TweetTranslation.js';

const photos = ['rainy-1', 'day', 'thunder', 'night'].map(name => ({
    type: 'photo', url: `https://pbs.twimg.com/media/${name}.png`,
}));
const author = { screen_name:'park', name:'Park news', avatar_url:'https://pbs.twimg.com/profile_images/101/day.png' };
const quote = { type:'status', id:'120', text:'雨が降りそうです。', lang:'ja', likes:350,
    author:{screen_name:'weather',name:'Park forecast'}, media:{all:photos.slice(0, 2)} };
const rabbit = {type:'video', url:'https://video.twimg.com/demo/rabbit.mp4'};
const flower = {type:'video', url:'https://video.twimg.com/demo/flower.mp4'};
const videoQuote = {...quote, text:'今朝、花が咲きました。', media:{all:[flower]}};
const posts = {
    101: ['zh', '雨终于停了。一起去公园走走吧！', "The rain finally stopped. Let's go for a walk in the park together!"],
    102: ['en', 'The trail opens today.'],
    103: ['ja', '桜が咲きました 🌸', 'The cherry blossoms are in bloom 🌸'],
    104: ['und', '📷', '', {media:{all:[photos[0]]}}],
    105: ['es', '¡Hola a todos!', 'Hello @everyone! https://example.org'],
    107: ['en', 'Bring a jacket today.', '', { quote }],
    108: ['en', 'Look who showed up by the flowers.', '', {media:{all:[rabbit]}, quote:videoQuote}],
    113: ['en', 'This is why we waited for the rain.', '', {quote:videoQuote}],
    114: ['en', 'The first blooms on the north trail.', '', {media:{all:[flower]}, quote:{...quote,media:{}}}],
    115: ['en', 'Today’s trail report', '', {media:{all:[photos[1],flower]}}],
    116: ['en', 'Trail camera', '', {possibly_sensitive:true,media:{all:[photos[3]]}}],
    109: ['fr', 'Quel temps !', 'What weather!', {quote: {type:'tombstone'}}],
    110: ['fr', 'Voici les icônes du jour.', 'Here are today’s icons.', {media:{all:photos}}],
    111: ['es', 'El tiempo por la tarde.', 'The afternoon forecast.', {media:{all:photos.slice(2)}, quote}],
    112: ['fr', 'Trois saisons en une journée.', 'Three seasons in a day.', {media:{all:photos.slice(0, 3)}}],
};
async function example(title, description, ids, mode) {
    let output, remove;
    const sent = {
        react: async () => {},
        delete: async () => { output = null; },
        createReactionCollector: () => ({ on: (_, fn) => { remove = fn; } }),
    };
    const msg = {
        content: ids.map(id => `https://x.com/park/status/${id}`).join(' ') || 'A walk in the park',
        author: { id: 'fixture' },
        guild: { members: { me: { permissionsIn: () => ({ has: () => mode !== 'disabled' }) } } },
        channel: { send: async text => { output = text; return sent; } },
        suppressEmbeds: async () => {},
    };
    const work = convertTwitterLinks(msg, async links => {
        if (mode === 'loading') return new Promise(() => {});
        return discordTweetPreview(links, async url => {
            const id = url.split('/').at(-1);
            if (!posts[id]) return new Response('', {status:404});
            const [lang, text, , details] = posts[id];
            return new Response(JSON.stringify({ code: 200, status: { type: 'status', id, lang, text, author, replies:3400, reposts:9300, likes:133800, views:4710000, ...details } }));
        }, async text => {
            if (mode === 'empty') return '';
            if (text === videoQuote.text) return 'The first flowers opened this morning.';
            if (text === quote.text) return 'It looks like rain.';
            return Object.values(posts).find(post => post[1] === text)[2];
        });
    });
    if (mode !== 'loading') await work;
    if (mode === 'remove') await remove();
    return {title, description, output};
}

const cases = await Promise.all([
    example('Quoted video', 'The video follows the translated quote.', [113]),
    example('Both videos', 'Each author has a separate player and counts.', [108]),
    example('Original video', 'The quoted post contains only text.', [114]),
    example('Mixed media', 'A photo and video share one gallery.', [115]),
    example('Four photos', 'The caption and engagement counts appear once.', [110]),
    example('Post and quote', 'Each author keeps a separate pair of photos.', [111]),
    example('Three photos', 'The original photo order is preserved.', [112]),
    example('English translation', 'The English caption replaces the Chinese text.', [101]),
    example('Quoted post', 'An English update quotes a Japanese forecast.', [107]),
    example('Sensitive media', 'Discord marks this image as a spoiler.', [116]),
    example('Missing quote', 'The translated post stays readable.', [109]),
    example('Multiple links', 'One message contains a card for each post.', [102, 103]),
    example('Waiting for translation', 'The bot waits before sending a single card.', [101], 'loading'),
    example('Already in English', posts[102][1], [102]),
    example('Media only', 'A photo without a translatable caption.', [104]),
    example('Lookup failed', 'FxTwitter returned a 404. The link stays in place.', [106]),
    example('Empty translation', 'The translator returned no text.', [103], 'empty'),
    example('Mentions disabled', 'The bot disables pings and strips extra URLs.', [105]),
    example('Removed by author', 'The author used ❌ within one minute.', [101], 'remove'),
    example('Sending disabled', 'The bot lacks permission to send messages.', [101], 'disabled'),
    example('No tweet link', 'Ordinary conversation requires no preview.', []),
]);
const revision = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {encoding:'utf8'}).trim();
const hash = createHash('sha256');
for (const file of ['ConvertTwitterLinks', 'TweetTranslation']) hash.update(readFileSync(new URL(`../dist/${file}.js`, import.meta.url)));
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
// Map fixture CDN URLs to local sample assets and MDN's demonstration videos.
const icons = new Map(photos.map(({url}) => [url, 'data:image/png;base64,' +
    readFileSync(new URL(`../images/${url.split('/').at(-1)}`, import.meta.url)).toString('base64')]));
const videos = new Map([
    [rabbit.url, ['rabbit.mp4','https://mdn.github.io/learning-area/html/multimedia-and-embedding/video-and-audio-content/rabbit320.mp4']],
    [flower.url, ['flower.mp4','https://developer.mozilla.org/shared-assets/videos/flower.mp4']],
]);
const files = new Map();
for (const [name] of videos.values()) {
    const path = new URL(`../artifacts/tweet-options/${name}`, import.meta.url);
    if (existsSync(path)) files.set('/' + name, readFileSync(path));
}
function render(c) {
    switch (c.type) {
        case ComponentType.Container:
            return `<section style="border-color:#${c.accent_color.toString(16)}">${c.components.map(render).join('')}</section>`;
        case ComponentType.Separator: return '<hr>';
        case ComponentType.TextDisplay:
            return c.content.split('\n').map(line => {
                if (line.startsWith('-# ')) return `<footer>${escape(line.slice(3))}</footer>`;
                return '<div>' + escape(line).replace(/\*\*\[([^\]]+)\]\(https:\/\/x\.com\/\w+\/status\/\d+\)\*\*/g, '<strong>$1</strong>') + '</div>';
            }).join('');
        case ComponentType.MediaGallery:
            return `<figure data-count="${c.items.length}">` + c.items.map(({media,spoiler}) => {
                const video = videos.get(media.url);
                if (video) {
                    const [name, remote] = video;
                    return `<video controls muted playsinline preload="metadata" src="${files.has('/'+name)?'/'+name:remote}"></video>`;
                }
                return `<img class="${spoiler ? 'spoiler' : ''}" src="${icons.get(media.url)}" alt="Weather icon">`;
            }).join('') + '</figure>';
        default: throw new Error('Unexpected preview component');
    }
}
function format(output) {
    if (!output) return `<i>${output === null ? 'Preview deleted' : 'No message sent'}</i>`;
    if (typeof output === 'string') return `<section><code>${escape(output)}</code></section>`;
    return output.components.map(render).join('');
}
const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><title>Tweet translations · Dave</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:1060px;padding:40px 5%;color:#153f39;background:#f6f6ef;font:16px/1.45 system-ui,sans-serif}
small,code{font:13px/1.45 ui-monospace,Consolas,monospace}small{color:#45685e;letter-spacing:.06em}
h1{font:normal clamp(36px,5vw,60px)/1.1 Georgia,serif;letter-spacing:-.04em;margin:14px 0}
p{margin:0 0 16px;color:#4d605d}main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 36px;margin-top:32px}
article{border-top:1px solid #b6c7be;padding-top:14px}h2{margin:0 0 6px;font-size:19px}
section{background:#2d2f36;color:#f3f3f5;border-radius:6px;border-left:4px solid #858bff;padding:14px;overflow-wrap:anywhere;font-size:15px}
section+section{margin-top:8px}code,strong{color:#bfcfff}section div+div{margin-top:4px}hr{border:0;border-top:1px solid #50535a;margin:12px 0}
figure{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;margin:10px 0;overflow:hidden;border-radius:6px}
figure[data-count="1"]{grid-template-columns:1fr}figure img{background:#40434b;object-fit:none;width:100%;height:100%;min-height:84px}
figure[data-count="3"] img:first-child{grid-row:span 2}video{background:#111;aspect-ratio:16/9;width:100%;align-self:center}
.spoiler{filter:blur(12px)}footer{font-size:12px;color:#c6c9d2;white-space:pre-wrap;margin-top:7px}footer+footer{margin-top:2px}
@media(max-width:760px){main{grid-template-columns:minmax(0,1fr)}body{padding:24px 5%}}
</style><body><small>DAVE &amp; SLUGLICIOUS / ${revision} · ${hash.digest('hex').slice(0,8)}</small>
<h1>Tweet translations</h1><p>Layout A from the bot’s Discord components with fixture posts and translations. Sample videos from MDN start muted.</p>
<main>${cases.map(({title,description,output}) => `<article><h2>${title}</h2><p>${escape(description)}</p>${format(output)}</article>`).join('')}</main><script>const videos=document.querySelectorAll('video');for(const v of videos)v.onplay=()=>{for(const other of videos)if(v!==other)other.pause()}</script></body></html>`;
createServer((req, res) => {
    if (files.has(req.url)) return res.writeHead(200, {'Content-Type':'video/mp4'}).end(files.get(req.url));
    if (req.url !== '/') return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(html);
}).listen(4197, '127.0.0.1', () => console.log('http://localhost:4197/'));
