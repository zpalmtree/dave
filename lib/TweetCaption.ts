import { createCanvas, loadImage, Path2D, type Canvas, type Image, type SKRSContext2D } from 'canvas';
import fetch from 'node-fetch';
import {
    badge, drawEngagement, drawPostMenu, postEngagement, timelineDate, type Verification, type Engagement,
} from './TweetTimeline.js';

export const colors = {
    discord: {paper:'#393a41', quote:'#323339', ink:'#f2f3f5', body:'#e2e3e7', quiet:'#76aff6', edge:'#505158', accent:'#1d9bf0'},
    dark:  {paper:'#000000', quote:'#000000', body:'#e7e9ea', ink:'#e7e9ea', quiet:'#a0a6ac', edge:'#2f3336', accent:'#1d9bf0'},
    light: {paper:'#ffffff', quote:'#f6f8fa', body:'#0f1419', ink:'#0f1419', quiet:'#536471', edge:'#cfd9de', accent:'#1d9bf0'},
};
// Match the dark Discord container while keeping light text legible when
// the attachment is opened separately or viewed on a lighter theme.
const videoColors = {
    ...colors.dark, paper: colors.discord.paper, ink:'#f3f4f6', body:'#f3f4f6',
    quiet:'#c0c2cb', edge:'#5e606b', accent:'#76aff6',
};
// X mark from Simple Icons 13.21.0, icons/x.svg
export const mark = new Path2D('M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z');
const Segmenter = (Intl as unknown as {
    Segmenter: new (lang: string, options: { granularity: 'grapheme' }) => {
        segment(text: string): Iterable<{ segment: string }>;
    };
}).Segmenter;
const graphemes = new Segmenter('en', {granularity:'grapheme'});
export const font = (px: number, bold = false) => (bold ? 'bold ' : '') + px + 'px "Liberation Sans", "Noto Color Emoji", "IPAGothic", "WenQuanYi Zen Hei", "DejaVu Sans"';

export function lines(ctx: SKRSContext2D, text: string, width: number, indents?: number[], balance = true) {
    if (!text) return [];
    const out: string[] = [];
    for (const paragraph of text.split('\n')) {
        // Align continuation lines with the first word of a list item.
        const marker = indents && paragraph.match(/^(?:[→•▪*-]|\d{1,3}[.)]) (?=\S)/u)?.[0];
        if (marker) {
            const indent = ctx.measureText(marker).width;
            const item = lines(ctx, paragraph.slice(marker.length), width - indent, undefined, balance);
            item[0] = marker + item[0];
            for (let i = 1; i < item.length; i++) indents[out.length + i] = indent;
            out.push(...item);
            continue;
        }
        const first = out.length;
        let line = '';
        for (const word of paragraph.match(/\S+\s*/gu) || []) {
            // Text without spaces fills the current row before it wraps, as on X.
            if (line && !/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]{2}/u.test(word) && ctx.measureText(line + word.trimEnd()).width > width) {
                out.push(line.trimEnd());
                line = '';
            }
            if (ctx.measureText(line + word.trimEnd()).width <= width) { line += word; continue; }
            // Text without spaces can run for thousands of characters. Search for
            // each row's end instead of measuring every character.
            let rest = Array.from(graphemes.segment(word), s => s.segment);
            while (rest.length) {
                let fits = line ? 0 : 1, over = fits + 1;
                const fit = (count: number) => ctx.measureText(line + rest.slice(0, count).join('')).width <= width;
                while (over <= rest.length && fit(over)) {
                    fits = over;
                    over *= 2;
                }
                over = Math.min(over, rest.length + 1);
                while (over - fits > 1) {
                    const middle = (fits + over) >> 1;
                    if (fit(middle)) fits = middle;
                    else over = middle;
                }
                line += rest.slice(0, fits).join('');
                rest = rest.slice(fits);
                if (rest.length) {
                    out.push(line.trimEnd());
                    line = '';
                }
            }
        }
        // Keep a final word or emoji with its neighbor. Only move a word
        // across a soft wrap, never across the author's line breaks.
        line = line.trimEnd();
        if (balance && out.length > first && /^\S+$/u.test(line)) {
            const tail = out.at(-1)?.match(/^(\S.*\s\S+)\s+(\S+)$/u);
            if (tail && ctx.measureText(tail[2] + ' ' + line).width <= width) {
                out[out.length - 1] = tail[1];
                line = tail[2] + ' ' + line;
            }
        }
        out.push(line);
    }
    return out;
}

export function cut(ctx: SKRSContext2D, text: string, width: number, suffix = '…') {
    if (ctx.measureText(text).width <= width) return text;
    let part = '';
    for (const {segment} of graphemes.segment(text)) {
        if (ctx.measureText(part + segment + suffix).width > width) break;
        part += segment;
    }
    return part + suffix;
}

export type PhotoSize = 'small' | 'medium' | 'large' | 'card';
export interface CaptionOptions {
    theme?: keyof typeof colors;
    videoFrame?: boolean;
    allowExcerpt?: boolean;
    descriptions?: boolean;
    avatar?: (url: string) => Promise<Image | null>;
    photo?: (url: string, size: PhotoSize) => Promise<Image | null>;
    player?: (id: string) => Promise<LinkPlayer | null>;
}

// A linked YouTube video. X shows its site, title and a still below the text.
export interface LinkPlayer {
    title: string;
    thumbnail?: Image | null;
}

// A website's link card. X puts the title over a wide image, or beside a square one.
export interface SiteCard {
    title: string;
    domain: string;
    description?: string;
    image?: Image | null;
}

export interface PollCard {
    choices: { label: string; percentage: number }[];
    status: string;
}

export interface Caption<Photo = Image> {
    name: string;
    handle: string;
    avatar?: string;
    title?: string;
    text: string;
    quoted: boolean;
    translatedFrom?: string;
    note?: string;
    created?: number;
    verification?: Verification;
    engagement?: Engagement;
    photos?: { image: Photo; alt?: string }[];
    article?: { title: string; summary: string };
    hasVideo?: boolean;
    player?: LinkPlayer;
    site?: SiteCard;
    poll?: PollCard;
    // Link text as X shortens it, drawn in the link color.
    links?: string[];
    showMore?: boolean;
    // X names the account a quoted reply answers above its text.
    replyingTo?: string;
    innerQuote?: InnerQuote;
}

type InnerQuote = Caption & { thumbnail?: Image; mediaType?: string };

async function loadAvatar(url: string): Promise<Image | null> {
    const response = await fetch(url, { redirect: 'error', size: 512 * 1024, signal: AbortSignal.timeout(2400) });
    if (!response.ok || !/^image\/(png|jpeg|webp)\b/i.test(response.headers.get('content-type') || '')) return null;
    return loadImage(await response.buffer());
}

function getAvatar(options: CaptionOptions, avatar?: string) {
    return avatar && /^https:\/\/pbs\.twimg\.com\/profile_images\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(avatar)
        ? (options.avatar ?? loadAvatar)(avatar).catch(() => null) : null;
}

// The caller validates the original pbs.twimg.com media URL before loading.
// Use a bounded rendition for the preview, leaving the original URL for the link.
export async function loadPostPhoto(url: string, size: PhotoSize = 'large'): Promise<Image | null> {
    const src = new URL(url);
    // Website images only exist at the size named in their address.
    if (size !== 'card') src.searchParams.set('name', size);
    const response = await fetch(src.href, { redirect: 'error', size: 5 * 1024 * 1024, signal: AbortSignal.timeout(4000) });
    if (!response.ok || !/^image\/(png|jpeg|webp)\b/i.test(response.headers.get('content-type') || '')) return null;
    return loadImage(await response.buffer());
}

