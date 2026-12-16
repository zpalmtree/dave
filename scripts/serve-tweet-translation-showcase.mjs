// Exercise the real message handler offline, with fixture Discord, FxTwitter and Gemini responses.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { ComponentType, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { Response } from 'node-fetch';
import { convertTwitterLinks } from '../dist/ConvertTwitterLinks.js';
import { discordTweetPreview } from '../dist/TweetTranslation.js';

const photos = ['rainy-1', 'day', 'thunder', 'night'].map(name => ({
    type: 'photo', url: `https://pbs.twimg.com/media/${name}.png`,
}));
const author = { screen_name:'park', name:'Park news', avatar_url:'https://pbs.twimg.com/profile_images/101/day.png' };
// Keep timestamps and engagement in the API fixtures to exercise their omission.
const posted = 1700000000;
const quote = { type:'status', id:'120', text:'雨が降りそうです。', lang:'ja', likes:350,
    created_timestamp:posted - 7200, author:{screen_name:'weather',name:'Park forecast',
        avatar_url:'https://pbs.twimg.com/profile_images/120/cloudy-day-3.png'}, media:{all:photos.slice(0, 2)} };
const rabbit = {type:'video', url:'https://video.twimg.com/demo/rabbit.mp4'};
const flower = {type:'video', url:'https://video.twimg.com/demo/flower.mp4'};
const marmot = {type:'gif', url:'https://video.twimg.com/tweet_video/marmot.mp4?tag=1',
    duration:0, alt_text:'A marmot stands up and calls out.'};
const videoQuote = {...quote, text:'今朝、花が咲きました。', media:{all:[flower]}};
const ridge = {screen_name:'ridge', name:'Ridge Journal', avatar_url:'https://pbs.twimg.com/profile_images/122/00507.png'};
const notes = {screen_name:'fieldnotes', name:'Field Notes', avatar_url:'https://pbs.twimg.com/profile_images/125/01496.png'};
const sunrise = {type:'photo', url:'https://pbs.twimg.com/media/sunrise.jpg', alt_text:'Sunrise over the valley'};
const morning = {type:'status', id:'125', text:'Première lumière sur la vallée.', lang:'fr',
    created_timestamp:posted - 7200, author:notes, replies:87, reposts:1560, likes:6540, views:490000, media:{all:[sunrise]}};
