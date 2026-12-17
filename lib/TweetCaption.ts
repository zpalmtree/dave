import { createCanvas, loadImage, Path2D, type Image, type SKRSContext2D } from 'canvas';
import fetch from 'node-fetch';
import {
    badge, drawEngagement, drawPostFooter, drawPostMenu, postFooter, timelineDate, type Verification, type Engagement,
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
export const font = (px: number, bold = false) => (bold ? 'bold ' : '') + px + 'px "Liberation Sans", "Noto Color Emoji", "IPAGothic", "WenQuanYi Zen Hei"';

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
    avatar?: (url: string) => Promise<Image | null>;
    photo?: (url: string, size: 'medium' | 'large') => Promise<Image | null>;
}

interface Caption {
    name: string;
    handle: string;
    avatar?: string;
    title?: string;
    text: string;
    quoted: boolean;
    created?: number;
    verification?: Verification;
    engagement?: Engagement;
    photos?: { image: Image; alt?: string }[];
    videoNumber?: 1 | 2;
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
    let lines = 0, run = 0, gaps = 0;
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
        if (run === 2) lines++;
        if (lines >= 3 && gaps >= h * .1) return true;
    }
    return false;
}

function photoGrid(images: Image[], available: number, thumbnail: boolean, stacked: boolean) {
    const [first, second] = images.map(image => image.width / image.height);
    const width = thumbnail ? Math.max(1, Math.round(Math.min(148, 112 * first))) : available;
    let height = 0, pageBreak = 0;
    let split = Math.floor((width - tileGap) / 2);
    if (images.length === 1) {
        height = Math.max(1, Math.round(width / first));
    } else if (images.length === 2 && stacked) {
        // Discord already separates attachments. Cut exactly at the shared edge.
        pageBreak = Math.max(1, Math.round(width / first));
        height = pageBreak + Math.max(1, Math.round(width / second));
    } else if (images.length === 2) {
        // Use proportional columns for photos. Bound extreme aspect ratios
        // so a panorama or a tall scan cannot squeeze the other photo out.
        const fraction = Math.max(.3, Math.min(.7, first / (first + second)));
        split = Math.round((width - tileGap) * fraction);
        height = Math.round(Math.max(width / 4, Math.min(width * .62, (width - tileGap) / (first + second))));
    } else if (images.length) {
        height = Math.round(width * 9 / 16);
    }
    return { images, width, height, split, pageBreak };
}

function layout(ctx: SKRSContext2D, part: Caption, timeline: boolean, detail: boolean, thumbnail: boolean, stacked: boolean) {
    const { quoted } = part;
    const width = timeline ? timelineWidth : compactWidth;
    const left = detail ? 16 : column;
    const inset = timeline ? (quoted ? left + 13 : left) : (quoted ? 12 : 5);
    const edge = width - (timeline ? rightPad + (quoted ? 13 : 0) : inset);
    const photos = part.photos ?? [];
    const grid = photoGrid(photos.map(p => p.image), edge - inset, thumbnail, stacked);
    const right = edge - (thumbnail ? grid.width + 12 : 0);
    // Discord fits the whole PNG to the chat. Enlarge the type relative to
    // the card so it stays legible at the same displayed width.
    const size = timeline ? (detail && !quoted ? 19 : 17) : (quoted ? 14 : 15);
    const avatarSize = timeline ? (quoted ? 24 : 40) : (quoted ? 21 : 26);
    const top = timeline ? (quoted ? 13 : 12) : (quoted ? 10 : 4);
    ctx.font = font(size, true);
    const headline = lines(ctx, part.title ?? '', right - inset);
    ctx.font = font(size);
    // Match Chirp's average text advance with the server's sans-serif font.
    ctx.letterSpacing = timeline ? '0.18px' : '0px';
    const body = lines(ctx, part.text, right - inset);
    ctx.letterSpacing = '0px';
    const lead = timeline ? (detail && !quoted ? 25 : 22) : size + 4;
    const rowHeight = (line: string) => (timeline || line) ? lead : Math.ceil(lead / 2);
    const rows = [...headline, ...body];
    const gap = headline.length && body.length ? 4 : 0;
    const start = detail && !quoted ? top + avatarSize + 12 :
        timeline ? (quoted ? top + avatarSize + 4 : top + 22) : top + avatarSize + (rows.length ? 6 : 0);
    const bottom = rows.length ? start + rows.reduce((sum, line) => sum + rowHeight(line), 0) + gap : top + avatarSize;
    const textEnd = Math.max(top + avatarSize, bottom);
    const height = thumbnail ? Math.max(textEnd, top + grid.height) + top
        : textEnd + (grid.height ? 12 + grid.height : 0) + top;
    const photoY = thumbnail ? Math.round((height - grid.height) / 2) : textEnd + 12;
    const photoX = thumbnail ? edge - grid.width : inset;
    const byline = [part.name, part.handle && '@' + part.handle].filter(Boolean).join(' ') || 'X post';
    const video = part.videoNumber ? 'Video ' + part.videoNumber : '';
    const labels = photos.map((p, i) => p.alt || (photos.length === 1 ? 'Photo' : 'Photo ' + (i + 1)));
    const attribution = (quoted ? 'Quoting ' : '') + byline;
    const continuedAlt = grid.pageBreak ? [attribution, labels.pop()].join('\n') : '';
    const alt = [attribution, video, part.title, part.text, ...labels].filter(Boolean).join('\n');
    return { part, alt, inset, size, avatarSize, top, headline, body, rowHeight, gap, start, height, width,
        right, timeline, detail, left, grid, photoX, photoY, video, continuedAlt };
}

