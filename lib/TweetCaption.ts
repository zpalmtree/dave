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

// Only draw text and profile pictures. Discord receives the original media in a
// separate gallery so photos open independently and motion stays playable.
export async function renderTweetCaption(part: Caption, options: CaptionOptions) {
    const { name, handle, text, title, quoted } = part;
    const c = colors[options.theme ?? 'discord'];
    const byline = [name, handle && '@' + handle].filter(Boolean).join(' ') || 'X post';
    const alt = [(quoted ? 'Quoting ' : '') + byline, title, text].filter(Boolean).join('\n');
    if (alt.length > 1024) return null;

    const width = 482, pad = 16, available = width - pad * 2;
    const canvas = createCanvas(width * 2, 2);
    const ctx = canvas.getContext('2d');
    const size = quoted ? 18 : 20;
    ctx.font = font(size, true);
    const headline = lines(ctx, title ?? '', available);
    ctx.font = font(size);
    const body = lines(ctx, text, available);
    const lead = size + 6;
    const avatarSize = quoted ? 34 : 42;
    const header = avatarSize + 24;
    const height = header + (headline.length + body.length) * lead + (headline.length && body.length ? 5 : 0)
        + (headline.length || body.length ? 10 : 0);
    if (height > 640) return null;

    const avatar = part.avatar && /^https:\/\/pbs\.twimg\.com\/profile_images\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(part.avatar)
        ? await (options.avatar ?? loadAvatar)(part.avatar).catch(() => null) : null;
    canvas.height = height * 2;
    ctx.scale(2, 2);
    ctx.beginPath();
    ctx.roundRect(.5, .5, width - 1, height - 1, 12);
    ctx.fillStyle = quoted ? c.quote : c.paper;
    ctx.fill();
    ctx.strokeStyle = c.edge;
    ctx.stroke();

    const r = avatarSize / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(pad + r, 12 + r, r, 0, Math.PI * 2);
    ctx.clip();
    if (avatar?.width && avatar.height) {
        const crop = Math.min(avatar.width, avatar.height);
        ctx.drawImage(avatar, (avatar.width-crop)/2, (avatar.height-crop)/2, crop, crop, pad, 12, avatarSize, avatarSize);
    } else {
        ctx.fillStyle = c.edge;
        ctx.fillRect(pad, 12, avatarSize, avatarSize);
        ctx.fillStyle = c.ink;
        ctx.font = font(17, true);
        ctx.textAlign = 'center';
        ctx.fillText([...byline][0], pad + r, 12 + r + 6);
    }
    ctx.restore();

    const x = pad + avatarSize + 10;
    const space = width - x - (quoted ? 90 : 58);
    ctx.font = font(quoted ? 16 : 17, true);
    ctx.fillStyle = c.ink;
    ctx.fillText(cut(ctx, name || (handle ? '@' + handle : 'X post'), space), x, 12 + r + (name && handle ? -2 : 6));
    if (name && handle) {
        ctx.fillStyle = c.quiet;
        ctx.font = font(15);
        ctx.fillText(cut(ctx, '@' + handle, space), x, 12 + r + 15);
    }
    if (quoted) {
        ctx.font = font(14, true);
        ctx.fillStyle = c.quiet;
        ctx.textAlign = 'right';
        ctx.fillText('Quoting', width - pad, 12 + r + 5);
        ctx.textAlign = 'left';
    } else {
        ctx.save();
        ctx.translate(width - pad - 22, 21);
        ctx.scale(.9, .9);
        ctx.fillStyle = c.ink;
        ctx.fill(mark);
        ctx.restore();
    }
    ctx.fillStyle = c.body;
    let y = header + size;
    ctx.font = font(size, true);
    for (const line of headline) {
        ctx.fillText(line, pad, y);
        y += lead;
    }
    if (headline.length) y += 5;
    ctx.font = font(size);
    for (const line of body) {
        ctx.fillText(line, pad, y);
        y += lead;
    }
    return { buffer: await canvas.encode('png'), alt };
}
