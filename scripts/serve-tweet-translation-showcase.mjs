// Exercise the real message handler offline, with fixture Discord, FxTwitter and Gemini responses.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { EmbedBuilder } from 'discord.js';
import { Response } from 'node-fetch';
import { convertTwitterLinks } from '../dist/ConvertTwitterLinks.js';
import { translatedPreview } from '../dist/TweetTranslation.js';

const photos = ['rainy-1', 'day', 'thunder', 'night'].map(name => ({
    type: 'photo', url: `https://pbs.twimg.com/media/${name}.png`,
}));
const author = { screen_name:'park', name:'Park news', avatar_url:'https://pbs.twimg.com/profile_images/101/day.png' };
const quote = { type:'status', id:'120', text:'雨が降りそうです。', lang:'ja', likes:350,
    author:{screen_name:'weather',name:'Park forecast'}, media:{all:photos.slice(0, 2)} };
const posts = {
    101: ['zh', '雨终于停了。一起去公园走走吧！', "The rain finally stopped. Let's go for a walk in the park together!"],
    102: ['en', 'The trail opens today.'],
    103: ['ja', '桜が咲きました 🌸', 'The cherry blossoms are in bloom 🌸'],
    104: ['und', '📷'],
    105: ['es', '¡Hola a todos!', 'Hello @everyone! https://example.org'],
    107: ['en', 'Bring a jacket today.', '', { quote }],
    108: ['es', 'Mira la lluvia', 'Look at the rain', {media:{all:[{type:'video'}]}}],
    109: ['fr', 'Quel temps !', 'What weather!', {quote: {type:'tombstone'}}],
    110: ['fr', 'Voici les icônes du jour.', 'Here are today’s icons.', {media:{all:photos}}],
    111: ['es', 'El tiempo por la tarde.', 'The afternoon forecast.', {media:{all:photos.slice(2)}, quote}],
    112: ['fr', 'Trois saisons en une journée.', 'Three seasons in a day.', {media:{all:photos.slice(0, 3)}}],
};
async function example(title, description, ids, mode) {
    let output, initial, remove;
    const sent = {
        react: async () => {},
        edit: async payload => { output = payload; },
        delete: async () => { output = null; },
        createReactionCollector: () => ({ on: (_, fn) => { remove = fn; } }),
    };
    const msg = {
        content: ids.map(id => `https://x.com/park/status/${id}`).join(' ') || 'A walk in the park',
        author: { id: 'fixture' },
        guild: { members: { me: { permissionsIn: () => ({ has: () => mode !== 'disabled' }) } } },
        channel: { send: async text => { output = initial = text; return sent; } },
        suppressEmbeds: async () => {},
    };
    await convertTwitterLinks(msg, async links => {
        if (mode === 'remove') await remove();
        return translatedPreview(links, async url => {
            const id = url.split('/').at(-1);
            if (!posts[id]) return new Response('', {status:404});
            const [lang, text, , details] = posts[id];
            return new Response(JSON.stringify({ code: 200, status: { type: 'status', id, lang, text, author, replies:3400, reposts:9300, likes:133800, views:4710000, ...details } }));
        }, async text => {
            if (mode === 'empty') return '';
            if (text === quote.text) return 'It looks like rain.';
            return Object.values(posts).find(post => post[1] === text)[2];
        });
    });
    return {title, description, output: mode === 'loading' ? initial : output};
}

