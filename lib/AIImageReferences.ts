import type { Message } from 'discord.js';
import { fetchProcessableMessage } from './Privacy.js';
import { getImageURLsFromMessage } from './Utilities.js';
import { discardMediaResponse, fetchPublicMedia } from './PublicMedia.js';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const SUPPORTED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

// Text history can be cached without any of the images attached to the reply.
// Resolve the live message once, respecting opt-outs even when history is cached.
export async function readAIReply(msg: Message): Promise<{ message?: Message; error?: string }> {
    if (!msg.reference?.messageId) return {};
    try {
        return { message: await fetchProcessableMessage(msg, msg.reference.messageId) };
    } catch {
        return { error: 'I couldn’t read the message you replied to. Please send the prompt and reference images together in a new message.' };
    }
}

/** Text and image models share the same ordered list, including images in bot replies. */
export async function readAIImageContext(
    msg: Message,
    options: { includeImages?: boolean; includeEmbeds?: boolean } = {},
): Promise<{ message?: Message; imageURLs: string[]; error?: string }> {
    const reply = await readAIReply(msg);
    if (reply.error || options.includeImages === false) return { ...reply, imageURLs: [] };
    try {
        const imageURLs = getImageURLsFromMessage(msg, reply.message, {
            includeEmbeds: options.includeEmbeds, requireSupportedAttachments: true,
        });
        return { ...reply, imageURLs };
    } catch (error) {
        return { ...reply, imageURLs: [], error: error instanceof Error ? error.message : 'Could not read the image attachments.' };
    }
}

export interface InlineImage {
    mimeType: typeof SUPPORTED[number];
    data: string;
}

/** Keep the provider's visual input in prompt order. If a download fails, never
 * silently renumber the remaining references or turn an edit into text-to-image. */
export async function inlineImageReferences(urls: string[], download = fetchPublicMedia): Promise<InlineImage[]> {
    const images: InlineImage[] = [];
    for (const [index, url] of urls.entries()) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30_000);
        try {
            const response = await download(url, { signal: controller.signal, size: MAX_IMAGE_BYTES });
            try {
                const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
                const mimeType = SUPPORTED.find(type => type === contentType);
                if (!response.ok || !mimeType || Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) {
                    throw new Error('Invalid image response.');
                }
                const bytes = await response.buffer();
                if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error('Invalid image size.');
                images.push({ mimeType, data: bytes.toString('base64') });
            } finally {
                discardMediaResponse(response);
            }
        } catch {
            throw new Error(`Couldn’t read image ${index + 1} of ${urls.length}. Please reattach it as a PNG, JPEG, WebP or GIF up to 20 MiB.`);
        } finally {
            clearTimeout(timer);
        }
    }
    return images;
}
