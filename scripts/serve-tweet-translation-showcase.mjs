// Exercise the real message handler offline, with fixture Discord, FxTwitter and Gemini responses.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { ComponentType } from 'discord.js';
import moment from 'moment';
import { Response } from 'node-fetch';
import { convertTwitterLinks } from '../dist/ConvertTwitterLinks.js';
import { discordTweetPreview } from '../dist/TweetTranslation.js';

const photos = ['rainy-1', 'day', 'thunder', 'night'].map(name => ({
    type: 'photo', url: `https://pbs.twimg.com/media/${name}.png`,
}));
const author = { screen_name:'park', name:'Park news', avatar_url:'https://pbs.twimg.com/profile_images/101/day.png' };
// Freeze the demo clock so the comparison always shows the same relative times.
const now = moment.parseZone('2026-04-18T17:35:00-04:00');
const posted = now.unix() - 8 * 3600;
const quote = { type:'status', id:'120', text:'雨が降りそうです。', lang:'ja', likes:350,
    created_timestamp:posted - 7200, author:{screen_name:'weather',name:'Park forecast',
        avatar_url:'https://pbs.twimg.com/profile_images/120/cloudy-day-3.png'}, media:{all:photos.slice(0, 2)} };
const rabbit = {type:'video', url:'https://video.twimg.com/demo/rabbit.mp4'};
const flower = {type:'video', url:'https://video.twimg.com/demo/flower.mp4'};
const videoQuote = {...quote, text:'今朝、花が咲きました。', media:{all:[flower]}};
const ridge = {screen_name:'ridge', name:'Ridge Journal', avatar_url:'https://pbs.twimg.com/profile_images/122/00507.png'};
const notes = {screen_name:'fieldnotes', name:'Field Notes', avatar_url:'https://pbs.twimg.com/profile_images/125/01496.png'};
const sunrise = {type:'photo', url:'https://pbs.twimg.com/media/sunrise.jpg', alt_text:'Sunrise over the valley'};
const morning = {type:'status', id:'125', text:'Première lumière sur la vallée.', lang:'fr',
    created_timestamp:posted - 7200, author:notes, replies:87, reposts:1560, likes:6540, views:490000, media:{all:[sunrise]}};
const posts = {
    101: ['zh', '雨终于停了。一起去公园走走吧！', "The rain finally stopped. Let's go for a walk in the park together!"],
    102: ['en', 'The trail opens today.', '', {created_timestamp:now.unix() - 12 * 60}],
    103: ['ja', '桜が咲きました 🌸', 'The cherry blossoms are in bloom 🌸', {created_timestamp:now.unix() - 3 * 86400}],
    104: ['und', '📷', '', {media:{all:[photos[0]]}}],
    105: ['es', '¡Hola a todos!', 'Hello @everyone! https://example.org'],
    107: ['en', 'Bring a jacket today.', '', { quote }],
    108: ['en', 'Look who showed up by the flowers.', '', {media:{all:[rabbit]}, quote:videoQuote}],
    113: ['en', 'This is why we waited for the rain.', '', {quote:videoQuote}],
    114: ['en', 'The first blooms on the north trail.', '', {media:{all:[flower]}, quote:{...quote,media:{}}}],
    115: ['en', 'Today’s trail report', '', {media:{all:[photos[1],flower]}}],
    116: ['en', 'Trail camera', '', {possibly_sensitive:true,media:{all:[photos[3]]}}],
    117: ['en', 'The north gate closes at sunset.', '', {author:{screen_name:'park',name:'Park news'}, created_timestamp:null}],
    118: ['en', 'Thanks for joining us!', '', {replies:null, reposts:null, likes:null, views:null}],
    119: ['en', 'The overlook is open again.', '', {author:{...author, name:'North Ridge Park and Nature Reserve'},
        replies:430900, reposts:1175000, likes:28400000, views:121000000}],
    121: ['en', 'Bring a jacket today.', '', {quote:{...quote,media:{}}}],
    122: ['en', 'This is why we got up at five.', '', {author:ridge, quote:morning}],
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
            const status = {type:'status', id, lang, text, author, created_timestamp:posted,
                replies:3400, reposts:9300, likes:133800, views:4710000, ...details};
            // Simulate missing avatars at the source, keeping the real card layout and limits.
            if (mode === 'no-avatars' || mode === 'text-avatars') {
                const profile = post => mode === 'text-avatars' && !post.media?.all?.length
                    ? post.author : {...post.author, avatar_url:undefined};
                status.author = profile(status);
                if (status.quote) status.quote = {...status.quote, author:profile(status.quote)};
            }
            return new Response(JSON.stringify({code:200, status}));
        }, async text => {
            if (mode === 'empty') return '';
            if (text === videoQuote.text) return 'The first flowers opened this morning.';
            if (text === quote.text) return 'It looks like rain.';
            if (text === morning.text) return 'First light over the valley.';
            return Object.values(posts).find(post => post[1] === text)[2];
        });
    });
    if (mode !== 'loading') await work;
    if (mode === 'remove') await remove();
    return {title, description, output};
}

