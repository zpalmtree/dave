import { createCanvas, loadImage } from 'canvas';
import { inlineImageReferences } from './AIImageReferences.js';
import { anthropicPlannerImage } from './VideoPlannerImage.js';
import { PlanError, PlanPart } from './PersonalPlan.js';

// Resolve Discord media on the bot using the existing public-media checks. The workstation
// accepts only bytes, never URLs. Preserve the order of interleaved reference labels.
export async function planContent(input: any, claude = false): Promise<PlanPart[]> {
    if (typeof input === 'string') return [{ type: 'text', text: input }];
    const parts: PlanPart[] = [];
    for (const message of input) {
        if (message.role === 'system') continue; // supplied separately as instructions
        if (input.length > 1) parts.push({ type: 'text', text: message.role === 'assistant' ? 'Assistant:' : 'User:' });
        const content = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
        for (const part of content) {
            if (['input_text', 'output_text', 'text'].includes(part.type) && typeof part.text === 'string') {
                parts.push({ type: 'text', text: part.text });
            } else if (part.type === 'image' && part.source?.type === 'base64') {
                parts.push({ type: 'image', source: part.source });
            } else if (part.type === 'input_image' && typeof part.image_url === 'string') {
                const url = part.image_url;
                if (claude) {
                    parts.push(await anthropicPlannerImage(url));
                } else if (url.startsWith('data:')) {
                    const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url);
                    if (!match) throw new PlanError('invalid');
                    parts.push({ type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } });
                } else {
                    const [image] = await inlineImageReferences([url]);
                    parts.push({ type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data } });
                }
            } else throw new PlanError('invalid');
        }
    }
    return parts;
}

export function planImagePart(image: { mimeType: string; bytes: Buffer }): PlanPart {
    return { type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.bytes.toString('base64') } };
}

// The C2PA block can contain "<svg", which canvas mistakes for an SVG document.
// Skip that ancillary block only for decoding. Keep the original for unscaled PNG delivery.
function forDecoder(bytes: Buffer): Buffer {
    const chunks = [bytes.subarray(0, 8)];
    for (let start = 8; start + 12 <= bytes.length;) {
        const end = start + 12 + bytes.readUInt32BE(start);
        const type = bytes.toString('ascii', start + 4, start + 8);
        if (end > bytes.length) throw new PlanError('failed');
        if (type === 'IDAT') return Buffer.concat([...chunks, bytes.subarray(start)]);
        if (type !== 'caBX') chunks.push(bytes.subarray(start, end));
        start = end;
    }
    throw new PlanError('failed');
}

// Codex chooses the actual image dimensions. Keep the broker's canvas and Discord's file format.
export async function planImage(png: string | undefined, size?: string, jpeg = false): Promise<Buffer> {
    if (!png) throw new PlanError('failed');
    const bytes = Buffer.from(png, 'base64');
    if (bytes.length < 33 || bytes.length > 25 * 1024 * 1024 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
        || bytes.toString('ascii', 12, 16) !== 'IHDR'
        || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)
        || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 25_000_000) throw new PlanError('failed');
    const image = await loadImage(forDecoder(bytes));
    const [width, height] = size ? size.split('x').map(Number) : [image.width, image.height];
    if (!jpeg && width === image.width && height === image.height) return bytes;
    const canvas = createCanvas(width, height);
    const scale = Math.max(width / image.width, height / image.height);
    const w = image.width * scale, h = image.height * scale;
    canvas.getContext('2d').drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    return jpeg ? canvas.toBuffer('image/jpeg', 90) : canvas.toBuffer('image/png');
}
