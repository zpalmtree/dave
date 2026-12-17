import { createCanvas, loadImage, Path2D, type Image, type SKRSContext2D } from 'canvas';
import fetch from 'node-fetch';
import {
    badge, drawEngagement, describeEngagement, timelineDate, type Verification, type Engagement,
} from './TweetTimeline.js';

export const colors = {
    discord: {paper:'#393a41', quote:'#323339', ink:'#f2f3f5', body:'#e2e3e7', quiet:'#76aff6', edge:'#505158'},
    dark:  {paper:'#000000', quote:'#000000', body:'#e7e9ea', ink:'#e7e9ea', quiet:'#71767b', edge:'#2f3336'},
    light: {paper:'#ffffff', quote:'#f6f8fa', body:'#0f1419', ink:'#0f1419', quiet:'#536471', edge:'#cfd9de'},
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

export function lines(ctx: SKRSContext2D, text: string, width: number) {
    if (!text) return [];
    const out = [];
    for (const paragraph of text.split('\n')) {
        let line = '';
        for (const word of paragraph.match(/\S+\s*/gu) || []) {
            if (line && ctx.measureText(line + word.trimEnd()).width > width) {
                out.push(line.trimEnd());
                line = '';
            }
            if (ctx.measureText(word.trimEnd()).width <= width) { line += word; continue; }
            for (const {segment} of graphemes.segment(word)) {
                if (line && ctx.measureText(line + segment).width > width) {
                    out.push(line.trimEnd());
                    line = '';
                }
                line += segment;
            }
        }
        out.push(line.trimEnd());
    }
    return out;
}

export function cut(ctx: SKRSContext2D, text: string, width: number) {
    if (ctx.measureText(text).width <= width) return text;
    let part = '';
    for (const {segment} of graphemes.segment(text)) {
        if (ctx.measureText(part + segment + '…').width > width) break;
        part += segment;
    }
    return part + '…';
}

export interface CaptionOptions {
    theme?: keyof typeof colors;
    descriptions?: boolean;
    avatar?: (url: string) => Promise<Image | null>;
    photo?: (url: string, size: 'medium' | 'large') => Promise<Image | null>;
}

export interface Caption {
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
    photos?: { image: Image; alt?: string }[];
    videoLabel?: 'Video' | 'Video 1' | 'Video 2';
    innerQuote?: Caption & {thumbnail?: Image; mediaType?: string};
}

async function loadAvatar(url: string): Promise<Image | null> {
    const response = await fetch(url, { redirect: 'error', size: 512 * 1024, signal: AbortSignal.timeout(2400) });
    if (!response.ok || !/^image\/(png|jpeg|webp)\b/i.test(response.headers.get('content-type') || '')) return null;
    return loadImage(await response.buffer());
}

// The caller validates the original pbs.twimg.com media URL before loading.
// Use a bounded rendition for the preview, leaving the original URL for the link.
export async function loadPostPhoto(url: string, size: 'medium' | 'large' = 'large'): Promise<Image | null> {
    const src = new URL(url);
    src.searchParams.set('name', size);
    const response = await fetch(src.href, { redirect: 'error', size: 5 * 1024 * 1024, signal: AbortSignal.timeout(4000) });
    if (!response.ok || !/^image\/(png|jpeg|webp)\b/i.test(response.headers.get('content-type') || '')) return null;
    return loadImage(await response.buffer());
}

// Logical CSS pixels, measured on the desktop timeline. The outer avatar
// has its own column. A quoted post shares the body column and wraps a
// smaller avatar and byline inside a 1px outline.
const timelineWidth = 598, compactWidth = 482, column = 64, rightPad = 16, scale = 2;
const tileGap = 2;

// Look for repeated lines of high-contrast strokes separated by plain rows.
// Sampling a small copy keeps this local and independent of language or OCR.
function hasTextRows({ image }: { image: Image }) {
    const ratio = Math.min(1, 640 / Math.max(image.width, image.height));
    const w = Math.round(image.width * ratio), h = Math.round(image.height * ratio);
    if (w < 120 || h < 60) return false;
    const ctx = createCanvas(w, h).getContext('2d');
    ctx.drawImage(image, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    let lines = 0, run = 0, gaps = 0, textRows = 0;
    for (let y = 0; y < h; y++) {
        let dark = 0, light = 0, edges = 0, last = 0;
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const value = (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
            if (value > 225) light++;
            else if (value < 45) dark++;
            const tone = value > 185 ? 1 : value < 125 ? -1 : 0;
            if (tone && last && tone !== last) edges++;
            if (tone) last = tone;
        }
        const background = Math.max(light, dark) / w;
        if (background > .75 && edges < 6) gaps++;
        run = background > .4 && edges >= Math.max(12, w / 20) ? run + 1 : 0;
        if (run) textRows++;
        if (run === 2) lines++;
        // A few words over a photo can also produce several short runs.
        if (lines >= 3 && gaps >= h * .18 && textRows >= h * .07) return true;
    }
    return false;
}

function photoGrid(images: Image[], available: number, thumbnail: boolean, stacked: boolean) {
    const first = images[0];
    const width = thumbnail ? Math.max(1, Math.round(Math.min(148, 112 * first.width / first.height))) : available;
    const tiles: { image: Image; x: number; y: number; w: number; h: number }[] = [];
    let height = 0, pageBreak = 0;

    // Give photos in a row a common height and divide its width in proportion
    // to their aspect ratios. Fit extreme sizes inside their cells without cropping.
    function row(items: Image[]) {
        const ratios = items.map(image => image.width / image.height);
        if (items.length === 1) {
            const h = Math.max(1, Math.round(width / ratios[0]));
            tiles.push({ image: items[0], x: 0, y: height, w: width, h });
            height += h;
            return;
        }
        const total = ratios.reduce((sum, r) => sum + r, 0);
        const room = width - tileGap * (items.length - 1);
        const h = Math.round(Math.max(width / 4, Math.min(width * .8, room / total)));
        const uneven = items.length === 3 && ratios.some(r => r / total < .18);
        let x = 0;
        for (const [i, image] of items.entries()) {
            const fraction = ratios[i] / total;
            const share = items.length === 2 ? Math.max(.3, Math.min(.7, fraction)) : uneven ? 1/3 : fraction;
            const w = i === items.length - 1 ? width - x : Math.max(1, Math.round(room * share));
            const fit = Math.min(w / image.width, h / image.height);
            const dw = Math.max(1, Math.round(image.width * fit)), dh = Math.max(1, Math.round(image.height * fit));
            tiles.push({ image, x: x + Math.floor((w - dw)/2), y: height + Math.floor((h - dh)/2), w: dw, h: dh });
            x += w + tileGap;
        }
        height += h;
    }
    if (stacked) {
        row([first]);
        pageBreak = height;
        row([images[1]]);
    } else if (images.length === 4 || (images.length === 3 && first.width > first.height)) {
        row(images.slice(0, -2));
        height += tileGap;
        row(images.slice(-2));
    } else if (images.length) {
        row(images);
    }
    return { tiles, width, height, pageBreak };
}

function excerpt(ctx: SKRSContext2D, text: string, width: number, limit: number) {
    const rows = lines(ctx, text, width);
    if (rows.length <= limit) return rows;
    rows.length = limit;
    while (rows.length && !rows.at(-1)) rows.pop();
    if (!rows.length) return ['…'];
    rows[rows.length - 1] = cut(ctx, rows[rows.length - 1] + '…', width);
    return rows;
}

function innerLayout(ctx: SKRSContext2D, part: NonNullable<Caption['innerQuote']>, left: number, right: number) {
    const inset = left + 14;
    const translation = part.translatedFrom ? 'Translated from ' + part.translatedFrom : '';
    const start = 29 + (translation ? 20 : 0);
    const textX = inset + (part.thumbnail ? 72 : 0);
    const fallback = part.mediaType === 'video' ? 'Video' : part.mediaType ? 'Media' : '';
    ctx.font = font(15);
    const text = [part.title,part.text].filter(Boolean).join('\n') || fallback;
    const body = excerpt(ctx, text, right - textX, 3);
    const mediaHeight = Math.max(part.thumbnail ? 64 : 0, body.length * 20);
    const noteY = start + mediaHeight;
    ctx.font = font(14);
    const note = lines(ctx, part.note ?? '', right - inset);
    const height = noteY + (note.length ? 46 + note.length * 19 : 0) + 6;
    const alt = ['Quoting ' + part.name + ' @' + part.handle, translation, text,
        note.length && 'Community Note\n' + part.note].filter(Boolean).join('\n');
    return {part, left, inset, right, top:0, size:15, translation, start, lead:20,
        body, textX, mediaHeight, note, noteY, height, alt};
}

function layout(ctx: SKRSContext2D, part: Caption, timeline: boolean, thumbnail: boolean, stacked: boolean, beforeQuote: boolean) {
    const { quoted } = part;
    const width = timeline ? timelineWidth : compactWidth;
    const inset = timeline ? (quoted ? column + 13 : column) : (quoted ? 12 : 5);
    const edge = width - (timeline ? rightPad + (quoted ? 13 : 0) : inset);
    const photos = part.photos ?? [];
    const grid = photoGrid(photos.map(p => p.image), edge - inset, thumbnail, stacked);
    const right = edge - (thumbnail ? grid.width + 12 : 0);
    const size = timeline || !quoted ? 15 : 14;
    const avatarSize = timeline ? (quoted ? 24 : 40) : (quoted ? 21 : 26);
    const top = timeline ? 13 : (quoted ? 10 : 4);
    ctx.font = font(size, true);
    const headline = lines(ctx, part.title ?? '', right - inset);
    ctx.font = font(size);
    // Match Chirp's average text advance with the server's sans-serif font.
    ctx.letterSpacing = timeline ? '0.18px' : '0px';
    const body = part.innerQuote ? excerpt(ctx, part.text, right - inset, 5) : lines(ctx, part.text, right - inset);
    ctx.letterSpacing = '0px';
    const lead = timeline ? 20 : size + 4;
    const rowHeight = (line: string) => (timeline || line) ? lead : Math.ceil(lead / 2);
    const rows = [...headline, ...body];
    const gap = headline.length && body.length ? 4 : 0;
    const translation = part.translatedFrom ? 'Translated from ' + part.translatedFrom : '';
    const start = timeline ? top + (quoted ? 31 : 22) + (translation ? lead : 0)
        : top + avatarSize + (rows.length ? 6 : 0);
    const bottom = rows.length ? start + rows.reduce((sum, line) => sum + rowHeight(line), 0) + gap : top + avatarSize;
    const textEnd = Math.max(top + avatarSize, bottom);
    const contentHeight = thumbnail ? Math.max(textEnd, top + grid.height) + top
        : textEnd + (grid.height ? 12 + grid.height : 0) + (beforeQuote && grid.height ? 4 : top);
    ctx.font = font(14);
    const note = lines(ctx, part.note ?? '', edge - inset);
    const inner = part.innerQuote && innerLayout(ctx, part.innerQuote, inset, edge);
    const height = contentHeight + (inner ? inner.height + 5 : 0) + (note.length ? 46 + note.length * 19 : 0);
    const photoY = thumbnail ? Math.round((contentHeight - grid.height) / 2) : textEnd + 12;
    const photoX = thumbnail ? edge - grid.width : inset;
    const byline = [part.name, part.handle && '@' + part.handle].filter(Boolean).join(' ') || 'X post';
    const video = part.videoLabel ?? '';
    const labels = photos.map((p, i) => p.alt || (photos.length === 1 ? 'Photo' : 'Photo ' + (i + 1)));
    const attribution = (quoted ? 'Quoting ' : '') + byline;
    const continuedAlt = grid.pageBreak ? [attribution, labels.pop()].join('\n') : '';
    const alt = [attribution, video, translation, part.title, part.text, ...labels, inner?.alt].filter(Boolean).join('\n');
    return { part, alt, note, inner, contentHeight, translation, inset, size, avatarSize, top, headline, body, rowHeight, gap, start, height, width,
        right, timeline, grid, photoX, photoY, video, continuedAlt, attribution, lead };
}

const descriptionLimit = 1024;

// Split a long text card at a wrapped line, keeping the quote outline continuous.
// Prefer a paragraph near the middle. A plain line break needs a little breathing
// room too, so place one blank row across the join when there isn't one already.
function splitText(blocks: ReturnType<typeof layout>[], top: number, height: number, maxHeight: number) {
    let best: { score: number; block: typeof blocks[number]; row: number; extra: number;
        pageBreak: number; alt: string; continuedAlt: string } | undefined;
    for (const block of blocks) {
        const { body, part, lead, attribution } = block;
        const start = top + block.start + block.headline.length * lead + block.gap;
        top += block.height;
        if (block.inner) continue;
        let cursor = 0;
        for (const [row, line] of body.entries()) {
            if (!line) continue;
            const at = part.text.indexOf(line, cursor);
            if (at < 0) break;
            cursor = at + line.length;
            if (row < 2 || row > body.length - 2) continue;
            const extra = body[row - 1] ? lead : 0;
            const pageBreak = start + row * lead + extra - Math.floor(lead / 2);
            const remaining = height + extra - pageBreak;
            if (pageBreak > maxHeight || remaining > maxHeight) continue;
            const alt = block.alt.slice(0, block.alt.length - part.text.length + at).trimEnd();
            const continuedAlt = attribution + ' (continued)\n' + part.text.slice(at);
            const score = Math.abs(pageBreak - remaining) + (extra ? 8 * lead : 0);
            if (!best || score < best.score) best = { score, block, row, extra, pageBreak, alt, continuedAlt };
        }
    }
    if (!best) return null;
    const { block, row, extra, pageBreak, alt, continuedAlt } = best;
    if (extra) block.body.splice(row, 0, '');
    block.height += extra;
    block.alt = alt;
    block.continuedAlt = continuedAlt;
    return { pageBreak, height: height + extra };
}

function drawPhotos(ctx: SKRSContext2D, block: ReturnType<typeof layout>, border: string) {
    const { tiles, width, height } = block.grid;
    ctx.save();
    ctx.translate(block.photoX, block.photoY);
    ctx.imageSmoothingQuality = 'high';
    // Keep the X frame for one photo. In a grid even the corners can contain text.
    if (tiles.length === 1) {
        ctx.beginPath();
        ctx.roundRect(0, 0, width, height, 16);
        ctx.clip();
    }
    for (const { image, x, y, w, h } of tiles) ctx.drawImage(image, x, y, w, h);
    if (tiles.length === 1) {
        ctx.strokeStyle = border;
        ctx.lineWidth = 2;
        ctx.stroke();
    }
    ctx.restore();
}

const translationIcon = new Path2D('M1 3.5h8M5 1v2.5M7.5 3.5Q6.5 8 1 11M2.5 5.5Q4 8 6.5 9.5M7 14l3.5-8 3.5 8M8.2 11.3h4.6');

function timelineByline(ctx: SKRSContext2D, block: ReturnType<typeof layout> | ReturnType<typeof innerLayout>) {
    const { part, inset, right, top } = block;
    const { name, handle, quoted, verification } = part;
    const x = quoted ? inset + ('left' in block ? 24 : 28) : inset;
    const center = top + (quoted ? 12 : 10);
    const date = timelineDate(part.created);
    const suffix = date ? ' · ' + date : '';
    const verified = verification?.verified === true;
    const user = name && handle ? '@' + handle : '';
    ctx.font = font(block.size);
    let end = right - (quoted ? 0 : 28);
    const baseline = center + 5;
    if ('video' in block && block.video) {
        end -= ctx.measureText(block.video).width;
        ctx.fillStyle = '#1d9bf0';
        ctx.fillText(block.video, end, baseline);
        end -= 12;
    }
    const dateWidth = ctx.measureText(suffix).width;
    const reserve = Math.min(ctx.measureText(user).width, 150) + dateWidth + (verified ? 21 : 0) + 4;
    ctx.font = font(block.size, true);
    ctx.fillStyle = colors.dark.ink;
    const display = cut(ctx, name || (handle ? '@' + handle : 'X post'), end - x - reserve);
    ctx.fillText(display, x, baseline);
    let next = x + ctx.measureText(display).width;
    if (verified) {
        badge(ctx, next + 2, center, verification.type);
        next += 21;
    }
    ctx.font = font(block.size);
    ctx.fillStyle = colors.dark.quiet;
    if (user) next += 4;
    ctx.fillText(cut(ctx, user, end - next - dateWidth) + suffix, next, baseline);
    if (block.translation) {
        ctx.save();
        ctx.translate(inset, block.start - block.lead + 2);
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = 1.35;
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.stroke(translationIcon);
        ctx.font = font(13);
        ctx.fillText(cut(ctx, block.translation, right - inset - 20), 20, 12);
        ctx.restore();
    }
    if (!quoted) {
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
        ctx.fillText([...(name || handle || 'X')][0], avatarX + r, center + 4);
    }
    ctx.restore();
}

function drawNote(ctx: SKRSContext2D, note: string[], inset: number, right: number, y: number, c: typeof colors.discord) {
    if (!note.length) return;
    ctx.letterSpacing = '0px';
    ctx.fillStyle = c.edge;
    ctx.fillRect(inset, y, right - inset, 1);
    ctx.fillStyle = '#1d9bf0';
    ctx.font = font(14, true);
    ctx.fillText('Community Note', inset, y + 23);
    ctx.fillStyle = c.body;
    ctx.font = font(14);
    note.forEach((line, i) => ctx.fillText(line, inset, y + 43 + 19 * i));
}

function drawInnerQuote(ctx: SKRSContext2D, inner: ReturnType<typeof innerLayout>, avatar: Image | null) {
    const { part, left, inset, right, start, mediaHeight, textX, body, height, note, noteY } = inner;
    const c = colors.dark;
    ctx.letterSpacing = '0px';
    ctx.fillStyle = c.edge;
    ctx.fillRect(left, 0, 3, height);
    drawAvatar(ctx, part, avatar, c, true, inset, 2, 20);
    timelineByline(ctx, inner);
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
    ctx.font = font(15);
    const y = start + (mediaHeight - body.length * 20) / 2 + 15;
    body.forEach((line, i) => ctx.fillText(line, textX, y + i * 20));
    drawNote(ctx, note, inset, right, noteY, c);
}

function draw(ctx: SKRSContext2D, block: ReturnType<typeof layout>, [avatar, innerAvatar]: (Image | null)[], c: typeof colors.discord) {
    const { part, inset, size, avatarSize, top, headline, body, rowHeight, gap, start, height, width, timeline } = block;
    const { quoted, name, handle } = part;
    if (quoted && timeline) {
        ctx.beginPath();
        ctx.roundRect(column + .5, .5, width - column - rightPad - 1, height - 1, 16);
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
        timelineByline(ctx, block);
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
    ctx.fillStyle = quoted ? c.body : c.ink;
    for (const rows of [headline, body]) {
        ctx.font = font(size, rows === headline);
        ctx.letterSpacing = timeline && rows === body ? '0.18px' : '0px';
        for (const line of rows) {
            if (timeline && /[@#]/.test(line)) {
                let x = inset;
                for (const token of line.split(/((?<![\w@#])(?:@\w{1,30}\b|#[\p{L}\p{N}_]+))/u)) {
                    ctx.fillStyle = /^[@#]/.test(token) ? '#1d9bf0' : c.body;
                    ctx.fillText(token, x, y);
                    x += ctx.measureText(token).width;
                }
                ctx.fillStyle = c.body;
            } else {
                ctx.fillText(line, inset, y);
            }
            y += rowHeight(line);
        }
        y += gap;
    }
    if (block.grid.height) drawPhotos(ctx, block, c.edge);
    if (block.inner) {
        ctx.save();
        ctx.translate(0, block.contentHeight - 5);
        drawInnerQuote(ctx, block.inner, innerAvatar);
        ctx.restore();
    }
    drawNote(ctx, block.note, inset, width - rightPad - (quoted ? 13 : 0),
        block.height - 46 - block.note.length * 19, c);
}

// Merge consecutive bylines where possible. Native media always follows
// its owner's text, whether the quote is nested or in a separate caption.
export async function renderTweetCaption(part: Caption, options: CaptionOptions, nested?: Caption, parent?: Caption) {
    const timeline = options.theme === 'dark';
    const parts = nested ? [part, nested] : [part];
    if (parent) parts.unshift(parent);
    if (parts.reduce((n, p) => n + p.text.length + (p.note?.length ?? 0), 0) > (timeline ? 4096 : descriptionLimit)) return null;
    const width = timeline ? timelineWidth : compactWidth;
    const ctx = createCanvas(1, 1).getContext('2d');
    const hasPhoto = parts.some(p => p.photos?.length);
    // Discord can scale each panel independently when a pair needs the full width.
    const stacked = timeline ? parts.find(p => p.photos?.length === 2 && p.photos.some(hasTextRows)) : undefined;
    // A full second photograph below a gallery makes Discord shrink the text.
    const quoteThumbnail = (part.photos?.length ?? 0) > 1 && nested?.photos?.length === 1 && !!nested.text;
    const maxHeight = hasPhoto ? 1500 : 640;
    const engagement = timeline ? part.engagement : undefined;
    const gap = timeline ? 0 : 8;
    const topPad = timeline && part.quoted ? 12 : 0;
    const bottomPad = timeline && (nested || part.quoted) ? 12 : 0;
    const blocks = parts.map(p => layout(ctx, p, timeline, p.quoted && quoteThumbnail, p === stacked, !!nested && p === part));
    if (parent) {
        blocks[0].alt = 'Parent post · ' + blocks[0].alt;
        blocks[1].alt = 'Reply · ' + blocks[1].alt;
    }
    let height = topPad, pageBreak = 0;
    for (const block of blocks) {
        if (block.grid.pageBreak) pageBreak = height + block.photoY + block.grid.pageBreak;
        height += block.height;
    }
    height += bottomPad + (nested ? gap : 0);
    if (timeline && !hasPhoto && !part.videoLabel && height > maxHeight) {
        const split = splitText(blocks, topPad, height + (engagement ? 32 : 0), maxHeight);
        if (!split) return null;
        ({ height, pageBreak } = split);
    }
    const showActions = engagement && height - pageBreak + 32 <= maxHeight;
    if (showActions) height += 32;
    if (pageBreak > maxHeight || height - pageBreak > maxHeight) return null;
    const descriptions: string[][] = [[]];
    let statsPage = 0, statsLine = 0;
    for (const block of blocks) {
        if (block.part === part) {
            statsPage = descriptions.length - 1;
            statsLine = descriptions[statsPage].length;
        }
        descriptions[descriptions.length - 1].push(block.alt);
        if (block.continuedAlt) descriptions.push([block.continuedAlt]);
        if (block.note.length) descriptions[descriptions.length - 1].push('Community Note\n' + block.part.note);
    }
    const stats = engagement && describeEngagement(engagement, part.created);
    if (stats && descriptions[statsPage].join('\n\n').length + 1 + stats.length <= descriptionLimit) {
        descriptions[statsPage][statsLine] += '\n' + stats;
    }
    const labels = descriptions.map(lines => lines.join('\n\n'));
    if (!timeline && labels.some(s => s.length > descriptionLimit)) return null;

    const getAvatar = (avatar?: string) =>
        avatar && /^https:\/\/pbs\.twimg\.com\/profile_images\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(avatar)
            ? (options.avatar ?? loadAvatar)(avatar).catch(() => null) : null;
    const avatars = await Promise.all(blocks.map(({part}) =>
        Promise.all([getAvatar(part.avatar), getAvatar(part.innerQuote?.avatar)])));
    const c = colors[options.theme ?? 'discord'];
    const pages = [];
    let start = 0;
    for (const [index, alt] of labels.entries()) {
        const end = index === 0 && pageBreak ? pageBreak : height;
        const canvas = createCanvas(width * scale, (end - start) * scale);
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);
        ctx.fillStyle = c.paper;
        ctx.fillRect(0, 0, width, end - start);
        ctx.translate(0, topPad - start);
        for (const [i, block] of blocks.entries()) {
            ctx.save();
            draw(ctx, block, avatars[i], c);
            if (block.part === parent) {
                ctx.fillStyle = c.edge;
                const startY = block.top + block.avatarSize + 4;
                ctx.fillRect(35, startY, 2, block.height + blocks[i + 1].top - 4 - startY);
            }
            ctx.restore();
            ctx.translate(0, block.height + gap);
        }
        if (showActions && engagement) {
            drawEngagement(ctx, engagement, c.quiet, column, bottomPad, width - column - rightPad);
        }
        const buffer = await canvas.encode('png');
        if (buffer.length > 8 * 1024 * 1024) return null;
        pages.push({ buffer, alt });
        start = end;
    }
    return pages;
}