const comparisons = Promise.all([
    example('Both avatars', 'Show an avatar for each author.', [122]),
    example('No avatars', 'Leave the full width for text.', [122], 'no-avatars'),
    example('Text-only posts', 'Hide avatars on posts with media.', [122], 'text-avatars'),
]);
const cases = await Promise.all([
    example('English translation', 'The time refers to the original post.', [101]),
    example('Quoted post', 'Each author has a timestamp and counts.', [121]),
    example('No avatar or date', 'The author link stays visible when details are missing.', [117]),
    example('Long name and large counts', 'Each emoji stays with its count on narrow screens.', [119]),
    example('Quoted video', 'The video follows the translated quote.', [113]),
    example('Original video', 'The quoted post contains only text.', [114]),
    example('Both videos', 'Each author has a separate player and counts.', [108]),
    example('Post and quote', 'Each author keeps a separate pair of photos.', [111]),
    example('Mixed media', 'A photo and video share one gallery.', [115]),
    example('Quoted photos', 'The forecast includes two images.', [107]),
    example('Four photos', 'The caption and engagement counts appear once.', [110]),
    example('Three photos', 'The original photo order is preserved.', [112]),
    example('Sensitive media', 'Discord marks this image as a spoiler.', [116]),
    example('Media only', 'A photo without a translatable caption.', [104]),
    example('Multiple links', 'One message contains a card for each post.', [102, 103]),
    example('Partial lookup', 'The unavailable post keeps its link.', [102, 106]),
    example('No counts', 'The post ends after the caption.', [118]),
    example('Already in English', 'There is no translation label.', [102]),
    example('Missing quote', 'The translated post stays readable.', [109]),
    example('Mentions disabled', 'The bot disables pings and strips extra URLs.', [105]),
    example('Lookup failed', 'FxTwitter returned a 404. The link stays in place.', [106]),
    example('Empty translation', 'The translator returned no text.', [103], 'empty'),
    example('Waiting for translation', 'The bot waits before sending a single card.', [101], 'loading'),
    example('Removed by author', 'The author used ❌ within one minute.', [101], 'remove'),
    example('Sending disabled', 'The bot lacks permission to send messages.', [101], 'disabled'),
    example('No tweet link', 'Ordinary conversation requires no preview.', []),
    example('Four posts with quotes', 'The bot prioritizes original authors’ avatars when Discord limits the number of components.', [107, 111, 113, 114]),
]);
const revision = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {encoding:'utf8'}).trim();
const hash = createHash('sha256');
for (const file of ['ConvertTwitterLinks', 'TweetTranslation']) hash.update(readFileSync(new URL(`../dist/${file}.js`, import.meta.url)));
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
// Map fixture CDN URLs to local sample assets and MDN's demonstration videos.
const icons = new Map([...photos.map(p => p.url), author.avatar_url, quote.author.avatar_url].map(url =>
    [url, 'data:image/png;base64,' + readFileSync(new URL(`../images/${url.split('/').at(-1)}`, import.meta.url)).toString('base64')]));
