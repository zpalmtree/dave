// Local, read-only examples using the Discord bot's resolvers, command help and message formatters.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Commands } from '../dist/CommandDeclarations.js';
import { MEXIMUTT } from '../dist/VideoCharacters.js';
import { completedVideoPost, failedVideoPost, formatVideoJob, formatVideoStatusPost,
    initialVideoRequestStatus, videoSourceImageFromMessages } from '../dist/VideoGeneration.js';
import { formatQwenImageStatus, handleQwenEdit, qwenImageReferencesFromMessages } from '../dist/QwenImage.js';
import { VIDEO_SOURCE_IMAGE_MAX_BYTES } from '../dist/VideoProtocol.js';
import { getImageURLsFromMessage } from '../dist/Utilities.js';

const assets = new Map([MEXIMUTT.image, 'slugs/01496.png', 'slugs/09890.png', 'slugs/06021.png']
    .map(name => [name, readFileSync(new URL('../images/' + name, import.meta.url))]));
const revision = execFileSync('git', ['rev-parse', '--short', 'HEAD']).toString().trim();
const fingerprint = createHash('sha256');
for (const name of ['VideoGeneration', 'VideoProtocol', 'QwenImage', 'Utilities', 'CommandDeclarations']) {
    fingerprint.update(readFileSync(new URL('../dist/' + name + '.js', import.meta.url)));
}
const uploads = [...assets].slice(1).map(([name, bytes]) => ({
    name, size: bytes.length, contentType: 'image/png', url: 'https://cdn.discordapp.com/attachments/1/2/' + name,
}));
const msg = files => ({ content: '', embeds: [], attachments: new Map(files.map((item, index) => [index, item])) });
const command = msg(uploads.slice(0, 2));
const reply = msg([uploads[2]]);
const resolved = videoSourceImageFromMessages(command, reply);
const qwen = (await qwenImageReferencesFromMessages([command, reply])).references;
const chat = getImageURLsFromMessage(command, reply);
const prompt = 'Start the race with the slug in image 1. Let image 2 take the lead, then cut to image 3 crossing the finish line.';
const job = { id: 'd3a7e5f2-fixture', command_variant: 'oalgo', model: 'minimax', status: 'running',
    worker_online: true, progress: null, prompt, source_kind: 'preset_image', source_image_count: resolved.length,
    has_source_image: true, estimate_low_seconds: 300, estimate_high_seconds: 480, created_at: 1000 };
const escape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const markdown = s => escape(s).replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');
const item = ([label, text, type = '']) => `<article class="${type}"><h3>${escape(label)}</h3><div>${markdown(text)}</div></article>`;
const validation = list => {
    try { videoSourceImageFromMessages(msg(list), null); } catch (error) { return error.message; }
    throw new Error('Expected invalid references');
};
let missing;
await handleQwenEdit({ ...msg([]), reply: async message => { missing = message; } }, 'Put them together');
const hero = formatVideoStatusPost({ ...job, progress: 0.55, segment_index: 2, segment_count: 3 });
const stages = [
    ['Preparing', initialVideoRequestStatus(job.model, job.command_variant, resolved.length)],
    ['Queued', formatVideoJob({ ...job, status: 'queued', queue_position: 2 })],
    ['Planning', formatVideoJob({ ...job, status: 'planning' })],
    ['Complete', completedVideoPost({ ...job, completed_at: 1360, render_seconds: 165 }, '$oalgo ' + prompt), 'ok'],
    ['Paused', formatVideoJob({ ...job, status: 'queued', dispatch_paused: true }), 'paused'],
    ['Reconnecting', formatVideoJob({ ...job, status: 'running_disconnected' }), 'paused'],
];
const invalid = [
    ['No image · $qwenedit', missing, 'paused'],
    ['Too many images', validation([...uploads, { ...uploads[2], url: uploads[2].url + '?extra=1' }]), 'error'],
    ['Unsupported format', validation([uploads[0], { ...uploads[1], contentType: 'image/svg+xml', name: 'flag.svg' }]), 'error'],
    ['Oversized file', validation([...uploads.slice(0, 2), { ...uploads[2], size: VIDEO_SOURCE_IMAGE_MAX_BYTES + 1 }]), 'error'],
    ['Render failed', failedVideoPost({ ...job, error: 'Timed out' }), 'error'],
    ['Local edit offline', formatQwenImageStatus({ model: 'qwenedit', status: 'queued', worker_online: false }), 'paused'],
];
const other = [
    ['One image · $minimax', formatVideoJob({ ...job, source_kind: 'image', command_variant: 'minimax', source_image_count: 1 })],
    ['Two images · $minimaxfast', formatVideoJob({ ...job, source_kind: 'image', model: 'minimaxfast', command_variant: 'minimaxfast', source_image_count: 2 })],
    ['Clip edit · $minimax', formatVideoJob({ ...job, command_variant: 'minimax', source_kind: 'video_edit', has_source_video: true })],
    ['Lip-sync · $slug', formatVideoJob({ ...job, command_variant: 'slug01496', has_source_audio: true })],
];
const names = ['oalgo', 'minimax', 'slug', 'grokimage', 'qwenimage', 'qwenedit', 'cimage', 'gimage', 'removebg', 'caption',
    'chatgpt', 'gemini', 'claude', 'grok'];
