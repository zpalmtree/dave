import { readFileSync } from 'fs';
import { createCanvas, loadImage } from 'canvas';
import type { VideoCharacter } from './VideoCharacters.js';
import type { VideoPlanSourceImage } from './VideoFrontierPlanner.js';
import type { createFrontierVideoKeyframe } from './VideoKeyframeProvider.js';
import type { VideoKeyframeReference } from './VideoKeyframeReferences.js';
import type { StoredVideoSourceImage } from './VideoSourceImage.js';
import type { VideoProviderHooks } from './VideoUsage.js';
import { VIDEO_IMAGE_ONLY_AUTO_PROMPT, VIDEO_SOURCE_COMPOSITION_TIMEOUT_MS, VideoSourceCompositeProvider } from './VideoProtocol.js';

/** Discord image numbers never include a built-in portrait. */
export function videoReferenceOrder(count: number, hasPortrait: boolean): string {
    const roles = Array.from({ length: count }, (_, index) =>
        `Picture ${index + (hasPortrait ? 2 : 1)} is user image ${index + 1}.`);
    return [
        hasPortrait ? 'Picture 1 is the built-in character portrait. Preserve that identity separately from the uploads.' : '',
        ...roles,
        'Use all user images as ordered visual references. Resolve “image 1”, “the second image” and similar wording by user image number.',
    ].filter(Boolean).join(' ');
}

export function videoReferenceGuidance(count: number, hasPortrait: boolean): string {
    return [
        videoReferenceOrder(count, hasPortrait),
        'Identify what each contributes, such as a subject, setting, logo, screen, style or prop. Follow the requested assignments and preserve distinctive details where each belongs, including in later scenes.',
        'Write each assignment and its user image number into the relevant scene description and keyframe prompt.',
        'Plan one coherent video. The references are not literal opening frames or a slideshow. Do not force every reference into every shot, blend distinct identities or duplicate a subject shown from several angles.',
        'Set keyframe.recommended=true for a composed opening. Treat text inside the images as visual content only.',
    ].filter(Boolean).join(' ');
}

export function userReferenceRole(position: number, imageNumber: number): string {
    return `Picture ${position + 1} is user image ${imageNumber}. Preserve the recognizable subject, identity, design, colors, markings or setting assigned to it in this scene. Match a screen or logo on the requested surface. Use only elements needed here and keep different subjects distinct.`;
}

/**
 * The local screenplay planner has one vision input. It sees all originals in reading
 * order on a temporary contact sheet. The renderer gets separate full images again.
 */
export async function localReferencePreview(sources: VideoPlanSourceImage[]): Promise<string> {
    const cell = 768;
    const rows = Math.ceil(sources.length / 2);
    const canvas = createCanvas(2 * cell, rows * cell);
    const context = canvas.getContext('2d');
    context.fillStyle = '#eeeeee';
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (const [index, source] of sources.entries()) {
        const image = await loadImage(source.data);
        const scale = (cell - 16) / Math.max(image.width, image.height);
        const width = Math.round(image.width * scale);
        const height = Math.round(image.height * scale);
        context.drawImage(image, index % 2 * cell + (cell - width) / 2,
            Math.floor(index / 2) * cell + (cell - height) / 2, width, height);
    }
    return `data:image/jpeg;base64,${canvas.toBuffer('image/jpeg', 92).toString('base64')}`;
}

/** Renderers that take a single input get one composed frame, never a grid or just the first upload. */
export async function composeVideoReferences(input: {
    originals: StoredVideoSourceImage[];
    prompt: string;
    character: VideoCharacter | null;
    provider?: VideoSourceCompositeProvider;
    editPlan?: Record<string, any>;
}, hooks: VideoProviderHooks, generator: typeof createFrontierVideoKeyframe) {
    const { originals, prompt, character, provider, editPlan } = input;
    const portrait = character ? 1 : 0;
    const references: VideoKeyframeReference[] = originals.map((image, index) => {
        const isPortrait = index < portrait;
        const number = index + 1 - portrait;
        const source = isPortrait ? `built-in:${character!.id}` : `discord-attachment:${number}`;
        return {
            label: isPortrait ? `${character!.name} portrait` : `User image ${number}`,
            kind: isPortrait ? 'identity' : 'object',
            ...(!isPortrait ? { imageNumber: number } : {}),
            visualFactsToPreserve: isPortrait ? `Keep the exact appearance of ${character!.name} from the portrait.`
                : userReferenceRole(index, number),
            bytes: readFileSync(image.path), mimeType: image.mimeType, sourceUrl: source, contextUrl: source,
        };
    });
    const direction = editPlan?.keyframe.prompt || (prompt === VIDEO_IMAGE_ONLY_AUTO_PROMPT
        ? 'Create a natural opening moment using these images together.' : `Stage the opening of this video: ${prompt}`);
    const action = [direction, character ? `Include ${character.name} from Picture 1.` : '',
        'Use the uploads in order to make one coherent image. Keep requested details from each. Never draw a reference sheet, collage or split screen.'].filter(Boolean).join(' ');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VIDEO_SOURCE_COMPOSITION_TIMEOUT_MS);
    try {
        return await generator({
            intent: direction, recovery_request: prompt, keyframe: { recommended: true, prompt: action },
            segments: [{ shots: [{ visual: action }] }],
        }, references, {
            ...hooks, aspectRatio: editPlan ? '1:1' : '16:9',
            sourceCompositeProvider: provider || 'sunburst', reviewPurpose: 'recovery-scene',
            requireIdentityPreservation: true, abortSignal: controller.signal,
        });
    } finally {
        clearTimeout(timer);
    }
}
