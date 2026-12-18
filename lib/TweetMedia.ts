import { AttachmentBuilder, ComponentType } from 'discord.js';
import fetch from 'node-fetch';
import { discardMediaResponse } from './PublicMedia.js';
import type { TweetCard } from './TweetTranslation.js';
import { tweetMediaFilename } from './TwitterVideo.js';

// Keep the upload small even for a batch. Files share one deadline and
// download in parallel so unavailable media can't hold up the whole card.
export const tweetUploadBytes = 8 * 1024 * 1024;
const downloadMs = 900;

async function download(url: string, name: string, size: number, signal: AbortSignal, request: typeof fetch) {
    const res = await request(url, { redirect: 'error', size, signal });
    const ext = name.split('.').pop();
    const mime = ext === 'mp4' ? 'video/mp4' : 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
    const length = Number(res.headers.get('content-length'));
    if (res.status !== 200 || length > size || res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== mime) {
        discardMediaResponse(res);
        return null;
    }
    const bytes = await res.buffer().catch(() => {
        discardMediaResponse(res);
        return null;
    });
    if (!bytes?.length || bytes.length > size || (length && bytes.length !== length)) return null;
    return new AttachmentBuilder(bytes, { name });
}

// Discord can show the uploaded bylines while it is still fetching
// external gallery items. Send small originals in the same multipart
// request and retain the untouched URL version for a rejected upload.
export async function attachTweetMedia(card: TweetCard, request = fetch): Promise<TweetCard> {
    const components = structuredClone(card.components);
    const items = components.flatMap(c => c.type === ComponentType.Container ? c.components : c)
        .flatMap(c => c.type === ComponentType.MediaGallery ? c.items : [])
        .flatMap((item, index) => {
            if (item.spoiler || item.media.url.startsWith('attachment://')) return [];
            const name = tweetMediaFilename(index, item.media.url);
            return name ? [{ item, name }] : [];
        });
    if (!items.length || items.length > 4 || card.files.length + items.length > 10) return card;
    let remaining = tweetUploadBytes;
    for (const file of card.files) {
        if (!Buffer.isBuffer(file.attachment)) return card;
        remaining -= file.attachment.length;
    }
    const size = Math.floor(remaining / items.length);
    if (size <= 0) return card;
    const signal = AbortSignal.timeout(downloadMs);
    const files = await Promise.all(items.map(async ({ item, name }) => {
        const file = await download(item.media.url, name, size, signal, request).catch(() => null);
        if (file) item.media.url = 'attachment://' + name;
        return file;
    }));
    const uploads = files.filter((file): file is AttachmentBuilder => !!file);
    return uploads.length ? { ...card, components, files: [...card.files, ...uploads] } : card;
}