const cases = await Promise.all([
    example('Four photos', 'The caption and engagement counts appear once.', [110]),
    example('Post and quote', 'Each author keeps a separate pair of photos.', [111]),
    example('Three photos', 'The original photo order is preserved.', [112]),
    example('English translation', 'The English caption replaces the Chinese text.', [101]),
    example('Quoted post', 'An English update quotes a Japanese forecast.', [107]),
    example('Video', 'Discord uses the gallery link for playback.', [108]),
    example('Missing quote', 'The translated post stays readable.', [109]),
    example('Multiple links', 'The English post keeps its link. The Japanese post gets a translation.', [102, 103]),
    example('Waiting for translation', 'The bot sends the link immediately.', [101], 'loading'),
    example('Already in English', posts[102][1], [102]),
    example('Media only', 'A photo with no translatable caption.', [104]),
    example('Lookup failed', 'FxTwitter returned a 404. The link stays in place.', [106]),
    example('Empty translation', 'The translator returned no text.', [103], 'empty'),
    example('Mentions disabled', 'The edit disables pings and strips extra URLs.', [105]),
    example('Removed by author', 'The author used ❌ before translation finished.', [101], 'remove'),
    example('Sending disabled', 'The bot lacks permission to send messages.', [101], 'disabled'),
    example('No tweet link', 'Ordinary conversation requires no preview.', []),
]);
const revision = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {encoding:'utf8'}).trim();
const hash = createHash('sha256');
for (const file of ['ConvertTwitterLinks', 'TweetTranslation']) hash.update(readFileSync(new URL(`../dist/${file}.js`, import.meta.url)));
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
// Substitute local fixture assets for the fixture CDN URLs. No network access is needed.
const icon = name => 'data:image/png;base64,' + readFileSync(new URL(`../images/${name}.png`, import.meta.url)).toString('base64');
const sun = icon('day');
const fixtures = new Map(photos.map(({url}) => [url, icon(url.split('/').at(-1).slice(0, -4))]));
// Show the expected grouping from the actual top-level URLs in Discord's payload.
function groups(embeds) {
    const result = [];
    for (const embed of embeds) {
        const card = EmbedBuilder.from(embed).toJSON();
        const last = result.at(-1);
        if (card.url && last?.url === card.url && card.image) last.images.push(card.image);
        else result.push({...card, images: card.image ? [card.image] : []});
    }
    return result;
}
function format(output) {
    if (!output) return `<i>${output === null ? 'Preview deleted' : 'No message sent'}</i>`;
    const { content, embeds = [] } = typeof output === 'string' ? {content:output} : output;
    const links = content.split('\n').map(line => `<code>${escape(line.replace(/^<|>$/g, ''))}</code>`).join('');
    const cards = groups(embeds).map(({author,description,footer,images,color}) => {
        const byline = author ? `<strong>${author.icon_url ? `<img src="${sun}" width="24" alt="">` : ''}${escape(author.name)}</strong>` : '';
        const body = description ? `<div>${escape(description.replaceAll('*', ''))}</div>` : '';
        const media = images.length ? `<figure data-count="${images.length}">${images.map(({url}, index) =>
            `<img src="${fixtures.get(url)}" alt="Weather icon ${index + 1} of ${images.length}">`).join('')}</figure>` : '';
        const stats = footer ? `<footer>${escape(footer.text)}</footer>` : '';
        return `<aside style="border-color:#${(color || 0x6363ff).toString(16)}">${byline}${body}${media}${stats}</aside>`;
    });
    return links + cards.join('');
}
const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><title>Tweet translations · Dave</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:1060px;padding:40px 5%;color:#153f39;background:#f6f6ef;font:16px/1.45 system-ui,sans-serif}
small,code{font:13px/1.45 ui-monospace,Consolas,monospace}small{color:#45685e;letter-spacing:.06em}
h1{font:normal clamp(36px,5vw,60px)/1.1 Georgia,serif;letter-spacing:-.04em;margin:14px 0}
p{margin:0 0 16px;color:#4d605d}main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 36px;margin-top:32px}
article{border-top:1px solid #b6c7be;padding-top:14px}h2{margin:0 0 6px;font-size:19px}
section{background:#203734;color:#fcfff9;border-radius:8px;padding:15px;overflow-wrap:anywhere}
code{color:#9fe4cf;display:block}code+code{margin-top:6px}strong{display:flex;align-items:center;gap:6px;font-size:14px}
aside{border-left:3px solid;padding-left:12px;margin-top:14px}aside div{margin:6px 0;white-space:pre-line}
figure{display:grid;grid-template-columns:repeat(2,1fr);gap:3px;margin:10px 0;overflow:hidden;border-radius:6px}
figure img{background:#354c49;object-fit:none;width:100%;height:84px}
figure[data-count="3"] img:first-child{grid-row:span 2;height:100%}
footer{font-size:13px;color:#d9ece4;white-space:pre-wrap;margin-top:10px}i{color:#cedcd7}
@media(max-width:760px){main{grid-template-columns:minmax(0,1fr)}body{padding:24px 5%}}
</style><body><small>DAVE &amp; SLUGLICIOUS / ${revision} · ${hash.digest('hex').slice(0,8)}</small>
<h1>Tweet translations</h1><p>Expected gallery layout from the bot’s Discord payloads with sample posts and translations. Discord renders video players and standard link previews separately.</p>
<main>${cases.map(({title,description,output}) => `<article><h2>${title}</h2><p>${escape(description)}</p><section>${format(output)}</section></article>`).join('')}</main></body></html>`;
createServer((req, res) => {
    if (req.url !== '/') return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(html);
}).listen(4197, '127.0.0.1', () => console.log('http://localhost:4197/'));