const help = names.map(name => {
    const row = Commands.find(entry => entry.aliases.includes(name));
    return `<div><dt><code>$${name}</code></dt><dd>${escape(row.primaryCommand.description)}</dd></div>`;
}).join('');
const preview = (name, label, source) => `<figure><img src="/${name}" alt="${escape(label)}" width="512" height="512">
<figcaption><strong>${escape(label)}</strong><span>${source}</span></figcaption></figure>`;
const group = (id, title, rows) => `<section id="${id}"><h2>${title}</h2><div class="grid">${rows.map(item).join('')}</div></section>`;
const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/slugs/01496.png"><title>Image references · Dave and Slug Bot</title>
<style>
:root{color-scheme:dark;--text:#f4f5fa;--soft:#bec2ce;--line:#383e4b;--lime:#bcf979;--panel:#252933}
*{box-sizing:border-box}
body{margin:0;color:var(--text);background:#191c23;font:16px/1.48 system-ui,-apple-system,sans-serif}
main{max-width:1060px;margin:auto;padding:0 30px 32px}
header,footer,nav,figcaption,.meta{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
header,footer{justify-content:space-between;padding:22px 0;color:var(--soft);font-size:14px}
header{border-bottom:1px solid var(--line)}header b{display:flex;gap:11px;align-items:center;color:var(--text);letter-spacing:-.2px}
header img{width:34px;height:34px;border-radius:50%}
nav a{font-weight:550;color:var(--soft);text-underline-offset:5px;text-decoration-color:transparent;padding:5px 0}
nav a:hover,nav a:focus-visible{color:var(--lime);text-decoration-color:currentColor}
nav a:focus-visible{outline:2px solid var(--lime);outline-offset:4px}
h1,h2,h3,p,figure,blockquote,dd,dl{margin:0}
h1{font-size:clamp(32px,5vw,54px);line-height:1.08;letter-spacing:-.045em;margin:32px 0 12px}
p{color:var(--soft);max-width:72ch}h2{font-size:25px;letter-spacing:-.03em;margin-bottom:16px}
section{margin-top:36px;scroll-margin-top:20px}
code{color:var(--lime);font:600 .92em ui-monospace,Consolas,monospace}
.example{margin:26px 0 18px;background:#22262e;border-left:3px solid var(--lime);padding:14px 18px;font-size:17px}
.images{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
figure img{width:100%;height:auto;aspect-ratio:1;object-fit:cover;border-radius:12px;display:block}
figure:not(:first-child) img{image-rendering:pixelated}
figcaption{justify-content:space-between;padding:8px 0;gap:4px;font-size:14px}
figcaption span,.meta,footer{color:var(--soft);font-size:13px}
.meta{gap:8px 24px;padding:10px 0 4px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
article{border-radius:12px;background:var(--panel);padding:18px 20px;overflow-wrap:anywhere}
article div{white-space:pre-line;font-size:15px}
h3{font-size:13px;color:#abb8ff;letter-spacing:.01em;margin-bottom:6px}
.ok h3{color:var(--lime)}.error h3{color:#ff9e99}.paused h3{color:#ffd390}
.hero{margin-top:12px;background:#292e3c}
blockquote{border-left:3px solid #737d99;padding:0 12px;color:#d9dce7;margin:8px 0 0}
dl{display:grid;grid-template-columns:1fr 1fr;gap:0 28px}
dl div{display:grid;grid-template-columns:109px 1fr;gap:10px;border-top:1px solid var(--line);padding:12px 0;align-content:start;font-size:15px}
dd{color:#d8dbe4}footer{margin-top:28px;border-top:1px solid var(--line)}
@media(max-width:760px){
main{padding:0 18px 20px}header{gap:10px;padding:15px 0}nav{gap:17px;font-size:13px}
h1{margin-top:24px}.images{grid-template-columns:1fr 1fr;gap:9px 12px}
figcaption{font-size:13px}figcaption span{font-size:12px}
.grid,dl{grid-template-columns:1fr}.grid{gap:10px}article{padding:15px 16px}
.example{font-size:16px;padding:12px 14px;margin-top:20px}section{margin-top:28px}
.meta{gap:5px 14px}dl div{grid-template-columns:100px 1fr;font-size:14px}
footer{gap:8px}h2{font-size:23px}}
</style></head>
<body><main>
<header><b><img src="/slugs/01496.png" alt="">Dave &amp; Slug Bot</b>
<nav aria-label="Examples"><a href="#progress">Progress</a><a href="#variants">Variations</a><a href="#limits">Limits</a><a href="#commands">Commands</a></nav></header>
<h1>Multiple image references</h1>
<p>Attach up to three stills to a video request. Number your uploads first, then the images in the message you reply to. The built-in portrait has its own slot.</p>
<div class="example"><code>$oalgo</code> ${escape(prompt)}</div>
<div class="images">
${preview(MEXIMUTT.image, MEXIMUTT.name, 'Built-in')}
${resolved.map((image, i) => preview(image.name, 'Image ' + (i + 1), command.attachments.size > i ? 'Command' : 'Reply')).join('')}
</div>
<div class="meta"><span>Video · ${resolved.length} uploads + portrait</span><span>Qwen · ${qwen.length} uploads</span><span>Chat · ${chat.length} uploads</span></div>
<div class="hero">${item(['Rendering', hero])}</div>
${group('progress', 'From request to delivery', stages)}
${group('variants', 'Other video requests', other)}
${group('limits', 'Limits and interruptions', invalid)}
<section id="commands"><h2>Command help</h2><dl>${help}</dl></section>
<footer><span>Bot formatters with sample data · No live requests</span><span>Source ${escape(revision)} · Build ${fingerprint.digest('hex').slice(0, 10)}</span></footer>
</main></body></html>`;
const server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    const asset = assets.get(path.slice(1));
    if (path !== '/' && !asset) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': asset ? 'image/png' : 'text/html; charset=utf-8',
        'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'" });
    res.end(asset || page);
});
server.listen(4378, '127.0.0.1', () => console.log('http://localhost:4378/'));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