const trailArticle = {
    title: 'Rebuilding the North Ridge Footbridges After the Storm',
    preview_text: 'After winter storms washed out three crossings along the creek, trail crews spent two weekends clearing timber and setting new stone abutments.',
    cover_media: { media_info: { __typename: 'ApiImage', original_img_url: sunrise.url } },
    content: { blocks: [
        { type: 'unstyled', text: 'After winter storms washed out three crossings along the creek, trail crews spent two weekends clearing timber and setting new stone abutments before the spring thaw.' },
        { type: 'unstyled', text: 'The upper overlook reopened at dawn with new cedar planks, drainage trenches, and fresh trail markers along the switchbacks.' },
    ] },
};
const cardImgUrl = 'https://pbs.twimg.com/card_img/2132557593981616128/sunrise?format=jpg&name=800x419';
const linkCard = {
    url: 'https://example.org/?report=spring-trails',
    title: 'Spring Trail Reopening and Bridge Repairs - Ridge Journal',
    domain: 'example.org',
    image: { width: 800, height: 419, url: cardImgUrl },
};
const tallChecklist = [
    'Weekend volunteer checklist before dawn:',
    ...Array.from({ length: 20 }, (_, i) => `${i + 1}. Station ${i + 1} timber, gravel and drainage markers`),
].join('\n\n');
const mediumReport = [
    'Crews finished the first stretch of north ridge bridge repairs right before sunset. The lower crossing now has fresh cedar stringers, level stone abutments, and wider runoff trenches along the bend.',
    'Hikers heading up tomorrow morning should still expect damp switchbacks above the creek and brief stops while volunteers repaint trail blazes and clear downed alder branches.',
    'Pack waterproof boots, an extra layer for the overlook wind, and plenty of water since the seasonal spigot by the trailhead remains shut off until next week.',
].join('\n\n');
const longChecklistArticle = {
    title: 'Spring Maintenance Checklist for Every Crossing',
    cover_media: { media_info: { __typename: 'ApiImage', original_img_url: sunrise.url } },
    content: { blocks: [
        { type: 'unstyled', text: 'Crews inspect thirty crossings before opening the upper ridge gates for hikers.' },
        ...Array.from({ length: 30 }, (_, i) => ({ type: 'unordered-list-item', text: `Crossing ${i + 1}: clear culverts, tighten handrails and repaint blazes` })),
    ] },
};
const articleQuote = { type:'status', id:'134', text:'https://x.com/i/article/134', lang:null,
    created_timestamp:posted - 3600, author:ridge, media:{}, article:trailArticle };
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
    117: ['en', 'The footbridge is open.', '', {author:{name:'Park news', screen_name:'park'}}],
    118: ['fr', morning.text, 'First light over the valley.', {author:{...ridge, name:'山の便り'},media:{all:[sunrise]}}],
    119: ['en', 'The overlook is open again.', '', {author:{...author, name:'North Ridge Park and Nature Reserve'},
        replies:430900, reposts:1175000, likes:28400000, views:121000000}],
    121: ['en', 'Bring a jacket today.', '', {quote:{...quote, lang:'en', text:'Rain is coming this afternoon.', media:{}}}],
    122: ['en', 'This is why we got up at five.', '', {author:ridge, quote:morning}],
    123: ['en', '', '', {author:ridge, quote:{...morning, text:'', lang:'und'}}],
    124: ['en', 'Plan for rain.', '', {quote:{...quote, lang:'en', text:'Light showers this morning.\nHeavy rain after lunch.', media:{}}}],
    126: ['en', 'The view at six.', '', {author:ridge, media:{all:[sunrise]}, quote:{...quote,media:{}}}],
    127: ['en', 'Two views of the park.', '', {author:ridge, media:{all:[sunrise]}, quote:{...quote,media:{all:[photos[1]]}}}],
    128: ['und', '', '', {media:{all:[marmot]}, quote:{...quote, lang:'en', text:'More rain this weekend.', media:{}}}],
    129: ['en', 'Found my new alarm clock.', '', {quote:{...quote, lang:'en',
        text:'Good morning from the lookout.', media:{all:[marmot]}}}],
    130: ['en', 'The lookout has a new ranger.', '', {author:ridge, media:{all:[marmot]}}],
    131: ['en', 'From the trail camera.', '', {possibly_sensitive:true, media:{all:[marmot]}}],
    132: ['und', '', '', {author:{...author, name:'Park Watch 🏳️‍⚧️'}, media:{all:[flower]}}],
    133: ['en', 'Two views from the trail.', '', {author:{name:'Park Watch 🌲'}, media:{all:photos.slice(0,2)}}],
    134: [null, 'https://x.com/i/article/134', '', {author:ridge, media:{}, article:trailArticle}],
    135: ['en', 'Worth reading before the weekend hike.', '', {quote:articleQuote}],
    136: ['en', tallChecklist, '', {author:ridge}],
    137: ['en', `Read the full report on the creek crossings. ${linkCard.url}`, '',
        {author:ridge, media:{}, card:linkCard}],
    138: [null, 'https://x.com/i/article/138', '', {author:ridge, media:{}, article:longChecklistArticle}],
    139: ['en', tallChecklist, '', {author:ridge, media:{all:[sunrise]},
        quote:{...quote, lang:'en', text:tallChecklist, media:{}}}],
    140: ['en', mediumReport, '', {author:ridge, media:{all:[sunrise]}}],
    141: ['zxx', linkCard.url, '', {author:ridge, card:linkCard}],
    142: ['en', 'Check the trail closures before you leave.', '', {quote:{
        ...quote, lang:'en', text:'The lower bridge opens today.', media:{}, card:linkCard,
    }}],
    143: ['en', 'More news from the ridge.', '', {card:{url:'javascript:void(0)'}}],
    144: ['zxx', linkCard.url, '', {card:{url:linkCard.url}}],
    145: ['en', 'Sunrise from the lookout.', '', {author:ridge, media:{all:[sunrise]}, quote:{type:'tombstone'}}],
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
        guild: { members: { me: { permissionsIn: () => ({
            has: flag => mode !== 'disabled' && !(mode === 'no-embeds' && flag === PermissionsBitField.Flags.EmbedLinks),
        }) } } },
        channel: { send: async text => { output = text; return sent; } },
        suppressEmbeds: async () => {},
    };
    const work = convertTwitterLinks(msg, async (links, allowEmbeds) => {
        if (mode === 'loading') return new Promise(() => {});
        return discordTweetPreview(links, async url => {
            const id = url.split('/').at(-1);
            if (!posts[id]) return new Response('', {status:404});
            const [lang, text, , details] = posts[id];
            const status = {type:'status', id, lang, text, author, created_timestamp:posted,
                replies:3400, reposts:9300, likes:133800, views:4710000, ...details};
            return new Response(JSON.stringify({code:200, status}));
        }, async text => {
            if (mode === 'empty') return '';
            if (text === videoQuote.text) return 'The first flowers opened this morning.';
            if (text === quote.text) return 'It looks like rain.';
            if (text === morning.text) return 'First light over the valley.';
            return Object.values(posts).find(post => post[1] === text)[2];
        }, allowEmbeds);
    });
    if (mode !== 'loading') await work;
    if (mode === 'remove') await remove();
    return {title, description, output};
}