// FxTwitter supplies the video's address but not its title. The caller
// validates the video ID. A missing still leaves room for the play button.
export async function loadYouTube(id: string): Promise<LinkPlayer | null> {
    const get = (url: string, size: number) => fetch(url, { redirect: 'error', size, signal: AbortSignal.timeout(2400) });
    const still = async (name: string) => {
        const response = await get(`https://i.ytimg.com/vi/${id}/${name}.jpg`, 2 * 1024 * 1024);
        return response.ok ? loadImage(await response.buffer()) : null;
    };
    const details = async () => {
        const url = encodeURIComponent('https://www.youtube.com/watch?v=' + id);
        const response = await get('https://www.youtube.com/oembed?format=json&url=' + url, 64 * 1024);
        const title = response.ok ? (await response.json())?.title : '';
        return typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
    };
    const [title, thumbnail] = await Promise.all([
        details().catch(() => ''),
        // Older and low-resolution uploads don't have the largest still.
        still('maxresdefault').catch(() => null).then(image => image ?? still('mqdefault')).catch(() => null),
    ]);
    return title ? { title, thumbnail } : null;
}

// Discord scales the entire attachment to the message column. At a phone
// width of 350 (324 inside a player), these sizes give ~14–15px body text.
// Increasing the PNG resolution alone doesn't change the displayed size.
const timelineWidth = 598, compactWidth = 482, column = 64, rightPad = 16;
const captionPixels = 1024;
const postType = { size: 24, lead: 31 };
const videoType = { size: 27, lead: 34 };
// Discord fits the whole image into its preview, so a card's longer side sets
// the size of its lettering. At an estimated 350px preview height, this keeps
// 7.5px of body type.
const maxCardSide = 350 * postType.size / 7.5;
// Nobody can expand an image, so a long post shrinks to 6px before it loses
// any words. Opening the image still shows them at a comfortable size.
export const maxLongCardSide = 350 * postType.size / 6;
// Try narrower and wider cards at the same type.
const cardWidths = Array.from({ length: Math.floor((maxLongCardSide - 448) / 16) + 1 }, (_, i) => 448 + i * 16);
// Enough widths to find where to cut a long post, up to the widest card.
const sampleWidths = cardWidths.filter((_, i) => i % 6 === 0);
// The most body lines the largest card can hold. Longer cards switch to an excerpt.
const maxCardRows = Math.floor(maxLongCardSide / postType.lead) - 3;
// X's own desktop timeline: 15px type, with quoted text cut at five lines.
const xType = 15;
const xQuote = { width: 493, rows: 5 };
// Beside another post's photos, X shrinks a quoted photo to a square.
const xThumbWidth = 380, thumbSize = 124;
// The tallest photo in X's timeline is 510px beside a 518px column. Inside
// a quote, X also crops photos that are narrower than 3:4.
const photoCap = 510 / 518, quotePhotoRatio = .75;
// A standalone post with a crowded byline uses the stacked header of X's post page.
const postHeader = 54;
// Leave the author's paragraphs readable alongside a full-width article cover.
const articleType = { size: 28, lead: 32 };
const noteSize = 21, noteLead = 27, translationLead = 26;
const tileRadius = 16;

type Dimensions = {width: number; height: number};

function photoGrid<Photo extends Dimensions>(images: Photo[], available: number, thumbnail: boolean, tileGap = 5) {
    const first = images[0];
    const width = thumbnail ? Math.max(1, Math.round(Math.min(148, 112 * first.width / first.height))) : available;
    const tiles: { image: Photo; x: number; y: number; w: number; h: number }[] = [];
    let height = 0;

    // At a common height the widths are proportional to the source ratios.
    // Center very tall rows as a unit so only the small gutter separates tiles.
    function row(items: Photo[]) {
        const ratios = items.map(image => image.width / image.height);
        const total = ratios.reduce((sum, r) => sum + r, 0);
        const room = width - tileGap * (items.length - 1);
        const h = items.length === 1 ? room / total : Math.min(width, room / total);
        let x = (room - h * total) / 2;
        for (const [i, image] of items.entries()) {
            const w = h * ratios[i];
            tiles.push({ image, x, y: height, w, h });
            x += w + tileGap;
        }
        height += Math.max(1, Math.round(h));
    }
    if (images.length > 4) {
        // For equal rows, gallery height / width is roughly rows² / sum of
        // aspect ratios. Aim for a square gallery with 2–5 photos per row.
        const total = images.reduce((sum, image) => sum + image.width / image.height, 0);
        const rows = Math.min(Math.floor(images.length / 2),
            Math.max(Math.ceil(images.length / 5), 2, Math.round(Math.sqrt(total))));
        for (let i = 0; i < rows; i++) {
            if (i) height += tileGap;
            row(images.slice(Math.round(i * images.length / rows), Math.round((i + 1) * images.length / rows)));
        }
    } else if (images.length === 2 && images.every(image => image.width > 2 * image.height)) {
        // A pair of panoramas gets two rows in the same card.
        row([first]);
        height += tileGap;
        row([images[1]]);
    } else if (images.length === 4 || (images.length === 3 && first.width > first.height)) {
        row(images.slice(0, -2));
        height += tileGap;
        row(images.slice(-2));
    } else if (images.length) {
        row(images);
    }
    return { tiles, width, height, scale: 1 };
}

// One photo keeps X's height limit. Quotes center a narrow photo.
function singlePhoto<Photo extends Dimensions>(image: Photo, available: number, cap: number, quoted: boolean) {
    const ratio = Math.max(image.width / image.height, quoted ? quotePhotoRatio : 0);
    const w = Math.max(1, Math.min(available, cap * ratio)), h = Math.max(1, Math.round(w / ratio));
    return { tiles: [{ image, x: quoted ? (available - w) / 2 : 0, y: 0, w, h }], width: available, height: h, scale: 1 };
}

// Cut quoted text where X does, then wrap what remains at the card's own size.
function xQuoteText(ctx: SKRSContext2D, text: string, { width, rows: limit } = xQuote) {
    ctx.save();
    ctx.font = font(xType);
    ctx.letterSpacing = '0.11px';
    const kept: string[] = [];
    let used = 0;
    const paragraphs = text.split('\n');
    for (const [i, paragraph] of paragraphs.entries()) {
        const rows = paragraph ? lines(ctx, paragraph, width, undefined, false) : [''];
        const room = limit - used;
        if (rows.length < room || (rows.length === room && i === paragraphs.length - 1)) {
            kept.push(paragraph);
            used += rows.length;
            continue;
        }
        let end = 0;
        for (const row of rows.slice(0, room)) end = paragraph.indexOf(row, end) + row.length;
        kept.push(paragraph.slice(0, end) + '…');
        break;
    }
    ctx.restore();
    return kept.join('\n');
}

// The part of a quoted post's text that its card will show.
export function quotedText(text: string, reply = false, thumbnail = false) {
    return xQuoteText(createCanvas(1, 1).getContext('2d'), text, quoteLimit(reply, thumbnail));
}

function quoteLimit(reply: boolean, thumbnail: boolean) {
    return { width: thumbnail ? xThumbWidth : xQuote.width, rows: xQuote.rows - (reply ? 1 : 0) };
}

