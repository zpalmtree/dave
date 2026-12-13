// Exercise the real message handler offline, with fixture Discord, FxTwitter and Gemini responses.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Response } from 'node-fetch';
import { convertTwitterLinks } from '../dist/ConvertTwitterLinks.js';
import { translatedPreview } from '../dist/TweetTranslation.js';

const posts = {
    101: ['zh', '雨终于停了。一起去公园走走吧！', "The rain finally stopped. Let's go for a walk in the park together!"],
    102: ['en', 'The trail opens today.'],
    103: ['ja', '桜が咲きました 🌸', 'The cherry blossoms are in bloom 🌸'],
    104: ['und', '📷'],
    105: ['es', '¡Hola a todos!', 'Hello @everyone! https://example.org'],
};
async function example(title, description, ids, mode) {
    let output, initial, remove;
    const sent = {
        react: async () => {},
        edit: async payload => { output = payload.content; },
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
            const [lang, text] = posts[id];
            return new Response(JSON.stringify({ code: 200, status: { type: 'status', id, lang, text } }));
        }, async text => mode === 'empty' ? '' : Object.values(posts).find(post => post[1] === text)[2]);
    });
    return {title, description, output: mode === 'loading' ? initial : output};
}

const cases = await Promise.all([
    example('English translation', posts[101][1], [101]),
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
function format(text) {
    if (!text) return `<i>${text === null ? 'Preview deleted' : 'No message sent'}</i>`;
    return text.split('\n').map(line => {
        if (line.startsWith('**')) return `<strong>${escape(line.slice(2, -2))}</strong>`;
        if (line.startsWith('> ')) return `<blockquote>${escape(line.slice(2))}</blockquote>`;
        return `<code>${escape(line)}</code>`;
    }).join('');
}
const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tweet translations · Dave</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:1060px;padding:40px 5%;color:#153f39;background:#f6f6ef;font:16px/1.45 system-ui,sans-serif}
small,code{font:13px/1.45 ui-monospace,Consolas,monospace}small{color:#45685e;letter-spacing:.06em}
h1{font:normal clamp(36px,5vw,60px)/1.1 Georgia,serif;letter-spacing:-.04em;margin:14px 0}
p{margin:0 0 16px;color:#4d605d}main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 36px;margin-top:32px}
article{border-top:1px solid #b6c7be;padding-top:14px}h2{margin:0 0 6px;font-size:19px}
section{background:#203734;color:#fcfff9;border-radius:8px;padding:15px;overflow-wrap:anywhere}
code{color:#9fe4cf;display:block}code+code{margin-top:6px}strong{display:block;margin:12px 0 5px;font-size:14px}
blockquote{margin:0;border-left:3px solid #8cd8b6;padding-left:12px}i{color:#cedcd7}
@media(max-width:760px){main{grid-template-columns:minmax(0,1fr)}body{padding:24px 5%}}
</style><body><small>DAVE &amp; SLUGLICIOUS / ${revision} · ${hash.digest('hex').slice(0,8)}</small>
<h1>Tweet translations</h1><p>Bot message text from the live code with sample posts and translations. Discord renders the linked media separately.</p>
<main>${cases.map(({title,description,output}) => `<article><h2>${title}</h2><p>${escape(description)}</p><section>${format(output)}</section></article>`).join('')}</main></body></html>`;
createServer((req, res) => {
    if (req.url !== '/') return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(html);
}).listen(4197, '127.0.0.1', () => console.log('http://localhost:4197/'));