const [quoteCases, heightCase, cardCase, articleCase, emoji, missingHandle, loop, ...cases] = await Promise.all([
    Promise.all([
        example('Photo by the quoting author', 'Ridge Journal’s photo appears above the forecast it quotes.', [126]),
        example('Photo by the quoted author', 'The photo follows the translated caption by Field Notes.', [122]),
        example('Both authors added images', 'Each image follows its own caption.', [127]),
        example('GIF reaction', 'Park news posted the animation as its reply to the forecast.', [128]),
        example('Missing quote', 'The photo stays above the notice when the quoted post is unavailable.', [145]),
        example('Embed Links disabled', 'The quoted author’s photo still follows the quote.', [122], 'no-embeds'),
    ]),
    example('Vertical height limit', 'Extreme walls of text stop at the 28-row / 1,800-char cap with an ellipsis.', [136]),
    example('External link card', 'The domain opens the shared page. The author’s name opens the X post. This demo uses example.org.', [137]),
    example('X article', 'An article post displays its title, excerpt and cover image instead of a blank card.', [134]),
    example('Emoji in the name', 'The name keeps its emoji. The handle links to the original post.', [132]),
    example('Missing handle', 'The link still opens the post when the author has no handle.', [133]),
    example('Looping GIF', 'A single GIF keeps the author’s avatar and repeats when GIF autoplay is enabled.', [130]),
    example('Link only', 'The headline appears above the destination.', [141]),
    example('Quoted link', 'The destination stays with the quoted post.', [142]),
    example('Embed Links disabled for a link card', 'The domain stays clickable in the gallery layout.', [137], 'no-embeds'),
    example('Invalid destination', 'The caption stays visible when the URL is invalid.', [143]),
    example('No headline or caption', 'The domain alone identifies the destination.', [144]),
    example('Long multi-paragraph post', 'Ordinary long posts with a photo render in full under the 24-row / 1,800-char budget.', [140]),
    example('Tall list article', 'Consecutive X article bullets group single-spaced and cap cleanly above the cover image.', [138]),
    example('Tall post and quote', 'Both captions are shortened, with the photo between them.', [139]),
    example('Quoted article', 'A quoted article keeps its title, excerpt and cover image inside the card.', [135]),
    example('Article without Embed Links', 'When embeds are disabled, the article falls back to a full-width card.', [134], 'no-embeds'),
    example('Quoted GIF', 'An animation in a quote follows the quoted caption.', [129]),
    example('Sensitive GIF', 'Discord hides the animation behind a spoiler.', [131]),
    example('Already in English', 'The card shows the author and caption.', [102]),
    example('English translation', 'The English caption replaces the original text.', [101]),
    example('Single photo', 'A small avatar appears beside the author’s name.', [118]),
    example('No avatar', 'The linked name stands alone when there is no profile image.', [117]),
    example('Long name', 'The author’s full name and handle can wrap on narrow screens.', [119]),
    example('Quoted post', 'The inset names the quoted author and links to the source.', [121]),
    example('Multiline quote', 'The whole forecast stays inside the same block.', [124]),
    example('No captions', 'The author links identify a photo shared without text.', [123]),
    example('Quoted video', 'The video follows the translated quote.', [113]),
    example('Original video', 'The quoted post contains only text.', [114]),
    example('Both videos', 'Each video follows its own caption.', [108]),
    example('Post and quote', 'Each author keeps a separate pair of photos.', [111]),
    example('Mixed media', 'A photo and video share one gallery.', [115]),
    example('Quoted photos', 'The forecast includes two images.', [107]),
    example('Four photos', 'One caption covers the whole gallery.', [110]),
    example('Three photos', 'The original photo order is preserved.', [112]),
    example('Sensitive media', 'Discord marks this image as a spoiler.', [116]),
    example('Media only', 'A photo without a translatable caption.', [104]),
    example('Multiple links', 'One message contains a card for each post.', [102, 103]),
    example('Text and video links', 'The whole message uses the gallery layout so the video plays inline.', [102, 115]),
    example('Partial lookup', 'The unavailable post keeps its link.', [102, 106]),
    example('Translation with missing quote', 'The translated post stays readable.', [109]),
    example('Mentions disabled', 'The bot disables pings and strips extra URLs.', [105]),
    example('Lookup failed', 'FxTwitter returned a 404. The link stays in place.', [106]),
    example('Empty translation', 'The translator returned no text.', [103], 'empty'),
    example('Waiting for translation', 'The bot waits before sending a single card.', [101], 'loading'),
    example('Removed by author', 'The author used ❌ within one minute.', [101], 'remove'),
    example('Sending disabled', 'The bot lacks permission to send messages.', [101], 'disabled'),
    example('No tweet link', 'Ordinary conversation requires no preview.', []),
    example('Four posts with quotes', 'Each card keeps its quote, captions and media.', [107, 111, 113, 114]),
]);
const revision = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {encoding:'utf8'}).trim();
const hash = createHash('sha256');
for (const file of ['ConvertTwitterLinks', 'TweetTranslation', 'GifVideo', 'TwitterVideo']) hash.update(readFileSync(new URL(`../dist/${file}.js`, import.meta.url)));
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
// Map fixture CDN URLs to local sample assets and MDN's demonstration videos.
const icons = new Map([...photos.map(p => p.url), author.avatar_url].map(url =>
    [url, 'data:image/png;base64,' + readFileSync(new URL(`../images/${url.split('/').at(-1)}`, import.meta.url)).toString('base64')]));