function drawPhotos(ctx: SKRSContext2D, block: ReturnType<typeof layout>, border: string) {
    const { images, width, height, split, pageBreak } = block.grid;
    ctx.save();
    ctx.translate(block.photoX, block.photoY);
    ctx.imageSmoothingQuality = 'high';
    if (pageBreak) {
        // All four edges of a screenshot can carry text. No clip, stroke or source crop.
        ctx.drawImage(images[0], 0, 0, width, pageBreak);
        ctx.drawImage(images[1], 0, pageBreak, width, height - pageBreak);
        ctx.restore();
        return;
    }
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, 16);
    ctx.clip();
    const row = Math.floor((height - tileGap) / 2);
    for (const [i, image] of images.entries()) {
        if (images.length === 1) {
            ctx.drawImage(image, 0, 0, width, height);
            break;
        }
        const right = images.length === 3 ? i > 0 : i % 2 === 1;
        const full = images.length === 2 || (images.length === 3 && i === 0);
        const x = right ? split + tileGap : 0, y = i >= 2 ? row + tileGap : 0;
        const w = right ? width - x : split;
        const h = full || y > 0 ? height - y : row;
        if (images.length === 2) {
            const fit = Math.min(w / image.width, h / image.height);
            const dw = image.width * fit, dh = image.height * fit;
            ctx.drawImage(image, x + (w - dw)/2, y + (h - dh)/2, dw, dh);
        } else {
            const s = Math.min(image.width / w, image.height / h);
            ctx.drawImage(image, (image.width - w*s)/2, (image.height - h*s)/2, w*s, h*s, x, y, w, h);
        }
    }
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
}

