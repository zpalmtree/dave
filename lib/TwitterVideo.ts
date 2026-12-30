import fetch from 'node-fetch';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { ComponentType, type ContainerComponent, type Message } from 'discord.js';
import { VIDEO_MAX_REFERENCE_IMAGES } from './VideoProtocol.js';
import type { SubmittedVideoSourceClip } from './VideoSourceClip.js';
import type { SubmittedVideoAttachmentSourceImage } from './VideoGeneration.js';

interface TwitterPostLink {
    id: string;
    mediaIndex?: number;
}

const POST_HOSTS = new Set([
    'twitter.com', 'www.twitter.com', 'mobile.twitter.com',
    'x.com', 'www.x.com', 'mobile.x.com',
    'fxtwitter.com', 'www.fxtwitter.com', 'd.fxtwitter.com', 'g.fxtwitter.com',
    'fixupx.com', 'www.fixupx.com', 'd.fixupx.com', 'g.fixupx.com',
    'vxtwitter.com', 'www.vxtwitter.com',
]);
const TEXT_URLS = /https?:\/\/[^\s<>"`]+/gi;

function twitterPostLink(value: string): TwitterPostLink | null {
    try {
        const url = new URL(value.replace(/[)\],.!?;:'\u2019]+$/, ''));
        if (!POST_HOSTS.has(url.hostname) || url.username || url.password || url.port) return null;
        const match = /^\/(?:[\w]+\/status|i\/web\/status|i\/status)\/(\d{2,20})(?:\/(?:(?:video|photo)\/)?([1-9]\d*))?\/?$/.exec(url.pathname);
        return match ? { id: match[1], ...(match[2] ? { mediaIndex: Number(match[2]) } : {}) } : null;
    } catch { return null; }
}

/** Keep post IDs and tracking parameters out of the video planner's prompt. */
export function stripTwitterPostLinks(text: string): string {
    return text.replace(TEXT_URLS, value => twitterPostLink(value)
        ? value.match(/[)\],.!?;:'\u2019]+$/)?.[0] || '' : value)
        .replace(/<>|\[([^\]]*)\]\(\)|\(\)/g, '$1').trim();
}

export function isTwitterVideoUrl(value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname === 'video.twimg.com'
            && !url.port && !url.username && !url.password && /\.mp4$/i.test(url.pathname);
    } catch { return false; }
}

type MessageWithLinks = {
    content?: string;
    embeds?: ReadonlyArray<{ url?: string | null }>;
    components?: Message['components'];
    author?: { id: string };
    client?: { user?: { id: string } | null };
};

// The first attachment identifies a post in a batch. For photos drawn into
// the PNG or uploaded separately, keep only public CDN keys so replies
// need no visible links, extra lookup or in-memory cache.
export const MAX_CARD_PHOTOS = 20;
const photoKeyPattern = String.raw`(?:\.(?:jpg|jpeg|png|webp)-[\w-]+)`;
const photoKeys = `${photoKeyPattern}{1,${MAX_CARD_PHOTOS}}`;
const validKeys = new RegExp('^' + photoKeys + '$');
const postFile = new RegExp(String.raw`^x-post-\d+-(\d{1,20})(${photoKeys}|\.z-[\w-]{1,220})?\.png$`);
const captionFile = /^x-caption-\d+-[01]-\d{1,20}\.png$/;
const albumFile = /^x-album-\d+-\d{1,20}\.jpg$/;
const pairFile = new RegExp(String.raw`^x-pair-\d+(${photoKeyPattern}{2})\.jpg$`);
const uploadedPhoto = /^x-media-\d+-([\w-]+)\.(jpg|jpeg|png|webp)$/;
const uploadedVideo = /^x-media-\d+\.mp4$/;

function photoKey(src: string) {
    if (!isTwitterImageUrl(src)) return null;
    const url = new URL(src);
    const key = /^\/media\/([\w-]+)(?:\.(\w+))?$/.exec(url.pathname);
    return key && { id: key[1], format: url.searchParams.get('format') || key[2], original: url.searchParams.get('name') === 'orig' };
}

// Retain the public photo key so image replies still resolve originals in
// gallery order, even after Discord replaces attachment:// with a CDN URL.
export function tweetMediaFilename(index: number, src: string) {
    if (isTwitterVideoUrl(src)) return `x-media-${index}.mp4`;
    const key = photoKey(src);
    if (!key?.original) return null;
    const name = `x-media-${index}-${key.id}.${key.format}`;
    return name.length <= 240 && uploadedPhoto.test(name) ? name : null;
}

function encodePhotoKeys(photos: string[]) {
    let keys = '';
    for (const src of photos) {
        const key = photoKey(src);
        if (!key) return null;
        keys += `.${key.format}-${key.id}`;
    }
    return keys;
}

// A frame may have a pair before or after other media. Keep its two
// original keys on the JPEG so it expands in place for image commands.
export function tweetPairFilename(index: number, photos: string[]) {
    if (photos.length !== 2) return null;
    const keys = encodePhotoKeys(photos);
    if (!keys) return null;
    const name = `x-pair-${index}${keys}.jpg`;
    return name.length <= 240 && pairFile.test(name) ? name : null;
}

export function tweetPostFilename(index: number, id: string, photos: string[]) {
    if (photos.length > MAX_CARD_PHOTOS) return null;
    const prefix = `x-post-${index}-${id}`;
    let keys = encodePhotoKeys(photos);
    if (keys === null) return null;
    // Album keys often share a long prefix. Compress just the public keys
    // when the plain list would overflow Discord's attachment filename.
    if (prefix.length + keys.length + 4 > 240 && photos.length > 8 && keys.length <= 1024) {
        keys = '.z-' + deflateRawSync(keys).toString('base64url');
    }
    const name = prefix + keys + '.png';
    return name.length <= 240 && postFile.test(name) ? name : null;
}

function originalKeys(keys = '') {
    if (!keys.startsWith('.z-')) return keys;
    try {
        const raw = inflateRawSync(Buffer.from(keys.slice(3), 'base64url'), {maxOutputLength: 1024}).toString();
        return validKeys.test(raw) ? raw : '';
    } catch {
        return '';
    }
}

function originalPhotoUrls(keys?: string) {
    return [...originalKeys(keys).matchAll(/\.(\w+)-([\w-]+)/g)].map(([, format, key]) =>
        `https://pbs.twimg.com/media/${key}.${format}?name=orig`);
}

export function isTweetPreviewFile(message: MessageWithLinks, name?: string | null) {
    return !!message.author?.id && message.author.id === message.client?.user?.id
        && !!name && (postFile.test(name) || captionFile.test(name) || albumFile.test(name) || pairFile.test(name) ||
            uploadedPhoto.test(name) || uploadedVideo.test(name));
}

type PreviewPart = ContainerComponent['components'][number] | Message['components'][number];
function attachmentFilename(url: string) {
    // A file with the same name on an external media host is just a photo.
    return /^(?:attachment:\/\/|https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\/attachments\/\d+\/\d+\/)([^/?]+)(?:\?|$)/.exec(url)?.[1] ?? '';
}

function galleryFile(part?: PreviewPart) {
    return part?.type === ComponentType.MediaGallery ? attachmentFilename(part.items[0]?.media.url ?? '') : '';
}

function captionSources(parts: readonly PreviewPart[]) {
    const post = postFile.exec(galleryFile(parts[0]));
    if (post) {
        const originals = originalPhotoUrls(post[2]).map(url => ({ media: { url }, spoiler: false }));
        const native = parts.slice(1).flatMap(part => part.type === ComponentType.MediaGallery &&
            !captionFile.test(galleryFile(part)) && !albumFile.test(galleryFile(part)) ? part.items : []);
        // Combined albums and older private buttons store the quote's keys
        // on the first byline. The linked author's media comes first.
        const album = parts.some(p => albumFile.test(galleryFile(p)) ||
            (p.type === ComponentType.ActionRow && p.components.some(c =>
                c.type === ComponentType.Button && c.customId?.startsWith('tweet:album:'))));
        return [{ link: { id: post[1] }, items: album ? [...native, ...originals] : [...originals, ...native] }];
    }
    // Older cards and the other themes use source links in a text footer.
    const galleries = parts.flatMap(part => {
        if (part.type !== ComponentType.MediaGallery) return [];
        const caption = /\/x-caption-\d+-[01]-(\d{1,20})\.png(?:\?|$)/.exec(part.items[0]?.media.url);
        return [{ captionId: caption?.[1], items: part.items }];
    });
    return parts.flatMap(part => {
        if (part.type !== ComponentType.TextDisplay || !/^-# \[View (post|quote)\]\(/.test(part.content)) return [];
        const sources = [...part.content.matchAll(/\[View (?:post|quote)\]\((https:\/\/x\.com\/\w+\/status\/\d+)\)/g)];
        return sources.flatMap((source, i) => {
            const url = source[1];
            const link = twitterPostLink(url);
            if (!link) return [];
            const index = galleries.findIndex(gallery => gallery.captionId === link.id);
            const next = index >= 0 ? galleries[index + 1] : undefined;
            // Original links belong only to the source preceding them.
            const segment = part.content.slice(source.index, sources[i + 1]?.index);
            const photos = segment.matchAll(/\[(?:Open (?:quoted )?image|(?:Image|Quoted image) [1-4])\]\((https:\/\/pbs\.twimg\.com\/media\/[^\s()]+)\)/g);
            const originals = [...photos].flatMap(([, original]) =>
                isTwitterImageUrl(original) ? [{ media: { url: original }, spoiler: false }] : []);
            const items = originals.length ? originals : next && !next.captionId ? next.items : [];
            return [{ link, items }];
        });
    });
}

// Top-level galleries start at a post attachment or, for older cards, end
// with a link footer. Keep quotes and continuation panels in the same group.
function previewCards(message: MessageWithLinks) {
    const cards: (readonly PreviewPart[])[] = [];
    let pending: PreviewPart[] = [];
    for (const part of message.components ?? []) {
        if (part.type === ComponentType.Container || part.type === ComponentType.Separator) {
            // Older tall photo posts put the quote in its own frame.
            // Its x-caption byline continues the preceding x-post.
            if (part.type === ComponentType.Container && postFile.test(galleryFile(pending[0])) &&
                captionFile.test(galleryFile(part.components[0]))) {
                pending.push(...part.components);
                continue;
            }
            if (pending.length && postFile.test(galleryFile(pending[0]))) cards.push(pending);
            pending = [];
            if (part.type === ComponentType.Container) cards.push(part.components);
        } else if (part.type === ComponentType.MediaGallery) {
            if (pending.length && postFile.test(galleryFile(part))) {
                cards.push(pending);
                pending = [];
            }
            pending.push(part);
        } else if (part.type === ComponentType.TextDisplay && part.content.startsWith('-# [View post](') && pending.length) {
            cards.push([...pending, part]);
            pending = [];
        }
    }
    if (pending.length && postFile.test(galleryFile(pending[0]))) cards.push(pending);
    return cards;
}

export function tweetPreviewImages(message: MessageWithLinks) {
    if (!message.author?.id || message.author.id !== message.client?.user?.id) return [];
    return previewCards(message).flatMap(card =>
        captionSources(card).flatMap(({items}) => items.flatMap(item => {
            if (item.spoiler) return [];
            const url = item.media.url;
            const filename = attachmentFilename(url);
            const pair = pairFile.exec(filename);
            if (pair) return originalPhotoUrls(pair[1]);
            const photo = uploadedPhoto.exec(filename);
            if (photo) return [`https://pbs.twimg.com/media/${photo[1]}.${photo[2]}?name=orig`];
            return isTwitterImageUrl(url) ? [url] : [];
        })));
}

// Components V2 messages have no content or legacy embeds. Read only our own
// bylines, preferring the quoted post when it owns the only gallery.
function previewLinks(message: MessageWithLinks): TwitterPostLink[] {
    if (!message.author?.id || message.author.id !== message.client?.user?.id) return [];
    const links: TwitterPostLink[] = [];
    for (const card of previewCards(message)) {
        const sources = captionSources(card);
        if (sources.length) {
            links.push((sources.find(source => source.items.length) ?? sources[0]).link);
            continue;
        }
        // In both the old divided cards and the new block quotes, the caption
        // immediately before the first gallery identifies its owner.
        const gallery = card.findIndex(c => c.type === ComponentType.MediaGallery);
        let heading = card[Math.max(0, gallery - 1)];
        // Cards with an avatar wrap the same byline in a section.
        if (heading?.type === ComponentType.Section) heading = heading.components[0];
        if (heading?.type !== ComponentType.TextDisplay) continue;
        // A name containing emoji sits before the linked handle on the same line.
        const match = /^(?:>>> |↳ )?\*\*(?:[^\[\]\n]+ )?\[[^\]\n]+\]\((https:\/\/x\.com\/\w+\/status\/\d+)\)/.exec(heading.content);
        const link = match && twitterPostLink(match[1]);
        if (link) links.push(link);
    }
    return links;
}

/** Resolve public post links without relying on Discord's embed preview. */
export async function twitterPostFromMessage(
    message: MessageWithLinks,
    fetcher: typeof fetch = fetch,
): Promise<TwitterPostSource | null> {
    const links = new Map<string, TwitterPostLink>();
    // Embeds can repeat or canonicalize a content URL; prefer explicit content.
    const contentLinks = (message.content || '').match(TEXT_URLS) || [];
    let candidates = contentLinks.map(twitterPostLink).filter((link): link is TwitterPostLink => Boolean(link));
    if (!candidates.length) {
        candidates = (message.embeds || []).map(embed => twitterPostLink(embed.url || ''))
            .filter((link): link is TwitterPostLink => Boolean(link));
    }
    if (!candidates.length) candidates = previewLinks(message);
    for (const link of candidates) links.set(`${link.id}:${link.mediaIndex || ''}`, link);
    if (!links.size) return null;
    if (links.size > 1) throw new Error('Use exactly one Twitter/X post link for the source.');
    const link = [...links.values()][0];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    let payload: any;
    try {
        const response = await fetcher(`https://api.fxtwitter.com/2/status/${link.id}`, {
            signal: controller.signal, redirect: 'error', size: 1024 * 1024,
            headers: { accept: 'application/json' },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        payload = await response.json();
        if (payload?.code !== 200 || payload?.status?.type === 'tombstone') throw new Error('Post unavailable');
    } catch {
        throw new Error('Could not fetch that Twitter/X post. The post may be private, deleted, or temporarily unavailable. Try again or attach the media directly.');
    } finally {
        clearTimeout(timeout);
    }
    const text = typeof payload.status?.text === 'string' ? payload.status.text.slice(0, 8000) : '';
    const media = payload.status?.media;
    const photos = [...(Array.isArray(media?.photos) ? media.photos : [])];
    const videos = [...(Array.isArray(media?.videos) ? media.videos : [])];
    if (!photos.length && !videos.length) {
        const cover = payload.status?.article?.cover_media?.media_info;
        const cardUrl = payload.status?.card?.image?.url;
        if (typeof cover?.original_img_url === 'string' && isTwitterImageUrl(cover.original_img_url)) {
            photos.push({ type: 'photo', url: cover.original_img_url });
        } else if (Array.isArray(cover?.video_info?.variants)) {
            const formats = cover.video_info.variants.filter((v: any) => typeof v?.url === 'string' && isTwitterVideoUrl(v.url));
            if (formats.length) videos.push({ type: cover.type === 'animated_gif' ? 'gif' : 'video', formats });
        } else if (typeof cardUrl === 'string' && isTwitterImageUrl(cardUrl)) {
            photos.push({ type: 'photo', url: cardUrl });
        }
    }
    const all = Array.isArray(media?.all) && media.all.length ? media.all : [...photos, ...videos];
    const selected = link.mediaIndex ? all[link.mediaIndex - 1] : null;
    if (link.mediaIndex && !selected) throw new Error('No video or photo was found at that media index.');
    if (selected?.type === 'photo' || (!link.mediaIndex && photos.length && !videos.length)) {
        // Our X card draws a post's photos as one image, so a reply means all of
        // them. Use them in post order, up to the limit for attached references.
        const images = (selected ? [selected] : photos)
            .filter((photo: any) => typeof photo?.url === 'string' && isTwitterImageUrl(photo.url))
            .slice(0, VIDEO_MAX_REFERENCE_IMAGES)
            .map((photo: any, index: number): SubmittedVideoAttachmentSourceImage => {
                const url = new URL(photo.url);
                const format = url.searchParams.get('format') || url.pathname.split('.').pop();
                const mime = format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
                return { url: photo.url, mime_type: mime, name: `twitter-${link.id}${index ? `-${index + 1}` : ''}.${format}` };
            });
        if (!images.length) throw new Error('That Twitter/X post has no downloadable photo. Attach the image directly.');
        return { text, clip: null, image: images.length === 1 ? images[0] : images };
    }
    let video: any;
    if (link.mediaIndex) {
        video = selected;
        if (video?.type !== 'video' && video?.type !== 'gif') video = null;
    } else {
        if (videos.length > 1) throw new Error('That post has multiple videos. Use a link ending in /video/1 (or /video/2, etc.) to select one.');
        video = videos[0];
    }
    if (!video) return { text, image: null, clip: null };
    const formats = Array.isArray(video.formats) ? video.formats : [];
    const best = formats.filter((format: any) => typeof format?.url === 'string' && isTwitterVideoUrl(format.url))
        .sort((a: any, b: any) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))[0];
    const url = best?.url || video.url;
    if (typeof url !== 'string' || !isTwitterVideoUrl(url)) {
        throw new Error('That Twitter/X post has no downloadable MP4 video. Attach the video directly.');
    }
    return { text, image: null, clip: { clip_url: url, name: `twitter-${link.id}${link.mediaIndex ? `-${link.mediaIndex}` : ''}.mp4` } };
}

export interface TwitterPostSource {
    text: string;
    /** An ordered array when the post has several photos. */
    image: SubmittedVideoAttachmentSourceImage | SubmittedVideoAttachmentSourceImage[] | null;
    clip: SubmittedVideoSourceClip | null;
}

/** Only actual post or link-card images on Twitter's CDN, never arbitrary hosts or profile images. */
export function isTwitterImageUrl(value: string): boolean {
    try {
        if (/\/\.\.?(?:\/|$)/.test(value)) return false;
        const url = new URL(value);
        const format = url.searchParams.get('format') || url.pathname.split('.').pop();
        return url.protocol === 'https:' && url.hostname === 'pbs.twimg.com'
            && !url.port && !url.username && !url.password
            && /^\/(?:media\/[a-zA-Z0-9_-]+|card_img\/\d+\/[a-zA-Z0-9_-]+)(?:\.(?:jpg|jpeg|png|webp))?$/.test(url.pathname)
            && ['jpg', 'jpeg', 'png', 'webp'].includes(format || '');
    } catch { return false; }
}

/** Strict video-only adapter for callers that explicitly require a clip. */
export async function twitterVideoFromMessage(
    message: MessageWithLinks,
    fetcher: typeof fetch = fetch,
): Promise<SubmittedVideoSourceClip | null> {
    const post = await twitterPostFromMessage(message, fetcher);
    if (!post) return null;
    if (!post.clip) throw new Error('No video was found in that Twitter/X post. Attach a video or use a post containing one.');
    return post.clip;
}