icons.set(ridge.avatar_url, 'data:image/png;base64,' +
    readFileSync(new URL('../images/slugs/00507.png', import.meta.url)).toString('base64'));
const photoId = '1470252649378-9c29740c9fa8';
const localPhoto = new URL(`../artifacts/tweet-options/${photoId}.jpg`, import.meta.url);
icons.set(sunrise.url, existsSync(localPhoto) ? 'data:image/jpeg;base64,' + readFileSync(localPhoto).toString('base64')
    : `https://images.unsplash.com/photo-${photoId}?auto=format&amp;fit=crop&amp;w=640&amp;q=80`);
icons.set(cardImgUrl, icons.get(sunrise.url));
// Stand in for FxTwitter's animated WebP with a local looping fixture.
const loopUrl = 'https://gif.fxtwitter.com/tweet_video/marmot.webp';
const animation = execFileSync('ffmpeg', ['-v','error','-nostdin','-ignore_loop','1','-i','images/hog.gif',
    '-c:v','libwebp_anim','-threads','1','-loop','0','-f','webp','pipe:1'], {timeout:10_000});
icons.set(loopUrl, '/marmot.webp');
const videos = new Map([
    [rabbit.url, ['rabbit.mp4','https://mdn.github.io/learning-area/html/multimedia-and-embedding/video-and-audio-content/rabbit320.mp4']],
    [flower.url, ['flower.mp4','https://developer.mozilla.org/shared-assets/videos/flower.mp4']],
]);
const files = new Map();
for (const [name] of videos.values()) {
    const path = new URL(`../artifacts/tweet-options/${name}`, import.meta.url);
    if (existsSync(path)) files.set('/' + name, readFileSync(path));
}
function renderCardLinks(html) {
    return html.replace(/^\[([a-z0-9.:-]+)\]\((https?:\/\/[^\s()"]+)\)$/gim,
        '<a class="destination" href="$2" rel="noreferrer">$1</a>');
}
function renderText(content) {
    const [body, quote] = content.split(/(?:^|\n\n)>>> /);
    const text = body ? body.split('\n').map(line => {
        if (!line) return '<div style="height:8px"></div>';
        const heading = /^\*\*(?:([^\[\]]+) )?\[([^\]]+)\]\(https:\/\/x\.com\/\w+\/status\/\d+\)\*\*$/.exec(line);
        if (heading) return `<div><b>${heading[1] ? escape(heading[1]) + ' ' : ''}<strong>${escape(heading[2])}</strong></b></div>`;
        const bold = /^\*\*([^*\n]+)\*\*$/.exec(line);
        if (bold) return `<div><b>${escape(bold[1])}</b></div>`;
        return '<div>' + renderCardLinks(escape(line)).replace(/^\[View post on X\]\(https:\/\/x\.com\/\w+\/status\/\d+\)$/, '<span class="link">View post on X</span>') + '</div>';
    }).join('') : '';
    if (!quote) return text;
    const block = escape(quote)
        .replace(/(^|\n)\*\*([^\n]+)\*\*/g, '$1<b>$2</b>')
        .replace(/^\*Quoted post unavailable\*$/, '<i>Quoted post unavailable</i>')
        .replace(/\[([^\]]+)\]\(https:\/\/x\.com\/\w+(?:\/status\/\d+)?\)/g, '<span>$1</span>');
    return text + `<blockquote>${renderCardLinks(block)}</blockquote>`;
}
function render(c) {
    switch (c.type) {
        case ComponentType.Container:
            return `<section style="border-color:#${c.accent_color.toString(16)}">${c.components.map(render).join('')}</section>`;
        case ComponentType.TextDisplay: return renderText(c.content);
        case ComponentType.MediaGallery:
            return `<figure data-count="${c.items.length}">` + c.items.map(({media,spoiler,description}) => {
                const video = videos.get(media.url);
                if (video) {
                    const [name, remote] = video;
                    return `<video controls muted playsinline preload="metadata" src="${files.has('/'+name)?'/'+name:remote}"></video>`;
                }
                const classes = [spoiler && 'spoiler', [sunrise.url, cardImgUrl, loopUrl].includes(media.url) && 'photo'].filter(Boolean).join(' ');
                return `<img class="${classes}" src="${icons.get(media.url)}" alt="${escape(description || 'Weather icon').replaceAll('"','&quot;')}">`;
            }).join('') + '</figure>';
        default: throw new Error('Unexpected preview component');
    }
}
function format(output) {
    if (!output) return `<i>${output === null ? 'Preview deleted' : 'No message sent'}</i>`;
    if (typeof output === 'string') return `<section><code>${escape(output)}</code></section>`;
    if (output.embeds) return output.embeds.map(embed => {
        const {author, title, description, image, color} = EmbedBuilder.from(embed).toJSON();
        const avatar = author.icon_url ? `<img class="avatar" src="${icons.get(author.icon_url)}" alt="">` : '';
        const headline = title ? `<div class="title">${escape(title)}</div>` : '';
        const caption = description ? `<div class="caption">${renderText(description)}</div>` : '';
        const photo = image ? render({type:ComponentType.MediaGallery, items:[{media:image, description:image.description}]}) : '';
        return `<section class="embed" style="border-color:#${color.toString(16)}">
            <header>${avatar}<strong><a href="${author.url}" rel="noreferrer">${escape(author.name)}</a></strong></header>${headline}${caption}${photo}</section>`;
    }).join('');
    return output.components.map(render).join('');
}
const build = `${revision} · ${hash.digest('hex').slice(0,8)}`;
function page(title, content, layout = 'single') {
    return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><title>${title} · Dave</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:1060px;padding:40px 5%;color:#153f39;background:#f6f6ef;font:16px/1.45 system-ui,sans-serif}
small,code{font:13px/1.45 ui-monospace,Consolas,monospace}small{color:#45685e;letter-spacing:.06em}
h1{font:normal clamp(36px,5vw,60px)/1.1 Georgia,serif;letter-spacing:-.04em;margin:14px 0}
p{margin:0 0 16px;color:#4d605d}main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 36px;margin-top:32px}
article{border-top:1px solid #b6c7be;padding-top:14px}h2{margin:0 0 6px;font-size:19px}
section{background:#393a41;color:#f3f3f5;border-radius:6px;border-left:4px solid #858bff;padding:14px;overflow-wrap:anywhere;font-size:15px}
section+section,.link{margin-top:8px}code,strong,blockquote span{color:#76aff6}.link{display:block;color:#285951}section div+div{margin-top:4px}
blockquote{margin:12px 0 0;padding-left:12px;border-left:4px solid #5b5c65;color:#c7c8ce;white-space:pre-wrap}
.caption blockquote:first-child{margin-top:0}
.embed header{display:flex;align-items:center;gap:8px}.embed strong{font-size:14px;color:#fff}
a.destination{font-size:inherit;color:#80bfff;text-underline-offset:2px}
.embed header a{color:inherit;text-decoration:none}.embed header a:hover{text-decoration:underline}
.embed .title{margin-top:8px;font-weight:700;color:#76aff6;font-size:16px;line-height:1.35}
.avatar{width:24px;height:24px;flex:none;object-fit:cover;border-radius:50%;background:#40434b}
.caption{white-space:pre-wrap;margin-top:8px}
figure{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;margin:10px 0 0;overflow:hidden;border-radius:6px}
figure[data-count="1"]{grid-template-columns:1fr}figure img{background:#40434b;object-fit:none;width:100%;height:100%;min-height:84px;max-height:128px}
figure[data-count="3"] img:first-child{grid-row:span 2;max-height:none}video{background:#111;height:auto;width:100%;align-self:center}
.spoiler{filter:blur(12px)}
nav{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
a{color:#285951;text-underline-offset:4px;font-size:14px}
.single{max-width:459px;padding:24px min(5%,24px)}.single main{display:block;margin-top:18px}
.single h1{font-size:38px}.single small{font-size:11px}.single aside{margin-top:16px;color:#4d605d;font-size:13px}
figure img.photo{height:auto;max-height:none;object-fit:contain}
@media(min-width:761px){article:has(>section:nth-of-type(4)){grid-column:1/-1;display:grid;grid-template-columns:inherit;column-gap:36px;align-items:start}
article:has(>section:nth-of-type(4))>:is(h2,p){grid-column:1/-1}
article:has(>section:nth-of-type(4))>section{margin:0 0 16px}}
@media(max-width:760px){main{grid-template-columns:minmax(0,1fr)}body{padding:24px 5%}}
</style><body class="${layout}"><nav><small>DAVE &amp; SLUGLICIOUS / ${build}</small>
${layout !== 'index' ? '<a href="/">All previews →</a>' : '<a href="/quotes">Quote media →</a><a href="/height">Height limit →</a><a href="/cards">Link card →</a><a href="/articles">X article →</a><a href="/avatars">Quoted photo →</a><a href="/gifs">Looping GIF →</a><a href="/emoji">Emoji in names →</a>'}</nav>
<h1>${title}</h1>${content}
<script>const videos=document.querySelectorAll('video');for(const v of videos)v.onplay=()=>{for(const other of videos)if(v!==other)other.pause()}</script></body></html>`;
}
function grid(examples) {
    return `<main>${examples.map(({title,description,output}) => `<article><h2>${title}</h2>
        <p>${escape(description)}</p>${format(output)}</article>`).join('')}</main>`;
}
const sample = quoteCases[1];
const pages = new Map([
    ['/', page('Tweet previews', `<p>Sample posts use the bot’s Discord embeds and components. Videos from MDN start muted.</p>
        ${grid([...quoteCases, heightCase, cardCase, articleCase, emoji, missingHandle, loop, ...cases])}`, 'index')],
    ['/quotes', page('Images in quote posts', grid(quoteCases), 'quotes')],
    ['/height', page(heightCase.title, `<main>${format(heightCase.output)}</main><aside>${escape(heightCase.description)}</aside>`)],
    ['/cards', page(cardCase.title, `<main>${format(cardCase.output)}</main><aside>${escape(cardCase.description)}</aside>`)],
    ['/articles', page(articleCase.title, `<main>${format(articleCase.output)}</main><aside>${escape(articleCase.description)}</aside>`)],
    ['/avatars', page(sample.title, `<main>${format(sample.output)}</main><aside>${escape(sample.description)}</aside>`)],
    ['/gifs', page(loop.title, `<main>${format(loop.output)}</main><aside>${escape(loop.description)}</aside>`)],
    ['/emoji', page(emoji.title, `<main>${format(emoji.output)}</main><aside>${escape(emoji.description)}</aside>`)],
]);
createServer((req, res) => {
    if (req.url === '/marmot.webp') return res.writeHead(200, {'Content-Type':'image/webp'}).end(animation);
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
