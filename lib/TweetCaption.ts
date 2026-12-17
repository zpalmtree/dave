import { createCanvas, loadImage, Path2D, type Image, type SKRSContext2D } from 'canvas';
import fetch from 'node-fetch';

export const colors = {
    discord: {paper:'#393a41', quote:'#323339', ink:'#f2f3f5', body:'#e2e3e7', quiet:'#76aff6', edge:'#505158'},
    dark:  {paper:'#000000', quote:'#101214', body:'#e7e9ea', ink:'#e7e9ea', quiet:'#90989f', edge:'#2f3336'},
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
export const font = (px: number, bold = false) => (bold ? 'bold ' : '') + px + 'px "Liberation Sans", "Noto Color Emoji", "IPAGothic"';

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
}

interface Caption {
    name: string;
    handle: string;
    avatar?: string;
    title?: string;
    text: string;
    quoted: boolean;
}

async function loadAvatar(url: string): Promise<Image | null> {
    const response = await fetch(url, { redirect: 'error', size: 512 * 1024, signal: AbortSignal.timeout(2400) });
    if (!response.ok || !/^image\/(png|jpeg|webp)\b/i.test(response.headers.get('content-type') || '')) return null;
    return loadImage(await response.buffer());
}

// The Discord container already supplies the outer padding and border. Use
// one line for the byline, and reserve the inset surface for the quote.
const width = 482;
const scale = 2;

function layout(ctx: SKRSContext2D, part: Caption) {
    const inset = part.quoted ? 12 : 5;
    const available = width - inset * 2;
    const size = part.quoted ? 14 : 15;
    const avatarSize = part.quoted ? 21 : 26;
    const top = part.quoted ? 10 : 4;
    ctx.font = font(size, true);
    const headline = lines(ctx, part.title ?? '', available);
    ctx.font = font(size);
    const body = lines(ctx, part.text, available);
    const lead = size + 4;
    const rowHeight = (line: string) => line ? lead : Math.ceil(lead / 2);
    const rows = [...headline, ...body];
    const gap = headline.length && body.length ? 4 : 0;
    const start = top + avatarSize + (rows.length ? 6 : 0);
    const height = start + rows.reduce((sum, line) => sum + rowHeight(line), 0) + gap + top;
    const byline = [part.name, part.handle && '@' + part.handle].filter(Boolean).join(' ') || 'X post';
    const alt = [(part.quoted ? 'Quoting ' : '') + byline, part.title, part.text].filter(Boolean).join('\n');
    return { part, alt, inset, size, avatarSize, top, headline, body, rowHeight, gap, start, height };
}

function draw(ctx: SKRSContext2D, block: ReturnType<typeof layout>, avatar: Image | null, c: typeof colors.discord) {
    const { part, inset, size, avatarSize, top, headline, body, rowHeight, gap, start, height } = block;
    const { quoted, name, handle } = part;
    if (quoted) {
        ctx.beginPath();
        ctx.roundRect(0, 0, width, height, 10);
        ctx.fillStyle = c.quote;
        ctx.fill();
    }
    const r = avatarSize / 2;
    const center = top + r;
    ctx.save();
    ctx.beginPath();
    ctx.arc(inset + r, center, r, 0, Math.PI * 2);
    ctx.clip();
    if (avatar?.width && avatar.height) {
        const crop = Math.min(avatar.width, avatar.height);
        ctx.drawImage(avatar, (avatar.width-crop)/2, (avatar.height-crop)/2, crop, crop, inset, top, avatarSize, avatarSize);
    } else {
        ctx.fillStyle = c.edge;
        ctx.fillRect(inset, top, avatarSize, avatarSize);
        ctx.fillStyle = c.ink;
        ctx.font = font(12, true);
        ctx.textAlign = 'center';
        ctx.fillText([...(name || handle || 'X')][0], inset + r, center + 4);
    }
    ctx.restore();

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
    let y = start + size;
    ctx.fillStyle = quoted ? c.body : c.ink;
    for (const rows of [headline, body]) {
        ctx.font = font(size, rows === headline);
        for (const line of rows) {
            ctx.fillText(line, inset, y);
            y += rowHeight(line);
        }
        y += gap;
    }
}

// A text-only quote shares the parent image. When there is media, each
// caption stays directly above its own native Discord gallery.
export async function renderTweetCaption(part: Caption, options: CaptionOptions, nested?: Caption) {
    if (part.text.length + (nested?.text.length ?? 0) > 1024) return null;
    const canvas = createCanvas(width * scale, 2);
    const ctx = canvas.getContext('2d');
    const blocks = (nested ? [part, nested] : [part]).map(p => layout(ctx, p));
    const alt = blocks.map(b => b.alt).join('\n\n');
    const gap = 8;
    const height = blocks.reduce((total, b) => total + b.height, 0) + (nested ? gap : 0);
    if (alt.length > 1024 || height > 640) return null;

    const avatars = await Promise.all(blocks.map(({ part: { avatar } }) =>
        avatar && /^https:\/\/pbs\.twimg\.com\/profile_images\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(avatar)
            ? (options.avatar ?? loadAvatar)(avatar).catch(() => null) : null));
    const c = colors[options.theme ?? 'discord'];
    canvas.height = height * scale;
    ctx.scale(scale, scale);
    ctx.fillStyle = c.paper;
    ctx.fillRect(0, 0, width, height);
    for (const [index, block] of blocks.entries()) {
        draw(ctx, block, avatars[index], c);
        ctx.translate(0, block.height + gap);
    }
    return { buffer: await canvas.encode('png'), alt };
}