for (const {avatar_url} of [ridge, notes]) {
    const path = new URL(`../images/slugs/${avatar_url.split('/').at(-1)}`, import.meta.url);
    icons.set(avatar_url, 'data:image/png;base64,' + readFileSync(path).toString('base64'));
}
const photoId = '1470252649378-9c29740c9fa8';
const localPhoto = new URL(`../artifacts/tweet-options/${photoId}.jpg`, import.meta.url);
icons.set(sunrise.url, existsSync(localPhoto) ? 'data:image/jpeg;base64,' + readFileSync(localPhoto).toString('base64')
    : `https://images.unsplash.com/photo-${photoId}?auto=format&amp;fit=crop&amp;w=640&amp;q=80`);
const dateFormat = new Intl.DateTimeFormat('en-US', {month:'long', day:'numeric', year:'numeric',
    hour:'numeric', minute:'2-digit', timeZone:'America/New_York', timeZoneName:'short'});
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
        case ComponentType.Section:
            return `<div class="profile"><div>${c.components.map(render).join('')}</div>${render(c.accessory)}</div>`;
        case ComponentType.Thumbnail:
            return `<img class="avatar" src="${icons.get(c.media.url)}" alt="${escape(c.description).replaceAll('"','&quot;')}">`;
        case ComponentType.TextDisplay:
            return c.content.split('\n').map(line => {
                const timestamp = /^-# <t:(\d+):R>$/.exec(line);
                if (timestamp) {
                    const date = moment.unix(Number(timestamp[1]));
                    return `<time datetime="${date.toISOString()}" title="${dateFormat.format(date.toDate())}">${date.from(now)}</time>`;
                }
                if (line.startsWith('-# ')) return `<footer>${escape(line.slice(3))}</footer>`;
                const heading = /^(↳ )?\*\*\[([^\]]+)\]\(https:\/\/x\.com\/\w+\/status\/\d+\)\*\*$/.exec(line);
                if (heading) return `<div>${heading[1] || ''}<strong>${escape(heading[2])}</strong></div>`;
                if (line.startsWith('**') && line.endsWith('**')) return `<strong class="counts">${escape(line.slice(2,-2))}</strong>`;
                return '<div>' + escape(line).replace(/^\[View post on X\]\(https:\/\/x\.com\/\w+\/status\/\d+\)$/, '<span class="link">View post on X</span>') + '</div>';
            }).join('');
        case ComponentType.MediaGallery:
            return `<figure data-count="${c.items.length}">` + c.items.map(({media,spoiler,description}) => {
                const video = videos.get(media.url);
                if (video) {
                    const [name, remote] = video;
                    return `<video controls muted playsinline preload="metadata" src="${files.has('/'+name)?'/'+name:remote}"></video>`;
                }
                return `<img class="${spoiler ? 'spoiler' : ''}" src="${icons.get(media.url)}" alt="${escape(description || 'Weather icon').replaceAll('"','&quot;')}">`;
            }).join('') + '</figure>';
        default: throw new Error('Unexpected preview component');
    }
}
function format(output) {
    if (!output) return `<i>${output === null ? 'Preview deleted' : 'No message sent'}</i>`;
    if (typeof output === 'string') return `<section><code>${escape(output)}</code></section>`;
    return output.components.map(render).join('');
}
const build = `${revision} · ${hash.digest('hex').slice(0,8)}`;
function page(title, examples, compare = false) {
    return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><title>${title} · Dave</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:1060px;padding:40px 5%;color:#153f39;background:#f6f6ef;font:16px/1.45 system-ui,sans-serif}
small,code{font:13px/1.45 ui-monospace,Consolas,monospace}small{color:#45685e;letter-spacing:.06em}
h1{font:normal clamp(36px,5vw,60px)/1.1 Georgia,serif;letter-spacing:-.04em;margin:14px 0}
p{margin:0 0 16px;color:#4d605d}main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 36px;margin-top:32px}
article{border-top:1px solid #b6c7be;padding-top:14px}h2{margin:0 0 6px;font-size:19px}
section{background:#2d2f36;color:#f3f3f5;border-radius:6px;border-left:4px solid #858bff;padding:14px;overflow-wrap:anywhere;font-size:15px}
section+section,.link{margin-top:8px}code,strong{color:#bfcfff}.link{display:block;color:#285951}section div+div{margin-top:4px}hr{border:0;border-top:1px solid #50535a;margin:12px 0}
.profile{display:grid;grid-template-columns:minmax(0,1fr) 80px;gap:12px}.avatar{width:80px;height:80px;border-radius:8px;background:#40434b}
time{display:block;width:fit-content;padding:0 3px;background:#45474e;border-radius:3px;color:#d6d8de;font-size:12px;margin:2px 0 5px}.counts{display:block;color:inherit;white-space:pre-wrap;margin-top:8px}
figure{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;margin:10px 0;overflow:hidden;border-radius:6px}
figure[data-count="1"]{grid-template-columns:1fr}figure img{background:#40434b;object-fit:none;width:100%;height:100%;min-height:84px;max-height:128px}
figure[data-count="3"] img:first-child{grid-row:span 2;max-height:none}video{background:#111;aspect-ratio:16/9;width:100%;align-self:center}
.spoiler{filter:blur(12px)}footer{font-size:12px;color:#c6c9d2;white-space:pre-wrap;margin-top:7px}footer+footer{margin-top:2px}
nav{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
a{color:#285951;text-underline-offset:4px;font-size:14px}
.compare{max-width:1520px;padding:28px 4%}.compare main{grid-template-columns:repeat(3,minmax(0,1fr));gap:24px;margin-top:26px}
.compare h1{font-size:clamp(34px,4vw,52px)}.compare h2{display:flex;align-items:center;gap:10px}
h2 span{background:#185346;color:white;font:600 15px/28px system-ui;text-align:center;width:28px;border-radius:50%}
.compare figure img{aspect-ratio:16/9;height:auto;max-height:none;object-fit:cover}.compare p{font-size:15px}
.compare article{border-color:#95afa6}.compare aside{margin-top:22px;color:#4d605d;font-size:13px}
@media(max-width:1119px){.compare{max-width:580px}.compare main{grid-template-columns:minmax(0,1fr)}}
@media(min-width:761px){article:has(>section:nth-of-type(4)){grid-column:1/-1;display:grid;grid-template-columns:inherit;column-gap:36px;align-items:start}
article:has(>section:nth-of-type(4))>:is(h2,p){grid-column:1/-1}
article:has(>section:nth-of-type(4))>section{margin:0 0 16px}}
@media(max-width:760px){main{grid-template-columns:minmax(0,1fr)}body{padding:24px 5%}}
</style><body class="${compare ? 'compare' : ''}"><nav><small>DAVE &amp; SLUGLICIOUS / ${build}</small>
${compare ? '<a href="/">All tweet previews →</a>' : '<a href="/avatars">Compare avatars →</a>'}</nav>
<h1>${title}</h1>${compare ? '' : '<p>Sample posts use the bot’s Discord components and a fixed demo clock. Videos from MDN start muted.</p>'}
<main>${examples.map(({title,description,output}, i) => `<article><h2>${compare ? '<span>' + 'ABC'[i] + '</span>' : ''}${title}</h2>
<p>${escape(description)}</p>${format(output)}</article>`).join('')}</main>
${compare ? '<aside>Preview built from Discord components with a fixed demo clock. Photo from Unsplash.</aside>' : ''}
<script>const videos=document.querySelectorAll('video');for(const v of videos)v.onplay=()=>{for(const other of videos)if(v!==other)other.pause()}</script></body></html>`;
}
const pages = new Map([
    ['/', page('Tweet previews', cases)],
    ['/avatars', page('Tweet avatars', await comparisons, true)],
]);
createServer((req, res) => {
    const video = files.get(req.url);
    if (video) {
        // Chrome requests metadata and seek positions separately, even for short clips.
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Math.min(Number(range[2]), video.length - 1) : video.length - 1;
        if (start > end) return res.writeHead(416, {'Content-Range':`bytes */${video.length}`}).end();
        return res.writeHead(range ? 206 : 200, {
            'Content-Type':'video/mp4', 'Accept-Ranges':'bytes', 'Content-Length':end - start + 1,
            'Cache-Control':'no-store',
            ...(range ? {'Content-Range':`bytes ${start}-${end}/${video.length}`} : {}),
        }).end(video.subarray(start, end + 1));
    }
    const html = pages.get(req.url);
    if (!html) return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(html);
}).listen(4197, '127.0.0.1', () => console.log('http://localhost:4197/'));