function excerpt(ctx: SKRSContext2D, text: string, width: number, limit: number, indents?: number[], balance = true) {
    const rows = lines(ctx, text, width, indents, balance);
    if (rows.length <= limit) return rows;
    rows.length = limit;
    while (rows.length && !rows.at(-1)) rows.pop();
    if (!rows.length) return ['…'];
    // Prefer a complete thought when the last visible row starts another sentence.
    const last = rows[rows.length - 1];
    const sentence = balance && last.match(/^(.+[.!?。！？]["”']?)\s+\S/u);
    const available = width - (indents?.[rows.length - 1] ?? 0);
    let end = sentence ? sentence[1] + ' ' : last;
    // Keep a whole word before the ellipsis when a wrapped row is full.
    if (ctx.measureText(end + '…').width > available) end = end.replace(/\s+\S+$/u, '');
    rows[rows.length - 1] = cut(ctx, end + '…', available);
    return rows;
}

function noteHeight(note: string[]) {
    return note.length ? 70 + note.length * noteLead : 0;
}

const playRadius = 11, playGap = 10, menuWidth = 28;

function fittedSize(size: number, width: number, available: number) {
    return width <= available ? size : Math.max(15, Math.floor(2 * size * available / width) / 2);
}

function splitName(ctx: SKRSContext2D, label: string, width: number) {
    // Prefer a word break. A single long word can still need space from
    // both lines, so fall back to the last complete grapheme that fits.
    const first = cut(ctx, label, width, '');
    const space = first.lastIndexOf(' ');
    if (space > 0 && label[first.length] !== ' ') {
        const rest = label.slice(space + 1);
        if (ctx.measureText(rest).width <= width) return [first.slice(0, space).trimEnd(), rest];
    }
    return [first.trimEnd(), cut(ctx, label.slice(first.length).trimStart(), width)];
}

// Measure the actual fonts and controls before laying out the body. A name
// with flags or wide glyphs can need much more room than its length suggests.
function bylineLayout(ctx: SKRSContext2D, part: Caption<unknown>, x: number, right: number,
    {standalone = false, video = false, menu = !part.quoted} = {}) {
    const { name, handle, verification } = part;
    const label = name || (handle ? '@' + handle : 'X post');
    const user = name && handle ? '@' + handle : '';
    const date = timelineDate(part.created);
    const suffix = date ? ' · ' + date : '';
    const badgeWidth = verification?.verified === true ? 25 : 0;
    const width = right - x - (menu ? menuWidth : 0) - (video ? playGap + 2 * playRadius : 0);
    const gap = user ? 6 : 0;
    const metaSize = 21;
    ctx.font = font(metaSize);
    const metaWidth = ctx.measureText(user + suffix).width;
    const size = 23;
    ctx.font = font(size, true);
    const nameWidth = ctx.measureText(label).width;
    const crowded = metaWidth > 0 && nameWidth + badgeWidth + gap + metaWidth > width;
    // The post view moves the date below the body and adds a second menu
    // icon. Replies, quotes and media keep the date beside the handle.
    const post = !part.quoted && standalone && crowded;
    const stacked = post || crowded;
    const available = width - badgeWidth - (post ? menuWidth : 0) - (stacked ? 0 : gap + metaWidth);
    const maxSize = post ? Math.min(20, size) : size;
    let nameSize = Math.min(maxSize, fittedSize(size, nameWidth, available));
    ctx.font = font(nameSize, true);
    let names = [label];
    if (ctx.measureText(label).width > available) {
        // After a word break, size both lines to the wider one.
        names = splitName(ctx, label, available);
        ctx.font = font(maxSize, true);
        const widest = Math.max(...names.map(line => ctx.measureText(line).width));
        nameSize = fittedSize(maxSize, widest, available);
    }
    const nameFont = font(nameSize, true);
    ctx.font = nameFont;
    const end = x + ctx.measureText(names[names.length - 1]).width;
    const badgeX = badgeWidth ? end + 4 : undefined;

    const metaX = stacked ? x : end + badgeWidth + gap;
    const stamp = post ? '' : stacked && !user ? date : suffix;
    ctx.font = font(metaSize);
    const metadataSize = fittedSize(metaSize, ctx.measureText(user + stamp).width, width);
    const metadataFont = font(Math.min(Math.max(15, nameSize - 2), metadataSize));
    ctx.font = metadataFont;
    const metadata = cut(ctx, user, width - ctx.measureText(stamp).width) + stamp;
    const lineHeight = Math.max(20, Math.ceil(nameSize) + 1);
    const extraHeight = (names.length - 1 + (stacked && metadata ? 1 : 0)) * lineHeight;
    const after = stacked ? end + badgeWidth : metaX + metaWidth;
    const playX = video ? after + playGap + playRadius : undefined;
    return { x, names, nameFont, badgeX, metadata, metadataFont, metaX, lineHeight, extraHeight, post, menu, playX };
}

// Measure the same two-line excerpt inside a timeline card or below
// selectable Discord text. Keep the regular body size even with a still.
function innerLayout(ctx: SKRSContext2D, part: InnerQuote, left: number, right: number) {
    const inset = left + 14, avatarSize = 24;
    const byline = bylineLayout(ctx, part, inset + 28, right);
    const translation = part.translatedFrom ? 'Translated from ' + part.translatedFrom : '';
    const start = 33 + byline.extraHeight + (translation ? translationLead : 0);
    const textX = inset + (part.thumbnail ? 74 : 0);
    const fallback = part.mediaType === 'video' ? 'Video' : part.mediaType === 'gif' ? 'GIF' : 'Photo';
    ctx.font = font(postType.size);
    const text = xQuoteText(ctx, part.text.slice(0, 4096).replace(/\n+/g, ' '), { width: part.thumbnail ? 406 : 478, rows: 2 }) || fallback;
    const body = lines(ctx, text, right - textX, undefined, false);
    const height = start + Math.max(part.thumbnail ? 64 : 0, body.length * postType.lead) + 4;
    const alt = ['Quoting ' + [part.name, part.handle && '@' + part.handle].filter(Boolean).join(' '),
        translation, ...body].filter(Boolean).join('\n');
    return {part, left, inset, right, avatarSize, top: 0, fullWidth: false, byline, translation, start, body, textX, height, alt};
}

const articlePad = 14;
function articleLayout(ctx: SKRSContext2D, article: NonNullable<Caption['article']>, width: number) {
    const heading = font(27, true), body = font(23);
    const room = width - 2 * articlePad;
    ctx.font = heading;
    const title = excerpt(ctx, article.title.slice(0, 512), room, 3, undefined, false);
    ctx.font = body;
    const summary = excerpt(ctx, article.summary, room, 3, undefined, false);
    const rows = [
        ...title.map((text, i) => ({ text, font: heading, y: 10 + 25 + i * 32 })),
        ...summary.map((text, i) => ({ text, font: body, y: 10 + title.length * 32 + 6 + 21 + i * 28 })),
    ];
    return { title, summary, rows, height: 10 + title.length * 32 + (summary.length ? 6 + summary.length * 28 : 0) + 12 };
}

const playerHeight = 120;
function playerLayout(ctx: SKRSContext2D, player: LinkPlayer, width: number) {
    const textX = playerHeight + 16;
    ctx.font = font(22);
    return { ...player, width, textX, rows: excerpt(ctx, player.title.slice(0, 512), width - textX - 14, 3) };
}

const siteHeight = 140;
function siteLayout(ctx: SKRSContext2D, site: SiteCard, width: number) {
    const { image } = site;
    const large = !!image?.width && !!image.height && image.width >= image.height * 1.5;
    if (large) {
        ctx.font = font(20);
        const imageHeight = Math.round(width * image.height / image.width);
        return { ...site, large, width, imageHeight, height: imageHeight + 30, title: cut(ctx, site.title, width - 44), rows: [] };
    }
    const room = width - siteHeight - 28;
    ctx.font = font(22);
    const title = cut(ctx, site.title, room);
    ctx.font = font(20);
    return { ...site, large, width, imageHeight: 0, height: siteHeight, title,
        rows: site.description ? excerpt(ctx, site.description.replace(/\s+/g, ' '), room, 2, undefined, false) : [] };
}

const pollRow = 46;
type LayoutOptions = CaptionOptions & {
    articleCard?: boolean; videoByline?: boolean; standalone?: boolean; width?: number;
};

function layout<Photo extends Dimensions>(ctx: SKRSContext2D, part: Caption<Photo>, options: LayoutOptions,
    thumbnail: boolean, beforeQuote: boolean, fullWidth: boolean, maxRows?: number) {
    const timeline = options.theme === 'dark';
    const { quoted } = part;
    const width = options.width ?? (timeline ? timelineWidth : compactWidth);
    const left = column;
    const inset = timeline ? (quoted ? left + 13 : left) : (quoted ? 12 : 5);
    const edge = width - (timeline ? rightPad + (quoted ? 13 : 0) : inset);
    const byline = timeline ? bylineLayout(ctx, part, quoted ? inset + 28 : column, edge,
        {standalone: options.standalone, video: options.videoByline}) : undefined;
    const photos = part.photos ?? [];
    // A quoted photo reaches the edges of its card. A lone photo follows X's
    // size limits, while a set keeps every photo visible.
    const single = timeline && photos.length === 1 && !thumbnail && !part.article;
    const flush = single && quoted;
    const leftThumb = timeline && quoted && thumbnail;
    const grid = leftThumb
        ? { tiles: [{ image: photos[0].image, x: 0, y: 0, w: thumbSize, h: thumbSize }], width: thumbSize, height: thumbSize, scale: 1 }
        : single ? singlePhoto(photos[0].image, flush ? width - left - rightPad - 2 : edge - inset, (width - column - rightPad) * photoCap, quoted)
        : photoGrid(photos.map(p => p.image), edge - inset, thumbnail);
    const textRight = edge - (thumbnail && !leftThumb ? grid.width + 12 : 0);
    const type = options.articleCard ? articleType : options.videoFrame ? videoType : postType;
    const size = timeline ? type.size : (quoted ? 14 : 15);
    const lead = timeline ? type.lead : size + 4;
    const avatarSize = timeline ? (quoted ? 24 : 40) : (quoted ? 21 : 26);
    const top = timeline ? (options.articleCard ? 10 : 13) : (quoted ? 10 : 4);
    const textX = fullWidth || byline?.post ? 16 : inset + (leftThumb ? thumbSize + 14 : 0);
    ctx.font = font(size, true);
    const headline = lines(ctx, part.title ?? '', textRight - textX);
    ctx.font = font(size);
    // Match Chirp's average text advance with the server's sans-serif font.
    ctx.letterSpacing = timeline ? '0.18px' : '0px';
    const source = timeline && quoted ? xQuoteText(ctx, part.text, quoteLimit(!!part.replyingTo, thumbnail)) : part.text;
    const text = maxRows ? source.replace(/\n{2,}/g, ' ') : source;
    const body = maxRows ? excerpt(ctx, text, textRight - textX, maxRows, undefined, !timeline)
        : lines(ctx, text, textRight - textX, undefined, !timeline);
    ctx.letterSpacing = '0px';
    const rowHeight = (line: string) => line || timeline ? lead : Math.ceil(lead / 2);
    const rows = [...headline, ...body];
    const gap = headline.length && body.length ? 4 : 0;
    const translation = part.translatedFrom ? 'Translated from ' + part.translatedFrom : '';
    const linesHeight = (quoted ? 33 : 29) + (byline?.extraHeight ?? 0);
    const header = Math.max(linesHeight, byline?.post ? postHeader : fullWidth ? avatarSize + 8 : 0);
    const reply = timeline && quoted && part.replyingTo ? 'Replying to @' + part.replyingTo : '';
    const start = timeline ? top + header + (translation ? translationLead : 0) + (reply ? lead : 0)
        : top + avatarSize + (rows.length ? 6 : 0);
    const bottom = start + rows.reduce((sum, line) => sum + rowHeight(line), 0) + gap
        + (part.showMore ? lead : 0);
    const textEnd = Math.max(top + avatarSize, bottom);
    const timeBelow = byline?.post && part.engagement && !beforeQuote && !part.note && (part.created || part.engagement.views != null);
    const padding = timeBelow ? 0 : flush && !part.innerQuote && !part.note ? 1 : top;
    const contentHeight = thumbnail ? Math.max(textEnd, start + grid.height) + top
        : textEnd + (grid.height ? 12 + grid.height : 0) + padding;
    ctx.font = font(noteSize);
    const note = lines(ctx, part.note ?? '', edge - textX - (timeline ? 28 : 0), undefined, false);
    const inner = part.innerQuote && innerLayout(ctx, part.innerQuote, inset, edge);
    const article = part.article && articleLayout(ctx, part.article, edge - inset);
    const player = part.player && playerLayout(ctx, part.player, edge - inset);
    const site = part.site && siteLayout(ctx, part.site, edge - inset);
    const attached = player ? playerHeight : site ? site.height : part.poll ? part.poll.choices.length * pollRow + 30 : 0;
    const height = contentHeight + (article?.height ?? 0) + noteHeight(note) + (inner ? inner.height + 8 : 0)
        + (attached ? 12 + attached : 0);
    const photoY = leftThumb ? start : thumbnail ? Math.round((start + contentHeight - top - grid.height) / 2) : textEnd + 12;
    const photoX = leftThumb ? inset : thumbnail ? edge - grid.width : flush ? left + 1 : inset;
    const author = [part.name, part.handle && '@' + part.handle].filter(Boolean).join(' ') || 'X post';
    const labels = photos.map((p, i) => p.alt || (photos.length === 1 ? 'Photo' : 'Photo ' + (i + 1)));
    const attribution = (quoted ? 'Quoting ' : '') + author;
    const alt = [attribution, part.hasVideo && 'Video', translation, reply, part.title, maxRows ? body.join('\n') : source, part.showMore && 'Show more',
        ...(article ? ['X Article', photos[0]?.alt, article.title.join(' '), article.summary.join(' ')] : labels),
        player && 'youtube.com\n' + player.title, part.site && part.site.domain + '\n' + part.site.title,
        part.poll?.choices.map(o => o.label + ' ' + o.percentage + '%').join('\n'), inner?.alt].filter(Boolean).join('\n');
    return { part, alt, note, inner, article, player, site, flush, lead, reply, playerY: textEnd + 12, translation, inset, size, avatarSize, top, headline, body, rowHeight, gap, start, height, width,
        left, right: edge, timeline, byline, grid, photoX, photoY, thumbnail, textX, fullWidth };
}

const descriptionLimit = 1024;
type RenderBlock = ReturnType<typeof layout<Image>>;

function useQuoteThumbnail(part: Caption<Dimensions>, nested?: Caption<Dimensions>) {
    return !nested?.article && !!part.photos?.length && !!nested?.photos?.length && !!nested.text;
}

// A square card gets the most out of Discord's preview. Keep the usual width
// unless the card is taller than that, then use the width with the largest type.
function fitCard<Photo extends Dimensions>(render: (width: number) => ReturnType<typeof layout<Photo>>[], extra: number, widths = cardWidths) {
    const side = (blocks: ReturnType<typeof render>) => Math.max(blocks[0].width, blocks.reduce((sum, b) => sum + b.height, extra));
    let best = render(timelineWidth), size = side(best);
    const bylines = best.map(b => b.byline?.extraHeight ?? 0);
    if (size > timelineWidth) for (const width of widths) {
        // A card is never smaller than its own width.
        if (width >= size) break;
        const blocks = render(width), next = side(blocks);
        // Don't push a handle onto its own row to make the card narrower.
        const stacked = blocks.some((b, i) => (b.byline?.extraHeight ?? 0) > bylines[i]);
        if (next < size && !stacked) {
            best = blocks;
            size = next;
        }
    }
    return { blocks: best, size };
}

type Section = { caption: Caption; media: Partial<Dimensions>[] };

// Missing CDN dimensions can be checked again after decoding the image.
export function needsNativePhotoText(sections: Section[], decoded?: {image: Dimensions}[][], limit = maxCardSide) {
    if (!sections.some(({caption: c}) => c.text || c.title || c.article || c.note)) return false;
    const size = cardSize(sections, decoded);
    return size === null ? null : size > limit;
}

export function fitsInCard(sections: Section[], limit = maxCardSide, sample = false) {
    const size = cardSize(sections, undefined, sample ? sampleWidths : cardWidths);
    return size !== null && size <= limit;
}

// The longer side of the finished card, or null if a photo's dimensions are missing.
function cardSize(sections: Section[], decoded?: {image: Dimensions}[][], widths?: number[]) {
    const parts: Caption<Dimensions>[] = [];
    for (const [i, {caption, media}] of sections.entries()) {
        if (caption.text.length > 4096) return Infinity;
        const photos = [];
        for (const [j, item] of media.entries()) {
            const {width, height} = decoded?.[i][j].image ?? item;
            if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null;
            photos.push({image: {width, height}});
        }
        parts.push({...caption, photos});
    }
    // Measure the same wrapping, grid rows and quoted thumbnail as the PNG.
    const ctx = createCanvas(1, 1).getContext('2d');
    const thumbnail = useQuoteThumbnail(parts[0], parts[1]);
    const articleCard = parts.some(p => p.article);
    return fitCard(width => parts.map(part => layout(ctx, part, {theme:'dark', articleCard, width},
        part.quoted && thumbnail, !!parts[1] && !part.quoted, false)),
        (parts[0].engagement ? 32 : 0) + (parts[1] ? 12 : 0), widths).size;
}

// Reserve the text first. Let short galleries use their natural height
// and share the remaining space between the taller ones.
function fitPhotos(blocks: RenderBlock[], height: number, limit: number) {
    if (height <= limit) return height;
    const photos = blocks.filter(b => !b.thumbnail && b.grid.height).sort((a, b) => a.grid.height - b.grid.height);
    let room = limit - height + photos.reduce((sum, b) => sum + b.grid.height, 0);
    if (room < 64 * photos.length) return height;
    for (const [i, block] of photos.entries()) {
        const { grid } = block;
        const fitted = Math.min(grid.height, Math.floor(room / (photos.length - i)));
        room -= fitted;
        const delta = grid.height - fitted;
        grid.scale = fitted / grid.height;
        block.height -= delta;
        height -= delta;
    }
    return height;
}

function drawPhotos(ctx: SKRSContext2D, block: Pick<RenderBlock, 'grid' | 'photoX' | 'photoY'> & { flush?: boolean; article?: unknown }, border: string) {
    const { tiles, width, height, scale } = block.grid;
    ctx.save();
    ctx.translate(block.photoX + width * (1 - scale) / 2, block.photoY);
    ctx.scale(scale, scale);
    ctx.imageSmoothingQuality = 'high';
    for (const { image, x, y, w, h } of tiles) {
        ctx.save();
        ctx.beginPath();
        // The rounded edge of a quote already frames its photo.
        ctx.roundRect(x, y, w, h, block.flush ? 0 : block.article ? [tileRadius, tileRadius, 0, 0] : tileRadius);
        ctx.clip();
        const cover = Math.max(w / image.width, h / image.height);
        ctx.drawImage(image, (image.width - w / cover) / 2, (image.height - h / cover) / 2, w / cover, h / cover, x, y, w, h);
        if (!block.flush) {
            ctx.strokeStyle = border;
            ctx.lineWidth = 2;
            ctx.stroke();
        }
        ctx.restore();
    }
    ctx.restore();
}

function drawArticle(ctx: SKRSContext2D, block: RenderBlock, c: typeof colors.dark) {
    const { article, photoX: x, photoY, grid } = block;
    if (!article) return;
    const bottom = grid.height ? photoY + grid.height * grid.scale : photoY - 12;
    ctx.save();
    ctx.letterSpacing = '0px';
    if (grid.height >= 48) {
        ctx.fillStyle = 'rgba(0,0,0,.82)';
        ctx.beginPath();
        ctx.roundRect(x + 10, bottom - 39, 99, 29, 6);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = font(19, true);
        ctx.fillText('Article', x + 41, bottom - 18);
        ctx.save();
        ctx.translate(x + 18, bottom - 33);
        ctx.scale(.72, .72);
        ctx.fill(mark);
        ctx.restore();
    }
    ctx.fillStyle = c.ink;
    for (const row of article.rows) {
        ctx.font = row.font;
        ctx.fillText(row.text, x + articlePad, bottom + row.y);
    }
    // One frame around the cover, headline and summary.
    ctx.beginPath();
    ctx.roundRect(x + .5, photoY + .5, grid.width - 1, bottom - photoY + article.height - 1, 16);
    ctx.strokeStyle = c.edge;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
}

function drawPlayer(ctx: SKRSContext2D, block: RenderBlock, c: typeof colors.dark) {
    const { player, inset, playerY } = block;
    if (!player) return;
    const { width, textX, rows, thumbnail } = player;
    const size = playerHeight, center = size / 2;
    ctx.save();
    ctx.translate(inset, playerY);
    ctx.letterSpacing = '0px';
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, width, size, 16);
    ctx.clip();
    ctx.fillStyle = c.edge;
    ctx.fillRect(0, 0, size, size);
    if (thumbnail?.width && thumbnail.height) {
        const crop = Math.min(thumbnail.width, thumbnail.height);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(thumbnail, (thumbnail.width - crop) / 2, (thumbnail.height - crop) / 2, crop, crop, 0, 0, size, size);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(center, center, 24, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,.65)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(center - 7, center - 12);
    ctx.lineTo(center + 13, center);
    ctx.lineTo(center - 7, center + 12);
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.fillStyle = c.edge;
    ctx.fillRect(size, 0, 1, size);
    ctx.beginPath();
    ctx.roundRect(.5, .5, width - 1, size - 1, 16);
    ctx.strokeStyle = c.edge;
    ctx.lineWidth = 1;
    ctx.stroke();
    const top = (size - 25 - rows.length * 27) / 2;
    ctx.fillStyle = c.quiet;
    ctx.font = font(19);
    ctx.fillText('youtube.com', textX, top + 18);
    ctx.fillStyle = c.ink;
    ctx.font = font(22);
    rows.forEach((row, i) => ctx.fillText(row, textX, top + 25 + 21 + i * 27));
    ctx.restore();
}

function drawSite(ctx: SKRSContext2D, block: RenderBlock, c: typeof colors.dark) {
    const { site, inset, playerY } = block;
    if (!site) return;
    const { image, large, width, title, rows, domain } = site;
    const height = large ? site.imageHeight : siteHeight;
    ctx.save();
    ctx.translate(inset, playerY);
    ctx.letterSpacing = '0px';
    ctx.imageSmoothingQuality = 'high';
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, 16);
    ctx.clip();
    if (large && image) {
        ctx.drawImage(image, 0, 0, width, height);
        if (title) {
            ctx.font = font(20);
            ctx.fillStyle = 'rgba(0,0,0,.77)';
            ctx.beginPath();
            ctx.roundRect(12, height - 42, ctx.measureText(title).width + 16, 30, 4);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.fillText(title, 20, height - 20);
        }
    } else {
        ctx.fillStyle = c.edge;
        ctx.fillRect(0, 0, siteHeight, siteHeight);
        if (image?.width && image.height) {
            const crop = Math.min(image.width, image.height);
            ctx.drawImage(image, (image.width - crop) / 2, (image.height - crop) / 2, crop, crop, 0, 0, siteHeight, siteHeight);
        }
        ctx.fillRect(siteHeight, 0, 1, siteHeight);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(.5, .5, width - 1, height - 1, 16);
    ctx.strokeStyle = c.edge;
    ctx.stroke();
    ctx.fillStyle = c.quiet;
    ctx.font = font(20);
    if (large) ctx.fillText('From ' + domain, 0, height + 24);
    else {
        const x = siteHeight + 14;
        let y = (siteHeight - 28 * (2 + rows.length)) / 2 + 21;
        ctx.fillText(domain, x, y);
        rows.forEach((row, i) => ctx.fillText(row, x, y + 28 * (i + 2)));
        ctx.fillStyle = c.ink;
        ctx.font = font(22);
        ctx.fillText(title, x, y += 28);
    }
    ctx.restore();
}

function drawPoll(ctx: SKRSContext2D, block: RenderBlock, c: typeof colors.dark) {
    const { inset, right, playerY } = block, { poll } = block.part;
    if (!poll) return;
    const width = right - inset;
    const top = Math.max(...poll.choices.map(o => o.percentage));
    ctx.save();
    ctx.translate(inset, playerY);
    ctx.letterSpacing = '0px';
    for (const [i, { label, percentage }] of poll.choices.entries()) {
        const y = i * pollRow, leads = percentage === top && top > 0;
        ctx.fillStyle = leads ? c.accent : c.edge;
        ctx.beginPath();
        ctx.roundRect(0, y, Math.max(8, width * percentage / 100), pollRow - 6, 6);
        ctx.fill();
        ctx.fillStyle = leads ? '#fff' : c.body;
        ctx.font = font(postType.size - 2, leads);
        const share = percentage + '%', shareWidth = ctx.measureText(share).width;
        ctx.fillText(cut(ctx, label, width - shareWidth - 40), 12, y + 28);
        ctx.fillStyle = c.body;
        ctx.fillText(share, width - shareWidth - 4, y + 28);
    }
    ctx.fillStyle = c.quiet;
    ctx.font = font(20);
    ctx.fillText(poll.status, 0, poll.choices.length * pollRow + 22);
    ctx.restore();
}

// Keep the gallery separate from the selectable caption. Reuse the card's
// uncropped rows, but spend the entire image resolution on the photos.
export async function renderTweetAlbum(photos: NonNullable<Caption['photos']>, maxBytes: number) {
    const grid = photoGrid(photos.map(p => p.image), 1024, false, 2);
    const scale = Math.min(4096 / Math.max(grid.width, grid.height),
        Math.max(1, ...grid.tiles.map(tile => tile.image.width / tile.w)));
    const canvas = createCanvas(Math.ceil(grid.width * scale), Math.ceil(grid.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = videoColors.paper;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    // Screenshots can have text in their corners, so leave them square here.
    drawPhotos(ctx, {grid, photoX: 0, photoY: 0, flush: true}, videoColors.edge);
    const buffer = await canvas.encode('jpeg', 93);
    if (buffer.length > maxBytes) return null;
    const alt = photos.map((p, i) => p.alt || 'Photo ' + (i + 1)).join('\n');
    return {buffer, alt};
}

const translationIcon = new Path2D('M1 3.5h8M5 1v2.5M7.5 3.5Q6.5 8 1 11M2.5 5.5Q4 8 6.5 9.5M7 14l3.5-8 3.5 8M8.2 11.3h4.6');
const playIcon = new Path2D('M-3.5 -6 L6 0 L-3.5 6 Z');

function timelineByline(ctx: SKRSContext2D, block: RenderBlock | ReturnType<typeof innerLayout>,
    c: typeof colors.dark) {
    const { part, byline, right, top, fullWidth } = block;
    if (!byline) return;
    const { x, names, nameFont, badgeX, metadata, metadataFont, metaX, lineHeight, extraHeight, post, menu, playX } = byline;
    const center = top + (extraHeight ? lineHeight / 2 : fullWidth ? block.avatarSize / 2 : 13);
    const lastCenter = center + (names.length - 1) * lineHeight;
    const baseline = center + 7;
    ctx.font = nameFont;
    ctx.fillStyle = c.ink;
    names.forEach((name, i) => ctx.fillText(name, x, baseline + i * lineHeight));
    if (badgeX != null) badge(ctx, badgeX, lastCenter, part.verification?.type);
    if (post) drawPostMenu(ctx, right, center, c.ink);
    ctx.font = metadataFont;
    ctx.fillStyle = c.quiet;
    ctx.fillText(metadata, metaX, baseline + extraHeight);
    if (playX != null) {
        ctx.save();
        ctx.translate(playX, lastCenter);
        ctx.beginPath();
        ctx.arc(0, 0, playRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = c.paper;
        ctx.fill(playIcon);
        ctx.restore();
    }
    if (block.translation) {
        ctx.save();
        const left = block.textX;
        // A quoted reply names the account it answers between this label and its text.
        const replyRow = 'reply' in block && block.reply ? block.lead : 0;
        ctx.translate(left, block.start - replyRow - translationLead + 3);
        ctx.strokeStyle = c.quiet;
        ctx.lineWidth = 1.35;
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.stroke(translationIcon);
        ctx.font = font(20);
        ctx.fillText(cut(ctx, block.translation, right - left - 21), 21, 14);
        ctx.restore();
    }
    if (menu) {
        for (const offset of [4, 9.5, 15]) {
            ctx.beginPath();
            ctx.arc(right - offset, center, 1.55, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

function drawAvatar(ctx: SKRSContext2D, part: Caption, avatar: Image | null, c: typeof colors.discord,
    timeline: boolean, avatarX: number, top: number, avatarSize: number) {
    const {name, handle} = part;
    const r = avatarSize / 2;
    const center = top + r;
    ctx.save();
    ctx.beginPath();
    const organization = timeline && part.verification?.verified && ['business', 'organization'].includes(part.verification.type ?? '');
    if (organization) ctx.roundRect(avatarX, top, avatarSize, avatarSize, avatarSize / 8);
    else ctx.arc(avatarX + r, center, r, 0, Math.PI * 2);
    ctx.clip();
    if (avatar?.width && avatar.height) {
        const crop = Math.min(avatar.width, avatar.height);
        ctx.drawImage(avatar, (avatar.width-crop)/2, (avatar.height-crop)/2, crop, crop, avatarX, top, avatarSize, avatarSize);
    } else {
        ctx.fillStyle = c.edge;
        ctx.fillRect(avatarX, top, avatarSize, avatarSize);
        ctx.fillStyle = c.ink;
        ctx.font = font(12, true);
        ctx.textAlign = 'center';
        const [initial] = graphemes.segment(name || handle || 'X');
        ctx.fillText(initial.segment, avatarX + r, center + 4);
    }
    ctx.restore();
}

function drawNote(ctx: SKRSContext2D, note: string[], inset: number, right: number, y: number, c: typeof colors.discord) {
    if (!note.length) return;
    ctx.letterSpacing = '0px';
    const height = 58 + note.length * noteLead;
    ctx.beginPath();
    ctx.roundRect(inset + .5, y + .5, right - inset - 1, height - 1, 16);
    ctx.strokeStyle = c.edge;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = c.edge;
    ctx.fillRect(inset, y + 42, right - inset, 1);
    ctx.fillStyle = c.body;
    // The three people beside X's heading.
    for (const [x, size] of [[20, .8], [40, .8], [30, 1]] as const) {
        ctx.beginPath();
        ctx.arc(inset + x, y + 17, 4 * size, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.roundRect(inset + x - 6 * size, y + 23, 12 * size, 8 * size, [5, 5, 1, 1]);
        ctx.fill();
    }
    ctx.font = font(noteSize, true);
    ctx.fillText('Readers added context', inset + 54, y + 29);
    ctx.font = font(noteSize);
    note.forEach((line, i) => ctx.fillText(line, inset + 14, y + 68 + noteLead * i));
}

function drawInnerQuote(ctx: SKRSContext2D, inner: ReturnType<typeof innerLayout>, avatar: Image | null, c: typeof colors.dark) {
    const { part, left, inset, start, textX, body, height } = inner;
    ctx.letterSpacing = '0px';
    ctx.fillStyle = c.edge;
    ctx.fillRect(left, 0, 3, height);
    drawAvatar(ctx, part, avatar, c, true, inset, 1, inner.avatarSize);
    timelineByline(ctx, inner, c);
    const thumb = part.thumbnail;
    if (thumb?.width && thumb.height) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(inset, start, 64, 64, 8);
        ctx.clip();
        const size = Math.min(thumb.width, thumb.height);
        ctx.drawImage(thumb, (thumb.width-size)/2, (thumb.height-size)/2, size, size, inset, start, 64, 64);
        ctx.restore();
    }
    ctx.fillStyle = c.body;
    ctx.font = font(postType.size);
    body.forEach((line, i) => ctx.fillText(line, textX, start + postType.size + i * postType.lead));
}

export async function renderMediaQuote(part: InnerQuote, options: CaptionOptions) {
    const inner = innerLayout(createCanvas(1, 1).getContext('2d'), part, 4, timelineWidth - 4);
    const scale = captionPixels / timelineWidth;
    const canvas = createCanvas(captionPixels, Math.ceil(inner.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = videoColors.paper;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    drawInnerQuote(ctx, inner, await getAvatar(options, part.avatar), videoColors);
    return {buffer: await canvas.encode('png'), alt: inner.alt};
}

function draw(ctx: SKRSContext2D, block: RenderBlock, [avatar, innerAvatar]: (Image | null)[],
    c: typeof colors.discord) {
    const { part, inset, size, avatarSize, top, headline, body, rowHeight, gap, start, height, width, timeline } = block;
    const { quoted, name, handle } = part;
    if (quoted && timeline) {
        ctx.beginPath();
        ctx.roundRect(block.left + .5, .5, width - block.left - rightPad - 1, height - 1, 16);
        ctx.strokeStyle = c.edge;
        ctx.stroke();
    } else if (quoted) {
        ctx.beginPath();
        ctx.roundRect(0, 0, width, height, 10);
        ctx.fillStyle = c.quote;
        ctx.fill();
    }
    const avatarX = timeline && !quoted ? 16 : inset;
    const center = top + avatarSize / 2;
    drawAvatar(ctx, part, avatar, c, timeline, avatarX, top, avatarSize);

    if (timeline) {
        timelineByline(ctx, block, c);
    } else {
        const x = inset + avatarSize + 7;
        const right = width - inset - (quoted ? 0 : 26);
        const label = name || (handle ? '@' + handle : 'X post');
        ctx.font = font(quoted ? 13.5 : 14.5, true);
        const display = cut(ctx, label, right - x - (name && handle ? 125 : 0));
        ctx.fillStyle = c.ink;
        ctx.fillText(display, x, center + 5);
        if (name && handle) {
            const next = x + ctx.measureText(display).width + 6;
            ctx.fillStyle = c === colors.discord ? '#b5b8c1' : c.quiet;
            ctx.font = font(13);
            ctx.fillText(cut(ctx, '@' + handle, right - next), next, center + 5);
        }
        if (!quoted) {
            ctx.save();
            ctx.translate(width - inset - 16, center - 8);
            ctx.scale(2/3, 2/3);
            ctx.fillStyle = c.ink;
            ctx.fill(mark);
            ctx.restore();
        }
    }
    let y = start + size;
    if (block.reply) {
        const label = 'Replying to ';
        ctx.letterSpacing = '0px';
        ctx.font = font(size - 2);
        ctx.fillStyle = c.quiet;
        ctx.fillText(label, inset, y - block.lead);
        ctx.fillStyle = c.accent;
        const x = inset + ctx.measureText(label).width;
        ctx.fillText(cut(ctx, block.reply.slice(label.length), block.right - x), x, y - block.lead);
    }
    ctx.fillStyle = quoted ? c.body : c.ink;
    for (const rows of [headline, body]) {
        ctx.font = font(size, rows === headline);
        ctx.letterSpacing = timeline && rows === body ? '0.18px' : '0px';
        for (const line of rows) {
            const left = block.textX;
            if (timeline && (/[@#$]/.test(line) || part.links?.some(link => line.includes(link)))) {
                let x = left;
                for (const token of line.split(/((?<![\w@#$])(?:@\w{1,30}\b|#[\p{L}\p{N}_]+|\$[A-Za-z]{1,6}\b)|(?<!\S)[^\s.]+\.\S+)/u)) {
                    const link = /^(?:[@#]|\$[A-Za-z])/.test(token) || part.links?.includes(token);
                    ctx.fillStyle = link ? c.accent : c.body;
                    ctx.fillText(token, x, y);
                    x += ctx.measureText(token).width;
                }
                ctx.fillStyle = c.body;
            } else {
                ctx.fillText(line, left, y);
            }
            y += rowHeight(line);
        }
        y += gap;
    }
    if (part.showMore) {
        ctx.fillStyle = c.accent;
        ctx.font = font(size);
        ctx.fillText('Show more', block.textX, y - gap);
    }
    if (block.grid.height) {
        ctx.save();
        if (block.flush) {
            ctx.beginPath();
            ctx.roundRect(block.left + 1, 1, width - block.left - rightPad - 2, height - 2, 15);
            ctx.clip();
        }
        drawPhotos(ctx, block, c.edge);
        ctx.restore();
    }
    if (block.article) drawArticle(ctx, block, c);
    if (block.player) drawPlayer(ctx, block, c);
    if (block.site) drawSite(ctx, block, c);
    if (part.poll) drawPoll(ctx, block, c);
    if (block.inner) {
        ctx.save();
        ctx.translate(0, height - noteHeight(block.note) - block.inner.height - 12);
        drawInnerQuote(ctx, block.inner, innerAvatar, c);
        ctx.restore();
    }
    drawNote(ctx, block.note, block.textX, width - rightPad - (quoted ? 13 : 0),
        block.height - noteHeight(block.note), c);
}

// Trim the gap above the player without clipping descenders, emoji or notes.
function trimMediaCaption(source: Canvas) {
    const {width, height} = source;
    const ctx = source.getContext('2d');
    const band = Math.min(48, Math.floor(height / 2));
    const {data} = ctx.getImageData(0, height - band, width, band);
    let i = data.length - 1;
    while (i >= 0 && !data[i]) i -= 4;
    const clearRows = Math.floor((data.length - 1 - i) / (width * 4));
    const result = createCanvas(width, height - Math.max(0, clearRows - 6));
    const out = result.getContext('2d');
    out.fillStyle = videoColors.paper;
    out.fillRect(0, 0, width, result.height);
    out.drawImage(source, 0, 0);
    return result;
}

// Draw directly at the same resolution as player captions. A 400px strip
// gets enlarged on high-DPI displays. Size the contents independently so
// a 600px message still shows a 28px avatar and a compact name.
function mediaByline(measure: SKRSContext2D, block: RenderBlock, avatar: Image | null) {
    const scale = 1.5, avatarSize = 32, inset = 4, gap = 9;
    const width = captionPixels / scale;
    const top = inset + (block.part.quoted ? 34 : 0);
    const byline = bylineLayout(measure, block.part, inset + avatarSize + gap, width - inset, {menu: false});
    const height = Math.max(avatarSize, byline.lineHeight + byline.extraHeight);
    const start = top + height + (block.translation ? 6 + translationLead : 0);
    const canvas = createCanvas(captionPixels, Math.round((start + inset) * scale));
    const ctx = canvas.getContext('2d');
    const c = videoColors;
    ctx.fillStyle = c.paper;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    // Include the divider in the quote header so it stays with the author
    // and uses no extra Discord component. Both bylines keep the same inset.
    if (block.part.quoted) {
        const label = 'Quoted post';
        ctx.font = font(20, true);
        const left = (width - ctx.measureText(label).width) / 2;
        const line = left - 14 - inset;
        ctx.fillStyle = c.edge;
        ctx.fillRect(inset, 14, line, 1.5);
        ctx.fillRect(width - inset - line, 14, line, 1.5);
        ctx.fillStyle = c.quiet;
        ctx.fillText(label, left, 21);
    }
    drawAvatar(ctx, block.part, avatar, c, true, inset, top + (height - avatarSize) / 2, avatarSize);
    timelineByline(ctx, {
        ...block, byline, avatarSize, fullWidth: true, top, right: width - inset, textX: inset, start, reply: '',
    }, c);
    return canvas;
}

// Merge consecutive bylines where possible. Native media always follows
// its owner's text, whether the quote is nested or in a separate caption.
export async function renderTweetCaption(part: Caption, options: CaptionOptions, nested?: Caption, parent?: Caption) {
    const timeline = options.theme === 'dark';
    const parts = nested ? [part, nested] : [part];
    if (parent) parts.unshift(parent);
    const allowExcerpt = timeline && options.allowExcerpt;
    const overflow = parts.reduce((n, p) => n + p.text.length + (p.note?.length ?? 0), 0) > (timeline ? 4096 : descriptionLimit);
    if (overflow && !allowExcerpt) return null;
    const measure = createCanvas(1, 1).getContext('2d');
    // A full second photograph below a gallery makes Discord shrink the text.
    const quoteThumbnail = useQuoteThumbnail(part, nested);
    const standalone = parts.length === 1 && !part.quoted && !options.videoFrame && !part.hasVideo &&
        !part.photos?.length && !part.article && !part.innerQuote && !part.site && !part.poll && !!part.engagement;
    // A standalone clip can use the entire player width below its byline.
    // Leave the avatar column clear for thread connectors and nested cards.
    const fullWidth = !!(timeline && options.videoFrame && parts.length === 1 && !part.quoted && !part.photos?.length);
    // Preserve the full conversation budget regardless of which author has the clip.
    const videoByline = parts.length > 1 ? parts.findIndex(p => p.hasVideo) : -1;
    const compactVideo = part.hasVideo && parts.length === 1;
    const maxHeight = !timeline ? 640 : compactVideo ? 960 : 1700;
    const articleCard = parts.some(p => p.article);
    const layoutOptions = (i: number) => ({ ...options, articleCard, standalone, videoByline: i === videoByline });
    // Bound the measurement work for very long posts.
    const render = (width?: number) => parts.map((p, i) => {
        const measured = p.text.length > 4096 ? { ...p, text: p.text.slice(0, 4096) + '…' } : p;
        return layout(measure, measured, { ...layoutOptions(i), width }, p.quoted && quoteThumbnail, !!nested && p === part, fullWidth);
    });
    let blocks: RenderBlock[];
    if (timeline && !options.videoFrame && !overflow) {
        blocks = fitCard(render, (part.engagement ? 32 : 0) + (nested || part.quoted ? 12 : 0) + (part.quoted ? 12 : 0)).blocks;
    } else blocks = render();
    const width = blocks[0].width;
    const rows = blocks.reduce((sum, b) => sum + b.body.length, 0);
    const measuredHeight = blocks.reduce((sum, b) => sum + b.height, 0);
    if (allowExcerpt && (overflow || rows > maxCardRows || (compactVideo && measuredHeight > maxHeight))) {
        // Authors share the lines. A short post leaves the rest for its quote.
        // Each extra author's byline takes about three lines. Above a player,
        // keep the text short enough to leave the video in view.
        let remaining = options.videoFrame || compactVideo ? (blocks.length === 1 ? 14 : 12)
            : maxCardRows - 3 * (blocks.length - 1) - parts.filter(p => p.showMore).length;
        const order = blocks.map((b, i) => ({ i, count: b.body.length })).sort((a, b) => a.count - b.count);
        for (const [index, { i, count }] of order.entries()) {
            const budget = Math.floor(remaining / (order.length - index));
            const p = blocks[i].part;
            const thumb = !p.article && p.photos?.length === 1 && !!p.text;
            const limit = count > budget || thumb ? budget : undefined;
            blocks[i] = layout(measure, p, { ...layoutOptions(i), width: timeline ? width : undefined }, thumb, !!nested && parts[i] === part, fullWidth, limit);
            remaining -= blocks[i].body.length;
        }
    }
    if (parent) {
        blocks[0].alt = 'Parent post · ' + blocks[0].alt;
        blocks[1].alt = 'Reply · ' + blocks[1].alt;
    }
    const detail = !!blocks[0].byline?.post;
    const engagement = timeline && part.engagement ? postEngagement(part.engagement, part.created, detail) : undefined;
    const gap = timeline ? 0 : 8;
    const topPad = timeline && part.quoted ? 12 : 0;
    const bottomPad = timeline && !detail && (nested || part.quoted) ? 12 : 0;
    const natural = blocks.reduce((sum, b) => sum + b.height, topPad + bottomPad + (nested ? gap : 0));
    let height = fitPhotos(blocks, natural, maxHeight - (engagement?.height ?? 0));
    if (height > maxHeight) return null;
    const showActions = engagement && height + engagement.height <= maxHeight;
    if (showActions) height += engagement.height;

    const descriptions: string[] = [];
    let postIndex = 0;
    for (const [i, block] of blocks.entries()) {
        if (parts[i] === part) postIndex = descriptions.length;
        descriptions.push(block.alt);
        if (block.note.length) descriptions.push('Readers added context\n' + block.part.note);
    }
    const stats = engagement?.description;
    if (stats && descriptions.join('\n\n').length + 1 + stats.length <= descriptionLimit) {
        descriptions[postIndex] += '\n' + stats;
    }
    const alt = descriptions.join('\n\n');
    if (!timeline && alt.length > descriptionLimit) return null;

    const avatars = await Promise.all(blocks.map(({part}) =>
        Promise.all([getAvatar(options, part.avatar), getAvatar(options, part.innerQuote?.avatar)])));
    const framed = timeline && options.videoFrame;
    if (framed && parts.length === 1 && !part.title && !part.text &&
        !part.note && !part.photos?.length && !part.player && !part.site && !part.poll && !part.innerQuote && !engagement) {
        const canvas = mediaByline(measure, blocks[0], avatars[0][0]);
        return {buffer: await canvas.encode('png'), alt};
    }
    const c = detail ? { ...colors.dark, quiet: '#71767b' } : framed ? videoColors : colors[options.theme ?? 'discord'];
    const trimCaption = fullWidth && !!(part.title || part.text || part.note);
    // The native player container already provides outer padding. Remove
    // the redundant margins without changing line wrapping or quote indents.
    const trimX = framed ? 12 : 0, trimY = framed ? 8 : 0;
    const contentWidth = width - 2 * trimX;
    // Keep extra detail for zooming into small tiles, within the same canvas
    // pixel budget as a full-height 2x card.
    const detailed = blocks.some(b => b.grid.tiles.length > 1 && b.grid.tiles.some(t => t.image.width > t.w * 2));
    // Reflow changes the layout width, never the resolution of the expanded PNG.
    const photoScale = timeline && width !== timelineWidth ? 2 * timelineWidth / width
        : detailed && height * 9 <= maxHeight * 4 ? 3 : 2;
    // Match the observed Discord thumbnail width to avoid resampling the
    // lettering twice. Preserve full detail if a parent includes photos.
    const captionOnly = framed && blocks.every(b => !b.grid.tiles.length);
    const scale = captionOnly ? captionPixels / contentWidth : photoScale;
    const canvas = createCanvas(Math.round(contentWidth * scale), Math.round((height - 2 * trimY) * scale));
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    if (!trimCaption) {
        ctx.fillStyle = c.paper;
        ctx.fillRect(0, 0, width, height);
    }
    ctx.translate(-trimX, topPad - trimY);
    for (const [i, block] of blocks.entries()) {
        ctx.save();
        draw(ctx, block, avatars[i], c);
        if (parts[i] === parent) {
            ctx.fillStyle = c.edge;
            const startY = block.top + block.avatarSize + 4;
            ctx.fillRect(35, startY, 2, block.height + blocks[i + 1].top - 4 - startY);
        }
        ctx.restore();
        ctx.translate(0, block.height + gap);
    }
    if (showActions && engagement) {
        const left = detail ? 16 : blocks[0].left;
        drawEngagement(ctx, engagement, c.quiet, left, bottomPad, width - left - rightPad);
    }
    const buffer = await (trimCaption ? trimMediaCaption(canvas) : canvas).encode('png');
    return buffer.length > 8 * 1024 * 1024 ? null : { buffer, alt };
}