function timelineByline(ctx: SKRSContext2D, block: ReturnType<typeof layout>) {
    const { part, inset, right, top } = block;
    const { name, handle, quoted, verification } = part;
    const stacked = block.detail && !quoted;
    const x = stacked ? inset + 48 : quoted ? inset + 28 : inset;
    const center = top + (quoted ? 12 : 10);
    const date = timelineDate(part.created);
    const suffix = !stacked && date ? ' · ' + date : '';
    const verified = verification?.verified === true;
    const user = name && handle ? '@' + handle : '';
    ctx.font = font(16);
    let end = right - (stacked ? 56 : quoted ? 0 : 28);
    const baseline = center + 6;
    if (block.video) {
        end -= ctx.measureText(block.video).width;
        ctx.fillStyle = '#1d9bf0';
        ctx.fillText(block.video, end, baseline);
        end -= 12;
    }
    const dateWidth = ctx.measureText(suffix).width;
    const reserve = (stacked ? 0 : Math.min(ctx.measureText(user).width, 150)) + dateWidth + (verified ? 21 : 0) + 4;
    ctx.font = font(17, true);
    ctx.fillStyle = colors.dark.ink;
    const display = cut(ctx, name || (handle ? '@' + handle : 'X post'), end - x - reserve);
    ctx.fillText(display, x, baseline);
    let next = x + ctx.measureText(display).width;
    if (verified) {
        badge(ctx, next + 2, center, verification.type);
        next += 21;
    }
    ctx.font = font(16);
    ctx.fillStyle = colors.dark.quiet;
    if (stacked) {
        ctx.fillText(cut(ctx, user, end - x), x, baseline + 20);
        drawPostMenu(ctx, right, center);
    } else {
        if (user) next += 4;
        ctx.fillText(cut(ctx, user, end - next - dateWidth) + suffix, next, baseline);
    }
    if (!quoted) {
        for (const offset of [4, 9.5, 15]) {
            ctx.beginPath();
            ctx.arc(right - offset, center, 1.55, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

function draw(ctx: SKRSContext2D, block: ReturnType<typeof layout>, avatar: Image | null, c: typeof colors.discord) {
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
    const r = avatarSize / 2;
    const center = top + r;
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarX + r, center, r, 0, Math.PI * 2);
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
}

// Merge consecutive bylines where possible. Native media always follows
// its owner's text, whether the quote is nested or in a separate caption.
export async function renderTweetCaption(part: Caption, options: CaptionOptions, nested?: Caption) {
    if (part.text.length + (nested?.text.length ?? 0) > 1024) return null;
    const timeline = options.theme === 'dark';
    const width = timeline ? timelineWidth : compactWidth;
    const ctx = createCanvas(1, 1).getContext('2d');
    const parts = nested ? [part, nested] : [part];
    const hasPhoto = parts.some(p => p.photos?.length);
    // One break keeps the existing two-attachment budget per link. Discord
    // can scale each panel independently instead of shrinking a very tall PNG.
    const stacked = timeline ? parts.find(p => p.photos?.length === 2 && p.photos.some(hasTextRows)) : undefined;
    // A full second photograph below a gallery makes Discord shrink the text.
    const quoteThumbnail = (part.photos?.length ?? 0) > 1 && nested?.photos?.length === 1 && !!nested.text;
    const maxHeight = hasPhoto ? 1500 : 640;
    const footer = timeline && part.engagement ? postFooter(part.engagement, part.created) : undefined;
    const gap = timeline ? 0 : 8;
    const topPad = timeline && part.quoted ? 12 : 0;
    const bottomPad = timeline && (nested || part.quoted) ? 12 : 0;
    const measure = (detail: boolean) => {
        const blocks = parts.map(p => layout(ctx, p, timeline, detail, p.quoted && quoteThumbnail, p === stacked));
        let content = topPad, pageBreak = 0;
        for (const block of blocks) {
            if (block.grid.pageBreak) pageBreak = content + block.photoY + block.grid.pageBreak;
            content += block.height;
        }
        content += bottomPad + (nested ? gap : 0);
        const footerHeight = detail ? footer?.height ?? 0 : 32;
        const visibleFooter = content - pageBreak + footerHeight <= maxHeight ? footer : undefined;
        return { blocks, height: content + (visibleFooter ? footerHeight : 0), detail, visibleFooter, pageBreak };
    };
    // Keep the stats in the same PNG as the post, even when Discord plays a
    // video below it. Long captions can still use the compact timeline layout.
    let measured = measure(timeline);
    if (footer && !hasPhoto && !measured.visibleFooter) measured = measure(false);
    const { blocks, height, detail, visibleFooter, pageBreak } = measured;
    if (pageBreak > maxHeight || height - pageBreak > maxHeight) return null;
    const descriptions: string[][] = [[]];
    for (const block of blocks) {
        descriptions[descriptions.length - 1].push(block.alt);
        if (block.continuedAlt) descriptions.push([block.continuedAlt]);
    }
    if (footer?.description && descriptions[0].join('\n\n').length + 1 + footer.description.length <= 1024) {
        descriptions[0][0] += '\n' + footer.description;
    }
    const labels = descriptions.map(lines => lines.join('\n\n'));
    if (labels.some(s => s.length > 1024)) return null;

    const avatars = await Promise.all(blocks.map(({ part: { avatar } }) =>
        avatar && /^https:\/\/pbs\.twimg\.com\/profile_images\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(avatar)
            ? (options.avatar ?? loadAvatar)(avatar).catch(() => null) : null));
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
            ctx.restore();
            ctx.translate(0, block.height + gap);
        }
        if (visibleFooter && detail) {
            ctx.translate(0, bottomPad);
            drawPostFooter(ctx, visibleFooter, 16, width - 32);
        } else if (visibleFooter && part.engagement) {
            drawEngagement(ctx, part.engagement, c.quiet, column, bottomPad, width - column - rightPad);
        }
        const buffer = await canvas.encode('png');
        if (buffer.length > 8 * 1024 * 1024) return null;
        pages.push({ buffer, alt });
        start = end;
    }
    return pages;
}
