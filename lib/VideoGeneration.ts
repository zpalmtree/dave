import { detectAnimatedPngs, isAnimatedPngAttachment } from './AnimatedPng.js';
import { publicVideoFromMessage, stripResolvedVideoLinks } from './PublicVideo.js';
import { readAIReply } from './AIImageReferences.js';
import { videoSourceAudioFromMessages, VIDEO_SOURCE_AUDIO_GUIDANCE, SubmittedVideoSourceAudio } from './VideoSourceAudio.js';
import { VideoStickerSourceImage, videoStickerSourceImage, videoStickerClip } from './VideoSticker.js';
import { describeVideoSourceExcerpt, extractVideoSourceRange, videoSourceRange, VideoSourceRange } from './VideoSourceExcerpt.js';
import { classifyVideoEditIntent, VideoEditMode } from './VideoEditIntent.js';
import {
    MEXIMUTT,
    VideoCharacter,
    videoCharacterCommandLabel,
    videoCharacterCast,
    videoCharacterEditLook,
    videoCharacterForCommand,
    videoCharacterPlannerGuidance,
} from './VideoCharacters.js';
import { VIDEO_CLIP_EXTENSIONS } from './VideoSourceClip.js';
import { withTyping } from './Typing.js';
import { isTweetPreviewFile, stripTwitterPostLinks, twitterPostFromMessage } from './TwitterVideo.js';
import { youtubeVideoFromMessage } from './YoutubeVideo.js';
import { gifVideoFromMessage, stripGifVideoLinks } from './GifVideo.js';
import { prepareVideoDelivery, VideoOutputFormat } from './VideoGifDelivery.js';
import { existsSync } from 'fs';
import { videoWorkflowArchive } from './VideoWorkflow.js';
import { handleWorkflowDownload, saveWorkflowDownload, workflowDownloadDirectory } from './VideoWorkflowDownload.js';
import fetch, { RequestInit, Response } from 'node-fetch';
import { Client, cleanContent, Message, MessageReaction, PermissionFlagsBits, User } from 'discord.js';

import { formatDiscordDateAndRelative } from './DiscordTime.js';
import {
    VIDEO_IMAGE_ONLY_AUTO_PROMPT,
    VIDEO_MAX_REFERENCE_IMAGES,
    VIDEO_MODELS,
    VIDEO_MUSE_PLANNER_NOTICE,
    VIDEO_QWEN_PLANNER_NOTICE,
    VIDEO_SOURCE_IMAGE_MAX_BYTES,
    VIDEO_SOURCE_IMAGE_MIME_TYPES,
    VIDEO_SOURCE_SUBMISSION_TIMEOUT_MS,
    VideoJobView,
    VideoModelId,
    VideoSourceCompositeProvider,
    discordVideoUploadLimitBytes,
    parsePauseDuration,
    sanitizeVideoWorkerText,
} from './VideoProtocol.js';
import { loadVideoSettings, VideoSettings } from './VideoSettings.js';
import { VideoStallAlert, VideoStallMonitor } from './VideoStallAlerts.js';
import { config } from './Config.js';
import { recordExternalTokenSpend, recordTokenSpend } from './TokenSpend.js';
import { VideoUsageEvent } from './VideoUsage.js';
import { classifyPromptTease } from './PromptTease.js';
import { tryDeleteReaction, tryReactMessage } from './Utilities.js';

interface BrokerState {
    worker_online: boolean;
    worker_busy: boolean;
    worker_id: string | null;
    current_job: string | null;
    paused_until: number | null;
    dispatch_paused?: boolean;
    preparation_busy?: boolean;
    active_jobs?: number;
    scheduler?: {
        mode?: 'normal' | 'draining' | 'enteringGaming' | 'gaming' | null;
        gaming_ready?: boolean;
    } | null;
    queued: number;
}

interface UsageEventsResponse {
    events: VideoUsageEvent[];
}

interface JobsResponse {
    jobs: VideoJobView[];
    state: BrokerState;
}

interface VideoStatsResponse {
    samples: number;
    models: Array<{
        model: VideoModelId;
        display_name: string;
        samples: number;
        total_seconds: { average: number | null; median: number | null };
        output_duration_average: number | null;
        seconds_per_output_second_average: number | null;
        segment_count_average: number | null;
        phases: Record<'planning' | 'first_frame' | 'generator' | 'compression' | 'upload' | 'discord_delivery', number | null>;
        gpu: {
            vram_peak_average_mb: number | null;
            utilization_average_percent: number | null;
            power_average_watts: number | null;
        };
        cold_starts: number;
        bottlenecks: Array<{
            source: string;
            name: string;
            average_seconds: number | null;
            samples: number;
        }>;
        latest_environment: {
            planner_model: string | null;
            keyframe_provider: string | null;
            keyframe_model: string | null;
        };
    }>;
}

class BrokerError extends Error {
    constructor(message: string, public readonly status: number) {
        super(message);
    }
}

function shortJobId(id: string): string {
    return id.slice(0, 8);
}

export const VIDEO_CANCEL_REACTION = '❌';

export function isVideoCancellationReaction(
    reaction: Pick<MessageReaction, 'emoji'>,
    user: Pick<User, 'id'>,
    requesterId: string,
): boolean {
    return reaction.emoji.name === VIDEO_CANCEL_REACTION && user.id === requesterId;
}

function videoJobCanBeCancelled(job: Pick<VideoJobView, 'status'>): boolean {
    return !['cancelling', 'cancelled', 'delivered', 'failed'].includes(job.status);
}

function truncatePrompt(prompt: string, length = 180): string {
    const safeLength = Math.max(0, Math.floor(length));
    if (prompt.length <= safeLength) return prompt;
    if (safeLength === 0) return '';
    if (safeLength === 1) return '…';
    return `${prompt.slice(0, safeLength - 1)}…`;
}

const DISCORD_MESSAGE_CONTENT_LIMIT = 1999;

function promptWithoutLinkPreviews(prompt: string): string {
    // Suppress previews per link so the generated video attachment still plays
    // inline. Preserve links that already use Discord's <URL> syntax.
    return prompt.replace(/<https?:\/\/[^\s<>]+>|https?:\/\/[^\s<>]+/gi, match => {
        if (match.startsWith('<')) return match;
        // Leave closing Markdown link delimiters and sentence punctuation outside.
        let url = match.replace(/[\].,!?;:]+$/, '');
        while (url.endsWith(')') && (url.match(/\)/g) || []).length > (url.match(/\(/g) || []).length) {
            url = url.slice(0, -1);
        }
        return `<${url}>${match.slice(url.length)}`;
    });
}

function formatVideoReplyWithFullPrompt(
    prefix: string,
    job: VideoJobView,
): string {
    const direction = promptWithoutLinkPreviews(videoJobDirection(job));
    // Discord's multiline quote keeps blank lines and later paragraphs inside
    // the prompt instead of making them look like the bot's own commentary.
    const separator = direction.includes('\n') ? '\n>>> ' : '\n> ';
    // Reserve the status before the repeated prompt: cutting status text can
    // split a Discord timestamp or hide the reason a job is waiting.
    const availableBodyLength = DISCORD_MESSAGE_CONTENT_LIMIT - separator.length;
    const displayedPrefix = truncatePrompt(prefix, Math.max(0, availableBodyLength - 1));
    const displayedDirection = truncatePrompt(
        direction,
        Math.max(0, availableBodyLength - displayedPrefix.length),
    ).replace(/<https?:\/\/[^>]*$/i, '…'); // Never leave a truncated URL unsuppressed.
    return `${displayedPrefix}${separator}${displayedDirection}`;
}

const DEFAULT_SINGLE_VIDEO_RESPONDER_CHANNEL_ID = '483470443001413675';
const DEFAULT_SINGLE_VIDEO_RESPONDER_BOT_ID = '446154284514541579';

function singleResponderChannelId(): string {
    return process.env.VIDEO_SINGLE_RESPONDER_CHANNEL_ID
        || DEFAULT_SINGLE_VIDEO_RESPONDER_CHANNEL_ID;
}

function singleResponderBotId(): string {
    return process.env.VIDEO_SINGLE_RESPONDER_BOT_ID
        || DEFAULT_SINGLE_VIDEO_RESPONDER_BOT_ID;
}

export function singleVideoResponderGate(msg: Message): { canAccess: boolean; error?: string } {
    if (msg.channel.id !== singleResponderChannelId()) {
        return { canAccess: true };
    }
    return msg.client.user?.id === singleResponderBotId()
        ? { canAccess: true }
        : { canAccess: false };
}

export function canViewGlobalVideoQueue(msg: Message): boolean {
    if (msg.channel.id !== singleResponderChannelId()) return false;
    if (msg.author.id === config.god) return true;
    return Boolean(msg.member?.permissions.has(PermissionFlagsBits.ManageMessages));
}

export function formatVideoRuntime(seconds: number | null | undefined): string | null {
    if (!Number.isFinite(seconds) || Number(seconds) <= 0) return null;
    let remaining = Math.max(1, Math.round(Number(seconds)));
    const hours = Math.floor(remaining / 3600);
    remaining %= 3600;
    const minutes = Math.floor(remaining / 60);
    remaining %= 60;
    const parts: string[] = [];
    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    if (remaining || parts.length === 0) parts.push(`${remaining}s`);
    return parts.join(' ');
}

function displayedVideoPrompt(prompt: string): string {
    const legacyPrefix = 'Context from the replied message:\n';
    const legacyMarker = '\n\nCurrent instruction (takes priority):\n';
    if (!prompt.startsWith(legacyPrefix)) return prompt;
    const instructionAt = prompt.lastIndexOf(legacyMarker);
    if (instructionAt < 0) return prompt;
    return prompt.slice(instructionAt + legacyMarker.length).trim() || prompt;
}

function videoModelDisplayName(model: unknown): string {
    return (VIDEO_MODELS as Record<string, { displayName: string }>)[String(model)]?.displayName
        || 'Retired video model';
}

function videoJobDisplayName(job: Pick<VideoJobView, 'model' | 'command_variant'>): string {
    return videoCharacterCommandLabel(job.command_variant) || videoModelDisplayName(job.model);
}

export function videoSourceDescription(job: Pick<VideoJobView, 'command_variant'
    | 'source_kind' | 'source_image_count' | 'has_source_video' | 'has_source_image' | 'has_source_audio' | 'composed_song' | 'composed_score' | 'source_excerpt'>, rangeHint = false): string {
    const star = (videoCharacterForCommand(job.command_variant) || MEXIMUTT).name;
    const references = job.source_image_count && job.source_image_count > 1 ? `${job.source_image_count} reference images` : '';
    const descriptions: Record<string, string> = {
        video_edit: 'Editing your video',
        video_frame: 'Using a frame from your video',
        image: references ? `Using ${references}` : 'Using your image',
        preset: `Starring ${star}`,
        preset_image: `Combining ${star} with ${references || 'your image'}`,
        preset_video_frame: `Combining ${star} with a frame from your video`,
    };
    const excerpt = job.source_excerpt;
    const source = job.has_source_video
        ? (excerpt ? `Editing ${describeVideoSourceExcerpt(excerpt, 'video')}` : descriptions.video_edit)
        : descriptions[job.source_kind || ''] || (job.has_source_image ? 'Using a reference image' : '');
    const song = !job.has_source_audio ? '' : job.composed_score ? 'Scoring an original soundtrack'
        : job.composed_song ? 'Singing an original song'
        : excerpt ? `Lip-syncing to ${describeVideoSourceExcerpt(excerpt, 'song')}` : 'Lip-syncing to your song';
    const hint = rangeHint && excerpt && excerpt.chosen !== 'range' ? ' (add a range like 1:05-1:35 to pick another part)' : '';
    return [source, job.has_source_video && references, song].filter(Boolean).join(' · ') + hint;
}

export function videoJobDirection(job: Pick<VideoJobView, 'prompt' | 'planned_intent'>): string {
    if (job.prompt !== VIDEO_IMAGE_ONLY_AUTO_PROMPT) return displayedVideoPrompt(job.prompt);
    const intent = sanitizeVideoWorkerText(job.planned_intent, '', 1000).trim();
    return intent || 'Choosing a scene to bring this to life.';
}

// The worker's runtime restarts with each lease, so a recovery job that is
// re-leased between scenes reports only its final pass. Report the wall time
// since the request (or since a regenerate restarted it) and the GPU render
// time summed across every lease.
function completedVideoTiming(job: Pick<VideoJobView,
    'runtime_seconds' | 'render_seconds' | 'created_at' | 'started_at' | 'completed_at' | 'delivery_revision'>): string | null {
    const since = job.delivery_revision ? job.started_at ?? job.created_at : job.created_at;
    const wall = formatVideoRuntime(Number(job.completed_at) - Number(since))
        || formatVideoRuntime(job.runtime_seconds);
    if (!wall) return null;
    const rendering = formatVideoRuntime(job.render_seconds);
    return `took **${wall}**${rendering ? ` (${rendering} rendering)` : ''}`;
}

// Omit commandContent for a concise standalone formatter preview. At delivery,
// null means the command is unavailable, so the post must carry its own context.
export function completedVideoPost(job: VideoJobView, commandContent?: string | null): string {
    const timing = completedVideoTiming(job);
    const notice = sanitizeVideoWorkerText(job.generation_notice, '', 1000).trim();
    const result = `Video **${shortJobId(job.id)}** complete${
        timing ? ` — ${timing}` : ''
    }.${notice ? `\n${notice}` : ''}`;
    // A bare command inherits its idea from the replied message or an image.
    // Provider/range options alone don't give readers that idea either.
    const commandBody = commandContent?.trim().replace(/^\S+\s*/, '')
        .replace(/^--image-provider(?:=|\s+)(?:grok|sunburst)(?:\s+|$)/i, '') || '';
    const needsContext = commandContent === null
        || (commandContent !== undefined && !extractVideoSourceRange(commandBody).prompt.trim());
    return needsContext ? formatVideoReplyWithFullPrompt(result, job) : result;
}

function isCompletedVideoPost(content: string | undefined, job: VideoJobView): boolean {
    return Boolean(content?.includes(`Video **${shortJobId(job.id)}** complete`)
        || content?.includes(`video **${shortJobId(job.id)}** is ready`));
}

export function completedVideoAttachmentName(job: VideoJobView, format: VideoOutputFormat = job.output_format || 'mp4'): string {
    // Discord hides attachments whose filename starts with SPOILER_.
    const teased = sanitizeVideoWorkerText(job.prompt_tease, '', 120).trim();
    return `${teased ? 'SPOILER_' : ''}${job.model}-${shortJobId(job.id)}.${format}`;
}

function videoFailureDetail(job: VideoJobView, maxLength: number): string {
    const error = sanitizeVideoWorkerText(job.error, 'Unknown worker error.', maxLength);
    if (/out of memory|CUDA.*(?:memory|alloc)|VRAM/i.test(error)) return 'There wasn’t enough graphics memory to finish. Please try again later.';
    if (/timed? out|timeout/i.test(error)) return 'This took too long to finish. Please try again.';
    if (/exited with code|worker failure|unknown worker error|traceback|\[local file\]/i.test(error)) {
        return 'Something went wrong while making your video. Please try again.';
    }
    return error;
}

export function failedVideoPost(job: VideoJobView): string {
    const error = videoFailureDetail(job, 1500);
    return formatVideoReplyWithFullPrompt(
        `${videoJobDisplayName(job)} video **${shortJobId(job.id)}** failed.\n${error}`,
        job,
    );
}

export interface SubmittedVideoAttachmentSourceImage {
    url: string;
    mime_type: typeof VIDEO_SOURCE_IMAGE_MIME_TYPES[number];
    bytes?: number;
    name: string;
}

export interface SubmittedVideoPresetSourceImage {
    /** A built-in character's id. */
    preset: string;
}

export interface SubmittedVideoClipSourceImage {
    clip_url: string;
    source_page_url?: string;
    name: string;
    bytes?: number;
}

type SubmittedVideoStill =
    | SubmittedVideoAttachmentSourceImage
    | SubmittedVideoAttachmentSourceImage[]
    | VideoStickerSourceImage;

export type SubmittedVideoAttachmentOrClipSourceImage = SubmittedVideoStill | SubmittedVideoClipSourceImage;

export type SubmittedVideoSourceImage =
    | SubmittedVideoAttachmentOrClipSourceImage
    | SubmittedVideoPresetSourceImage;

function inferredImageMime(name: string | null | undefined): string | null {
    const extension = name?.split('.').pop()?.toLowerCase();
    if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
    if (extension === 'png') return 'image/png';
    if (extension === 'webp') return 'image/webp';
    if (extension === 'gif') return 'image/gif';
    return null;
}

// Discord's AttachmentFlags.IsAnimated; still WebPs remain starting images.
function isAnimatedWebpAttachment(attachment: { contentType?: string | null; name?: string | null; flags?: unknown }): boolean {
    const mime = attachment.contentType?.split(';')[0].toLowerCase();
    const flags = attachment.flags as { bitfield?: number } | number | null | undefined;
    const bits = Number(typeof flags === 'object' ? flags?.bitfield : flags) || 0;
    return (mime === 'image/webp' || inferredImageMime(attachment.name) === 'image/webp') && (bits & 32) !== 0;
}

function videoStillAttachments(msg: Message) {
    return [...msg.attachments.values()].filter(attachment => {
        if (isTweetPreviewFile(msg, attachment.name)) return false;
        const mime = attachment.contentType?.split(';')[0].toLowerCase();
        if (mime === 'image/gif' || inferredImageMime(attachment.name) === 'image/gif') return false;
        if (isAnimatedWebpAttachment(attachment) || isAnimatedPngAttachment(attachment)) return false;
        return Boolean(mime?.startsWith('image/') || inferredImageMime(attachment.name));
    });
}

/** Keep the single-image wire format. An ordered array means the inputs are references for one video. */
export function videoSourceImageFromMessage(msg: Message, reply?: Message | null): SubmittedVideoStill | null {
    const candidates = videoStillAttachments(msg);
    if (!candidates.length) {
        const stickers = [...(msg.stickers?.values() || [])];
        if (stickers.length > 1) throw new Error('Please send just one sticker for the starting image.');
        if (!stickers.length) return null;
        const sticker = stickers[0];
        const descriptor = videoStickerSourceImage({ sticker_id: sticker.id, sticker_format: sticker.format, name: sticker.name });
        // Animated stickers are clips (videoClipSourceImageFromMessage), like GIF attachments.
        return videoStickerClip(descriptor) ? null : descriptor;
    }
    if (reply) candidates.push(...videoStillAttachments(reply));
    const images: SubmittedVideoAttachmentSourceImage[] = [];
    for (const attachment of candidates) {
        if (images.some(image => image.url === attachment.url)) continue;
        if (images.length === VIDEO_MAX_REFERENCE_IMAGES) {
            throw new Error(`Use up to ${VIDEO_MAX_REFERENCE_IMAGES} reference images across your command and the message you reply to.`);
        }
        const mime = attachment.contentType?.split(';')[0].toLowerCase() || inferredImageMime(attachment.name);
        const subject = candidates.length > 1 ? `Image ${images.length + 1}` : 'Your image';
        if (!VIDEO_SOURCE_IMAGE_MIME_TYPES.includes(mime as any)) {
            throw new Error(`${subject} must be a PNG, JPEG, or WebP file.`);
        }
        if (!attachment.size || attachment.size > VIDEO_SOURCE_IMAGE_MAX_BYTES) {
            throw new Error(`${subject} must be no larger than ${VIDEO_SOURCE_IMAGE_MAX_BYTES / 1024 / 1024} MiB.`);
        }
        images.push({ url: attachment.url, mime_type: mime as SubmittedVideoAttachmentSourceImage['mime_type'],
            bytes: attachment.size, name: attachment.name || 'start-frame' });
    }
    return images.length === 1 ? images[0] : images;
}

/** The broker extracts a representative frame from the clip with ffmpeg. */
export function videoClipSourceImageFromMessage(msg: Message): SubmittedVideoClipSourceImage | null {
    const clips = [...msg.attachments.values()].filter(attachment => {
        if (isTweetPreviewFile(msg, attachment.name)) return false;
        const mime = attachment.contentType?.split(';')[0].toLowerCase();
        const extension = attachment.name?.split('.').pop()?.toLowerCase();
        if (extension === 'webp' || mime === 'image/webp') return isAnimatedWebpAttachment(attachment);
        if (isAnimatedPngAttachment(attachment)) return true;
        if (extension === 'png' || extension === 'apng') return false;
        return Boolean(mime === 'image/gif' || mime?.startsWith('video/') || (extension && VIDEO_CLIP_EXTENSIONS.has(extension)));
    });
    if (clips.length > 1) {
        throw new Error('Please attach just one video clip.');
    }
    if (!clips.length) {
        const stickers = [...(msg.stickers?.values() || [])];
        if (msg.attachments.size || stickers.length !== 1) return null;
        const sticker = stickers[0];
        return videoStickerClip(videoStickerSourceImage({ sticker_id: sticker.id, sticker_format: sticker.format, name: sticker.name }));
    }
    const attachment = clips[0];
    const mime = attachment.contentType?.split(';')[0].toLowerCase();
    // An animated PNG is named .apng so the broker decodes every frame, not just the first.
    const name = mime === 'image/gif' && !/\.gif$/i.test(attachment.name || '') ? 'clip.gif'
        : isAnimatedWebpAttachment(attachment) && !/\.webp$/i.test(attachment.name || '') ? 'clip.webp'
        : isAnimatedPngAttachment(attachment) ? `${(attachment.name || 'clip').replace(/\.a?png$/i, '') || 'clip'}.apng`
        : attachment.name || 'clip';
    return { clip_url: attachment.url, name, bytes: attachment.size };
}

export function videoAttachmentImageFromMessages(
    commandMessage: Message,
    referencedMessage: Message | null,
): SubmittedVideoStill | null {
    return videoSourceImageFromMessage(commandMessage, referencedMessage)
        || (referencedMessage && videoSourceImageFromMessage(referencedMessage));
}

export function videoClipFromMessages(
    commandMessage: Message,
    referencedMessage: Message | null,
): SubmittedVideoClipSourceImage | null {
    for (const message of [commandMessage, referencedMessage]) {
        if (!message) continue;
        const clip = videoClipSourceImageFromMessage(message);
        if (clip) return clip;
    }
    return null;
}

/** Stills on the command can be supplemented by reply stills. A command clip
 * still takes precedence over media on the reply. */
export function videoSourceImageFromMessages(
    commandMessage: Message,
    referencedMessage: Message | null,
): SubmittedVideoAttachmentOrClipSourceImage | null {
    for (const message of [commandMessage, referencedMessage]) {
        if (!message) continue;
        const source = videoSourceImageFromMessage(message, message === commandMessage ? referencedMessage : null)
            || videoClipSourceImageFromMessage(message);
        if (source) return source;
    }
    return null;
}

/** Resolve each message in precedence order, preserving explicit attachments. */
export async function videoSourcesFromMessages(
    commandMessage: Message,
    referencedMessage: Message | null,
    replacement: boolean,
    resolveLink = twitterPostFromMessage,
    resolveGif = gifVideoFromMessage,
    resolvePublic = publicVideoFromMessage,
): Promise<{ image: SubmittedVideoAttachmentOrClipSourceImage | null; clip: SubmittedVideoClipSourceImage | null; postText?: string }> {
    let postText = '';
    let image = replacement ? videoAttachmentImageFromMessages(commandMessage, referencedMessage) : null;
    for (const message of [commandMessage, referencedMessage]) {
        if (!message) continue;
        if (!replacement) {
            const attachment = videoSourceImageFromMessage(message, message === commandMessage ? referencedMessage : null);
            if (attachment) return { image: attachment, clip: null, ...(postText ? { postText } : {}) };
        }
        // A YouTube link is only an edit's source footage; elsewhere it can name a song to sing.
        const attachedClip = videoClipSourceImageFromMessage(message);
        const post = attachedClip ? null : await resolveLink(message);
        if (post?.text) postText = [postText, post.text].filter(Boolean).join('\n\n');
        const context = postText ? { postText } : {};
        if (post?.image) {
            if (!replacement) return { image: post.image, clip: null, ...context };
            image ||= post.image;
        }
        const clip = attachedClip || post?.clip || await resolveGif(message)
            || (replacement ? youtubeVideoFromMessage(message) : null) || await resolvePublic(message);
        if (clip) return replacement ? { image, clip, ...context } : { image: clip, clip: null, ...context };
    }
    return { image, clip: null, ...(postText ? { postText } : {}) };
}

export function videoReplacementUsesPreset(prompt: string, character: VideoCharacter): boolean {
    const names = [character.id, ...(character.presetAliases || []), ...(character.replacementNames || [])]
        .sort((a, b) => b.length - a.length)
        .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
    return !prompt.trim() || new RegExp(`^(?:${names.join('|')})\\b`, 'i').test(prompt.trim());
}

export function isVideoClipSourceImage(
    source: SubmittedVideoSourceImage | null,
): source is SubmittedVideoClipSourceImage {
    return Boolean(source && 'clip_url' in source);
}

export const VIDEO_CLIP_FRAME_PLANNER_GUIDANCE = 'The starting image is a frame from partway through a video clip the user attached, not a standalone picture. Treat it as representative of what that footage shows.';

// Planners require every number in a prompt to appear in the plan, so Discord
// mention and emoji IDs must never reach them. Unresolvable mentions become
// neutral placeholders rather than raw IDs.
export function videoPromptPlainText(text: string, channel?: Message['channel']): string {
    let resolved = text;
    if (channel) {
        try { resolved = cleanContent(text, channel); }
        catch { resolved = text; }
    }
    return resolved
        .replace(/<a?:(\w+):\d{17,20}>/g, ':$1:')
        .replace(/<\/([^:<>]+):\d{17,20}>/g, '/$1')
        .replace(/<@!?\d{17,20}>/g, '@someone')
        .replace(/<@&\d{17,20}>/g, '@role')
        .replace(/<#\d{17,20}>/g, '#channel')
        .replace(/<t:(-?\d{1,13})(?::[tTdDfFR])?>/g, (match, seconds: string) => {
            const date = new Date(Number(seconds) * 1000);
            return Number.isNaN(date.getTime()) ? match : date.toLocaleDateString('en-US', {
                year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
            });
        });
}

export function videoPromptFromMessages(
    commandPrompt: string,
    referencedMessage: Pick<Message, 'content'> & Partial<Pick<Message, 'channel'>> | null,
    channel?: Message['channel'],
    postText = '',
    source?: SubmittedVideoClipSourceImage | null,
): string {
    const current = videoPromptPlainText(stripGifVideoLinks(stripTwitterPostLinks(stripResolvedVideoLinks(commandPrompt, source))), channel).trim();
    let referenced = [videoPromptPlainText(stripGifVideoLinks(stripTwitterPostLinks(stripResolvedVideoLinks(referencedMessage?.content || '', source))), referencedMessage?.channel).trim(),
        postText ? `Twitter/X post text (source context):\n${videoPromptPlainText(postText, channel)}` : ''].filter(Boolean).join('\n\n');
    const contextHeading = 'Context from the replied message:\n';
    const instructionHeading = '\n\nCurrent instruction (takes priority):\n';
    // The broker caps prompts at 4,000 characters. A long post must not push
    // the user's higher-priority instruction past that limit.
    if (postText) referenced = referenced.slice(0, Math.max(0, 4000 - (current
        ? current.length + contextHeading.length + instructionHeading.length : 0)));
    if (current && referenced) {
        return `${contextHeading}${referenced}${instructionHeading}${current}`;
    }
    return current || referenced;
}

const VIDEO_REPLY_CHAIN_MAX_EARLIER_MESSAGES = 3;
const VIDEO_REPLY_CHAIN_MESSAGE_MAX_CHARS = 400;

/** Messages the replied-to message was itself answering, oldest first. */
export async function fetchEarlierVideoReplyChain(referencedMessage: Message | null): Promise<Message[]> {
    const earlier: Message[] = [];
    let current = referencedMessage;
    while (current && earlier.length < VIDEO_REPLY_CHAIN_MAX_EARLIER_MESSAGES) {
        current = (await readAIReply(current)).message || null;
        if (current) earlier.unshift(current);
    }
    return earlier;
}

// The prompt is checked for verbatim quotes, numbers, and durations by both
// planners, so earlier chain messages travel as planner guidance instead.
export function videoReplyChainGuidance(
    earlierMessages: Array<Pick<Message, 'content'> & Partial<Pick<Message, 'channel'>>>,
): string {
    const texts = earlierMessages
        .map(message => truncatePrompt(
            videoPromptPlainText(String(message.content || ''), message.channel).replace(/\s+/g, ' ').trim(),
            VIDEO_REPLY_CHAIN_MESSAGE_MAX_CHARS,
        ))
        .filter(Boolean);
    if (!texts.length) return '';
    return [
        'Reply-chain background, for context only: the message this request replies to was continuing an earlier Discord conversation.',
        `Earlier messages, oldest first: ${texts.map((text, index) => `(${index + 1}) ${text}`).join(' ')}`,
        'Use them to understand what the request is responding to and its tone. The user request alone defines what to show and say; do not recite, caption, or require the wording or numbers of these earlier messages.',
    ].join(' ');
}

function percentage(value: number | null): string {
    if (value === null) return '';
    return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

function pauseText(until: number | null): string {
    return until ? ` Video generation resumes ${formatDiscordDateAndRelative(until)}.` : '';
}

function roughRuntimeRange(job: Pick<VideoJobView, 'estimate_low_seconds' | 'estimate_high_seconds'>): string {
    const low = formatVideoRuntime(job.estimate_low_seconds) || 'a few minutes';
    const high = formatVideoRuntime(job.estimate_high_seconds) || low;
    return low === high ? low : `${low}–${high}`;
}

function completionEstimate(job: VideoJobView, rough: boolean): string {
    if (job.expected_finish_at) {
        return ` ${rough ? 'Roughly ready' : 'Should be ready'} ${formatDiscordDateAndRelative(job.expected_finish_at)}.`;
    }
    const waiting = job.status === 'queued' || job.status === 'leased'
        || job.gpu_queue_state === 'queued' || job.gpu_queue_state === 'submitting';
    return ` Usually takes **${roughRuntimeRange(job)}** ${waiting ? 'once it starts' : 'in total'}.`;
}

export function initialVideoRequestStatus(model: VideoModelId, commandVariant?: string, referenceCount = 0): string {
    const definition = VIDEO_MODELS[model];
    const fallback = roughRuntimeRange({
        estimate_low_seconds: definition.fallbackLowSeconds,
        estimate_high_seconds: definition.fallbackHighSeconds,
    });
    const name = videoJobDisplayName({ model, command_variant: commandVariant });
    const references = referenceCount > 1 ? ` with ${referenceCount} reference images` : '';
    return `Got it! Getting your ${name} video ready${references}. Usually takes **${fallback}**, plus any queue time.`;
}

export function formatVideoJob(job: VideoJobView): string {
    const source = videoSourceDescription(job, true);
    const plannerNotices = [VIDEO_MUSE_PLANNER_NOTICE, VIDEO_QWEN_PLANNER_NOTICE]
        .filter(notice => job.generation_notice?.includes(notice));
    const head = `**${videoJobDisplayName(job)} · ${shortJobId(job.id)}**${source ? ` · ${source}` : ''}`
        + plannerNotices.map(notice => ` · ${notice}`).join('');
    if (job.status === 'queued') {
        const position = job.queue_position ? `**#${job.queue_position} in line.**` : '**In line.**';
        if (job.paused_until) return `${head}\n${position}${pauseText(job.paused_until)} Usually takes **${roughRuntimeRange(job)}** once it starts.`;
        if (job.dispatch_paused) return `${head}\n${position} Video creation is paused. Usually takes **${roughRuntimeRange(job)}** once it starts.`;
        if (!job.worker_online) return `${head}\n${position} The GPU is offline. Your request is saved. Usually takes **${roughRuntimeRange(job)}** once it starts.`;
        return `${head}\n${position}${completionEstimate(job, true)} Estimates may change.`;
    }
    if (job.status === 'running_disconnected') {
        return `${head}\nThe GPU lost its connection. Your request is saved and will resume or retry when it reconnects.`;
    }
    // Controls take precedence over an old queue position or progress update.
    if (job.status === 'cancelling') return `${head}\nCancelling your video…`;
    if (job.status === 'pausing') return `${head}\nPausing your video. Your request will stay in line.${pauseText(job.paused_until)}`;
    if (job.status === 'uploading') return `${head}\n**Sending your video…**`;
    if (['leased', 'planning', 'running'].includes(job.status)) {
        const rough = !job.estimate_ready || !job.worker_online || Boolean(job.paused_until)
            || job.gpu_queue_state === 'submitting' || job.gpu_queue_state === 'queued';
        const timing = completionEstimate(job, rough);
        if (job.gpu_queue_state === 'submitting') {
            return `${head}\n**Getting in line to make your video.**${timing}`;
        }
        if (job.gpu_queue_state === 'queued') {
            const ahead = job.gpu_queue_jobs_ahead != null
                ? ` **${job.gpu_queue_jobs_ahead}** ${job.gpu_queue_jobs_ahead === 1 ? 'task' : 'tasks'} ahead.`
                : job.gpu_queue_position ? ` **#${job.gpu_queue_position} in line.**` : '';
            return `${head}\n**Waiting for the GPU.**${ahead}${timing} The wait may change.${gpuBlockText(job)}`;
        }
        if (job.status === 'planning') return `${head}\n**Planning your video.**${timing}`;
        const progress = percentage(job.progress);
        const segment = job.segment_index && job.segment_count && job.segment_count > 1
            ? ` Part **${job.segment_index}/${job.segment_count}**.` : '';
        return `${head}\n**Making your video${progress ? ` — about ${progress} done` : ''}.**${segment}${timing}${pauseText(job.paused_until)}`;
    }
    if (job.status === 'ready') return `${head}\nYour video is ready. Sending it now…`;
    if (job.status === 'delivered') return `${head}\nVideo sent.`;
    if (job.status === 'cancelled') return `${head}\nVideo cancelled.`;
    return `${head}\nCouldn't finish your video. ${videoFailureDetail(job, 1500)}`;
}

function gpuBlockText(job: VideoJobView): string {
    if (!job.gpu_queue_block_reason) return '';
    if (job.gpu_queue_block_reason === 'external_gpu_busy') {
        return ' Other apps are using the GPU. Your video will start when there’s room.';
    }
    if (/gaming/i.test(job.gpu_queue_block_reason)) return ' Waiting for Gaming Mode to end.';
    return ' The GPU isn’t ready yet. Your request is saved.';
}

export function formatVideoStatusPost(job: VideoJobView): string {
    return formatVideoReplyWithFullPrompt(formatVideoJob(job), job);
}

function hasDiscordDeliveryIdentity(job: VideoJobView): boolean {
    return [job.requester_id, job.origin_bot_id, job.channel_id,
        job.command_message_id, job.status_message_id].every(id => /^\d+$/.test(id));
}

function visibleVideoQueueJobs(jobs: VideoJobView[]): VideoJobView[] {
    // Internal renders share the worker, so active ones still explain queue waits.
    // Their completed outputs have no Discord destination and never need delivery.
    return jobs.filter(job => !['delivered', 'failed', 'cancelled'].includes(job.status)
        && (job.status !== 'ready' || hasDiscordDeliveryIdentity(job)));
}

export function formatGlobalVideoQueueJob(
    job: VideoJobView,
    viewerGuildId: string | null,
    promptLength?: number,
    revealAllRequesters = false,
): string {
    const sameServer = viewerGuildId !== null && job.guild_id === viewerGuildId;
    const mayIdentifyRequester = sameServer || revealAllRequesters;
    const requester = mayIdentifyRequester && /^\d+$/.test(job.requester_id)
        ? `<@${job.requester_id}>`
        : mayIdentifyRequester ? 'internal job' : 'requester hidden';
    const direction = videoJobDirection(job).replace(/\s+/g, ' ').trim();
    const displayedDirection = promptLength === undefined
        ? direction
        : truncatePrompt(direction, promptLength);
    const position = job.queue_position ? `#${job.queue_position} · ` : '';
    let status: string;
    if (job.status === 'queued') {
        if (job.paused_until) status = `${position}Paused`;
        else if (!job.worker_online) status = `${position}Computer offline`;
        else status = `${position}Queued`;
    } else if (job.status === 'running_disconnected') {
        status = 'Reconnecting';
    } else if (job.status === 'pausing') {
        status = 'Pausing';
    } else if (job.status === 'cancelling') {
        status = 'Cancelling';
    } else if (['leased', 'planning', 'running'].includes(job.status) && job.gpu_queue_state === 'submitting') {
        status = 'Getting in line';
    } else if (['leased', 'planning', 'running'].includes(job.status) && job.gpu_queue_state === 'queued') {
        const gpuPosition = job.gpu_queue_position && job.gpu_queue_position > 0
            ? ` #${job.gpu_queue_position}`
            : '';
        const ahead = job.gpu_queue_jobs_ahead !== null && job.gpu_queue_jobs_ahead !== undefined
            ? ` · ${job.gpu_queue_jobs_ahead} ahead`
            : '';
        status = `Waiting for the GPU${gpuPosition}${ahead}`;
    } else if (job.status === 'planning') {
        status = 'Planning';
    } else if (job.status === 'uploading') {
        status = 'Sending';
    } else if (['leased', 'running'].includes(job.status)) {
        const progress = percentage(job.progress);
        const segment = job.segment_index && job.segment_count
            ? ` · part ${job.segment_index}/${job.segment_count}`
            : '';
        status = progress ? `Making video · ${progress}${segment}` : `Making video${segment}`;
    } else if (job.status === 'ready') {
        status = 'Ready for delivery';
    } else if (job.status === 'delivered') {
        status = 'Sent';
    } else if (job.status === 'cancelled') {
        status = 'Cancelled';
    } else {
        status = 'Failed';
    }
    const waiting = Boolean(job.paused_until) || !job.worker_online
        || job.status === 'running_disconnected' || (job.status === 'queued' && job.dispatch_paused);
    const terminal = ['ready', 'delivered', 'cancelled', 'failed', 'cancelling'].includes(job.status);
    const remaining = !waiting && !terminal && job.expected_finish_at
        ? Math.ceil(job.expected_finish_at - Date.now() / 1000) : null;
    const eta = remaining !== null
        ? remaining > 0 ? `About ${formatVideoRuntime(remaining)} left` : 'Updating finish time'
        : terminal
            ? ''
            : `About ${roughRuntimeRange(job)} once started`;
    return `**${status}** · ${requester}${eta ? ` · ${eta}` : ''}\n> ${displayedDirection}`;
}

// Planner-written directions can run to whole paragraphs; the queue only
// needs enough to recognise each job.
const VIDEO_QUEUE_PROMPT_LENGTH = 300;

export function globalVideoQueueChunks(
    jobs: VideoJobView[],
    viewerGuildId: string | null,
    limit = 3900,
    revealAllRequesters = false,
): string[] {
    jobs = visibleVideoQueueJobs(jobs);
    if (!jobs.length) return ['The server video queue is empty.'];
    const chunks: string[] = [];
    let current = '';
    for (const job of jobs) {
        let block = formatGlobalVideoQueueJob(
            job,
            viewerGuildId,
            VIDEO_QUEUE_PROMPT_LENGTH,
            revealAllRequesters,
        );
        if (current && `${current}\n\n${block}`.length > limit) {
            chunks.push(current);
            current = '';
        }
        if (block.length > limit) {
            const withoutPrompt = formatGlobalVideoQueueJob(job, viewerGuildId, 1, revealAllRequesters);
            const availablePromptLength = Math.max(
                1,
                limit - withoutPrompt.length + 1,
            );
            block = formatGlobalVideoQueueJob(
                job,
                viewerGuildId,
                availablePromptLength,
                revealAllRequesters,
            );
        }
        current += `${current ? '\n\n' : ''}${block}`;
    }
    if (current) chunks.push(current);
    return chunks;
}

export function globalVideoQueueEmbeds(
    jobs: VideoJobView[],
    viewerGuildId: string | null,
    limit = 3900,
    revealAllRequesters = false,
    dispatchPaused = false,
): Array<{ title: string; description: string; color: number; footer?: { text: string }; timestamp: string }> {
    jobs = visibleVideoQueueJobs(jobs);
    if (!jobs.length) return [];
    const chunks = globalVideoQueueChunks(jobs, viewerGuildId, limit, revealAllRequesters);
    const title = `Video queue · ${jobs.length} job${jobs.length === 1 ? '' : 's'}`;
    return chunks.map((description, index) => ({
        title: `${title}${index ? ' · continued' : ''}`,
        description,
        color: 0x5865F2,
        timestamp: new Date().toISOString(),
        footer: { text: dispatchPaused ? 'Video creation paused'
            : `Estimates may change · Run ${config.prefix}videoqueue to refresh` },
    }));
}

export class VideoGenerationService {
    private timer: NodeJS.Timeout | null = null;
    private polling = false;
    private nextPollMs = 15_000;
    private readonly rendered = new Map<string, string>();
    private readonly stallMonitor = new VideoStallMonitor();
    private readonly cancellationCollectors = new Map<
        string,
        ReturnType<Message['createReactionCollector']>
    >();

    constructor(private readonly client: Client, private readonly workflowDirectory = workflowDownloadDirectory()) {}

    start(): void {
        if (this.timer) return;
        this.timer = setTimeout(() => void this.tick(), 0);
    }

    async refresh(): Promise<void> {
        await this.poll();
    }

    private stopCancellationControl(jobId: string): void {
        const collector = this.cancellationCollectors.get(jobId);
        if (collector && !collector.ended) collector.stop('job-finished');
        this.cancellationCollectors.delete(jobId);
    }

    private async removeCancellationReaction(jobId: string, message: Message): Promise<void> {
        this.stopCancellationControl(jobId);
        const reaction = message.reactions.resolve(VIDEO_CANCEL_REACTION);
        if (!reaction || !this.client.user) return;
        try {
            await reaction.users.remove(this.client.user.id);
        } catch (error) {
            console.warn(`[Video] Could not remove the cancellation reaction for ${jobId}: ${String(error)}`);
        }
    }

    async watchCancellationControl(job: VideoJobView, message: Message): Promise<void> {
        if (!videoJobCanBeCancelled(job)) {
            await this.removeCancellationReaction(job.id, message);
            return;
        }
        if (this.cancellationCollectors.has(job.id)) return;

        let requestInFlight = false;
        const collector = message.createReactionCollector({
            filter: (reaction: MessageReaction, user: User) => (
                isVideoCancellationReaction(reaction, user, job.requester_id)
            ),
        });
        this.cancellationCollectors.set(job.id, collector);
        collector.once('end', () => {
            if (this.cancellationCollectors.get(job.id) === collector) {
                this.cancellationCollectors.delete(job.id);
            }
        });
        collector.on('collect', async (reaction: MessageReaction, user: User) => {
            if (requestInFlight) return;
            requestInFlight = true;
            await tryDeleteReaction(reaction, user.id);
            try {
                const result = await brokerRequest<{ ok: boolean; error?: string }>(
                    `/v1/jobs/${job.id}/cancel`,
                    {
                        method: 'POST',
                        body: JSON.stringify({ requester_id: user.id, is_admin: false }),
                    },
                );
                if (!result.ok) {
                    console.warn(`[Video] Could not cancel ${job.id} from its status reaction: ${result.error || 'unknown error'}`);
                    requestInFlight = false;
                    return;
                }
                collector.stop('cancelled-by-requester');
                await this.refresh();
            } catch (error) {
                console.warn(`[Video] Could not cancel ${job.id} from its status reaction: ${String(error)}`);
                requestInFlight = false;
            }
        });

        await tryReactMessage(message, VIDEO_CANCEL_REACTION);
    }

    private async tick(): Promise<void> {
        this.timer = null;
        await this.poll();
        if (!this.timer) this.timer = setTimeout(() => void this.tick(), this.nextPollMs);
    }

    private async statusMessage(job: VideoJobView): Promise<any | null> {
        try {
            const channel = await this.client.channels.fetch(job.channel_id);
            if (!channel || !channel.isTextBased() || !('messages' in channel)) return null;
            return await (channel as any).messages.fetch(job.status_message_id);
        } catch (error) {
            console.warn(`[Video] Could not fetch status message for ${job.id}: ${String(error)}`);
            return null;
        }
    }

    private async acknowledge(
        job: VideoJobView,
        endpoint: 'delivered' | 'notified',
        durationSeconds?: number,
        messageId?: string,
    ): Promise<void> {
        await brokerRequest(`/v1/jobs/${job.id}/${endpoint}`, {
            method: 'POST',
            body: JSON.stringify({ duration_seconds: durationSeconds, message_id: messageId, revision: job.delivery_revision || 0 }),
        });
    }

    private async existingDelivery(job: VideoJobView, channel: any): Promise<any | null> {
        try {
            if (job.delivery_message_id) return await channel.messages.fetch(job.delivery_message_id);
            const recent = await channel.messages.fetch({ limit: 100 });
            return recent.find((candidate: any) => candidate.id !== job.status_message_id
                && candidate.author?.id === this.client.user?.id
                && isCompletedVideoPost(candidate.content, job)) || null;
        } catch (error) {
            if (job.delivery_message_id && Number((error as any)?.code) !== 10008) throw error;
            console.warn(`[Video] Could not check for an existing delivery of ${job.id}: ${String(error)}`);
            return null;
        }
    }

    /** A regenerated delivery already posted after the earlier one, when its acknowledgement was lost. */
    private async existingRepost(job: VideoJobView, channel: any, earlierId: string): Promise<any | null> {
        const recent = await channel.messages.fetch({ limit: 100 });
        return recent.find((candidate: any) => candidate.id !== job.status_message_id
            && BigInt(candidate.id) > BigInt(earlierId)
            && candidate.author?.id === this.client.user?.id
            && isCompletedVideoPost(candidate.content, job)) || null;
    }

    private async existingFailure(job: VideoJobView, channel: any): Promise<any | null> {
        try {
            const recent = await channel.messages.fetch({ limit: 100 });
            const marker = `video **${shortJobId(job.id)}** failed`;
            return recent.find((candidate: any) => candidate.id !== job.status_message_id
                && candidate.author?.id === this.client.user?.id
                && candidate.content?.includes(marker)) || null;
        } catch (error) {
            console.warn(`[Video] Could not check for an existing failure notice for ${job.id}: ${String(error)}`);
            return null;
        }
    }

    private async postDelivery(job: VideoJobView, statusMessage: any): Promise<any> {
        const channel = statusMessage?.channel || await this.client.channels.fetch(job.channel_id);
        if (!statusMessage && (!channel || !channel.isTextBased() || !('send' in channel))) {
            throw new Error(`Video delivery channel is unavailable for ${job.id}`);
        }
        const revised = (job.delivery_revision || 0) > (job.delivered_revision || 0);
        const existing = await this.existingDelivery(job, channel);
        if (existing && !revised) return existing;
        // A regenerated video is posted as a new reply; the earlier delivery keeps its video.
        if (existing && revised) {
            const reposted = await this.existingRepost(job, channel, existing.id);
            if (reposted) return reposted;
        }
        const media = await prepareVideoDelivery(job);
        const name = completedVideoAttachmentName(job, media.format);
        let workflows: { attachment: Buffer; name: string } | null = null;
        if (job.result_path && existsSync(job.result_path)) {
            try {
                workflows = await videoWorkflowArchive(job.result_path, completedVideoAttachmentName(job, 'mp4'));
            } catch (error) {
                console.warn(`[Video] Could not archive workflows for ${job.id}: ${String(error)}`);
            }
        }
        const deliveryJob = media.notice ? { ...job,
            generation_notice: [job.generation_notice, media.notice].filter(Boolean).join('\n') } : job;
        const payload = {
            content: completedVideoPost(deliveryJob, null),
            files: [{ attachment: media.path, name }],
            components: workflows ? [await saveWorkflowDownload(workflows, this.workflowDirectory)] : [],
            allowedMentions: { repliedUser: true },
        };
        try {
            const commandMessage = await channel.messages.fetch(job.command_message_id);
            payload.content = completedVideoPost(deliveryJob, commandMessage.content ?? null);
            return await commandMessage.reply(payload);
        } catch (error) {
            console.warn(`[Video] Could not reply to original command for ${job.id}; posting in channel: ${String(error)}`);
            payload.content = completedVideoPost(deliveryJob, null);
            return channel.send(payload);
        }
    }

    private async postFailure(job: VideoJobView, statusMessage: any): Promise<any> {
        const channel = statusMessage.channel;
        const payload = {
            content: failedVideoPost(job),
            allowedMentions: { repliedUser: true },
        };
        const existing = await this.existingFailure(job, channel);
        if (existing) return existing;
        try {
            const commandMessage = await channel.messages.fetch(job.command_message_id);
            return await commandMessage.reply(payload);
        } catch (error) {
            console.warn(`[Video] Could not reply with failure for ${job.id}; posting in channel: ${String(error)}`);
            return channel.send(payload);
        }
    }

    private async updateJob(job: VideoJobView): Promise<void> {
        const message = await this.statusMessage(job);
        if (job.status === 'ready') {
            if (!job.result_path || !existsSync(job.result_path)) {
                console.warn(`[Video] Result is not readable for ${job.id}: ${job.result_path}`);
                return;
            }
            const deliveryStarted = Date.now();
            const delivery = await this.postDelivery(job, message);
            const deliverySeconds = (Date.now() - deliveryStarted) / 1000;
            await this.acknowledge(job, 'delivered', deliverySeconds, delivery.id);
            this.stopCancellationControl(job.id);
            this.rendered.delete(job.id);
            if (message) {
                await message.edit({
                    content: `**${videoJobDisplayName(job)} · ${shortJobId(job.id)}**\nYour video: ${delivery.url}`,
                    attachments: [],
                });
                await this.removeCancellationReaction(job.id, message);
            }
            return;
        }
        if (!message) return;
        await this.watchCancellationControl(job, message);
        const content = formatVideoStatusPost(job);
        if (job.status === 'failed') {
            const failure = await this.postFailure(job, message);
            await message.edit({
                content: `**${videoJobDisplayName(job)} · ${shortJobId(job.id)}**\nCouldn’t finish your video. Details: ${failure.url}`,
                attachments: [],
            });
            await this.acknowledge(job, 'notified');
            this.rendered.delete(job.id);
            return;
        }
        if (this.rendered.get(job.id) !== content) {
            await message.edit({ content });
            this.rendered.set(job.id, content);
        }
        if (job.status === 'cancelled') {
            await this.acknowledge(job, 'notified');
            this.rendered.delete(job.id);
        }
    }

    private async reportStalls(jobs: VideoJobView[], settings: VideoSettings): Promise<void> {
        const alerts = this.stallMonitor.observe(jobs, Math.floor(Date.now() / 1000), {
            alertAfterSeconds: settings.stallAlertAfterSeconds,
            realertSeconds: settings.stallRealertSeconds,
        });
        for (const alert of alerts) {
            await this.deliverStallAlert(alert, settings);
        }
    }

    private async deliverStallAlert(alert: VideoStallAlert, settings: VideoSettings): Promise<void> {
        console.warn(`[Video] ${alert.kind === 'stalled' ? 'GPU queue stalled' : 'GPU queue stall ended'} for ${alert.jobId} after ${alert.waitedSeconds}s`);
        const userId = settings.stallAlertUserId || config.god;
        if (userId) {
            try {
                const user = await this.client.users.fetch(userId);
                await user.send({ content: alert.text });
            } catch (error) {
                console.warn(`[Video] Could not DM the stall alert for ${alert.jobId}: ${String(error)}`);
            }
        }
        if (settings.stallAlertChannelId) {
            try {
                const channel = await this.client.channels.fetch(settings.stallAlertChannelId);
                if (channel && channel.isTextBased() && 'send' in channel) {
                    await (channel as any).send({ content: alert.text });
                }
            } catch (error) {
                console.warn(`[Video] Could not post the stall alert for ${alert.jobId}: ${String(error)}`);
            }
        }
    }

    private async poll(): Promise<void> {
        if (this.polling || !this.client.user) return;
        const settings = loadVideoSettings();
        if (!settings.botToken) return;
        this.polling = true;
        try {
            const response = await brokerRequest<JobsResponse>(
                `/v1/bots/${encodeURIComponent(this.client.user.id)}/jobs`,
            );
            this.nextPollMs = videoPollDelayMs(response.jobs, response.state);
            for (const job of response.jobs) {
                try {
                    await this.updateJob(job);
                } catch (error) {
                    console.warn(`[Video] Could not update ${job.id}: ${String(error)}`);
                }
            }
            await this.reportStalls(response.jobs, settings);
            void syncVideoUsageForBot(this.client.user.id);
        } catch (error) {
            console.warn(`[Video] Broker poll failed: ${String(error)}`);
        } finally {
            this.polling = false;
        }
    }
}

export function videoPollDelayMs(jobs: VideoJobView[], state: BrokerState): number {
    const active = jobs.length > 0
        || state.queued > 0
        || Boolean(state.active_jobs)
        || state.worker_busy
        || Boolean(state.preparation_busy);
    return active ? 3_000 : 15_000;
}

const services = new Map<string, VideoGenerationService>();
const usageSyncs = new Map<string, Promise<void>>();

export async function syncVideoUsageForBot(botId: string): Promise<void> {
    const active = usageSyncs.get(botId);
    if (active) return active;
    const syncing = (async () => {
        try {
            while (true) {
                const response = await brokerRequest<UsageEventsResponse>(
                    `/v1/bots/${encodeURIComponent(botId)}/usage-events?limit=100`,
                );
                if (!response.events.length) return;
                const imported: string[] = [];
                for (const event of response.events) {
                    try {
                        await recordExternalTokenSpend({
                            userId: event.user_id,
                            channelId: event.channel_id,
                            guildId: event.guild_id,
                            command: event.command,
                        }, {
                            model: event.model,
                            inputTokens: event.input_tokens,
                            outputTokens: event.output_tokens,
                            cacheReadTokens: event.cache_read_tokens,
                            cacheWriteTokens: event.cache_write_tokens,
                            images: event.images,
                            webSearches: event.web_searches,
                            costOverride: event.cost,
                        }, {
                            eventId: event.event_id,
                            sourceJobId: event.job_id,
                            stage: event.stage,
                            attempt: event.attempt,
                            serviceTier: event.service_tier,
                            outcome: event.outcome,
                        });
                        imported.push(event.event_id);
                    } catch (error) {
                        console.warn(`[Video] Could not import usage event ${event.event_id}: ${String(error)}`);
                        break;
                    }
                }
                if (!imported.length) return;
                await brokerRequest(`/v1/bots/${encodeURIComponent(botId)}/usage-events/ack`, {
                    method: 'POST',
                    body: JSON.stringify({ event_ids: imported }),
                });
                if (response.events.length < 100 || imported.length < response.events.length) return;
            }
        } catch (error) {
            console.warn(`[Video] Usage sync failed for bot ${botId}: ${String(error)}`);
        }
    })();
    usageSyncs.set(botId, syncing);
    try {
        await syncing;
    } finally {
        if (usageSyncs.get(botId) === syncing) usageSyncs.delete(botId);
    }
}

export function startVideoGenerationService(client: Client): void {
    if (!client.user) return;
    let service = services.get(client.user.id);
    if (!service) {
        service = new VideoGenerationService(client);
        services.set(client.user.id, service);
        client.on('interactionCreate', interaction => {
            void handleWorkflowDownload(interaction).catch(error => {
                console.warn(`[Video] Workflow interaction failed: ${String(error)}`);
            });
        });
    }
    service.start();
}

export async function brokerRequest<T = any>(path: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<T> {
    const settings = loadVideoSettings();
    if (!settings.botToken) throw new BrokerError('Video generation is not configured on this bot.', 503);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
        response = await fetch(`${settings.brokerUrl}${path}`, {
            ...init,
            signal: controller.signal,
            headers: {
                authorization: `Bearer ${settings.botToken}`,
                'content-type': 'application/json',
                ...(init.headers || {}),
            },
        });
    } catch (error) {
        console.warn(`[Video] Queue connection failed: ${String(error)}`);
        throw new BrokerError('The video service is unavailable right now. Please try again shortly.', 503);
    } finally {
        clearTimeout(timeout);
    }
    const text = await response.text();
    let body: any = {};
    try {
        body = text ? JSON.parse(text) : {};
    } catch {
        body = { error: text || `HTTP ${response.status}` };
    }
    if (!response.ok) throw new BrokerError(body.error || `Video broker returned HTTP ${response.status}.`, response.status);
    return body as T;
}

export function discordOnlyGate(msg: Message): { canAccess: boolean; error?: string } {
    return (msg as any).platform === 'uproar'
        ? { canAccess: false, error: 'Local video generation is available on Discord only.' }
        : { canAccess: true };
}

export function ownerOnlyVideoGate(msg: Message): { canAccess: boolean; error?: string } {
    return msg.author.id === config.god
        ? { canAccess: true }
        : { canAccess: false, error: 'Only the bot owner can control the video worker.' };
}

interface VideoRequestOptions {
    /** Star this built-in character: his portrait, persona, and command name. */
    character?: VideoCharacter;
    compositeAttachedImage?: boolean;
    compositeProvider?: VideoSourceCompositeProvider;
}

export function parseVideoReplacement(prompt: string): { target: string; prompt: string; mode: VideoEditMode } | null {
    const option = /^--replace\s+(["'])(.{1,120}?)\1(?:\s+([\s\S]*))?$/i.exec(prompt.trim());
    if (option) return { target: option[2].trim(), prompt: (option[3] || '').trim(), mode: 'replace' };
    if (/^--replace(?:\s|$)/i.test(prompt.trim())) {
        throw new Error('Use --replace "subject to replace" before the prompt.');
    }
    const natural = /^replace\s+(?:"([^"]{1,120})"|'([^']{1,120})'|(.{1,120}?))\s+with\s+([\s\S]+)$/i.exec(prompt.trim());
    return natural ? { target: (natural[1] || natural[2] || natural[3]).trim(), prompt: natural[4].trim(), mode: 'replace' } : null;
}

/** Keep exact edit syntax cheap; interpret conversational requests only when a clip is present. */
export async function resolveVideoEditRequest(
    prompt: string, commandMessage: Message, referencedMessage: Message | null,
    context: string, preset: VideoCharacter | null, classify = classifyVideoEditIntent,
    resolveSources = videoSourcesFromMessages,
): Promise<{ replacement: ReturnType<typeof parseVideoReplacement>;
    audioVideo?: SubmittedVideoClipSourceImage;
    sources: Awaited<ReturnType<typeof videoSourcesFromMessages>> }> {
    let replacement = parseVideoReplacement(prompt);
    const links = new Map<Parameters<typeof twitterPostFromMessage>[0], ReturnType<typeof twitterPostFromMessage>>();
    const resolveLink: typeof twitterPostFromMessage = message => {
        if (!links.has(message)) links.set(message, twitterPostFromMessage(message));
        return links.get(message)!;
    };
    const gifs = new Map<Parameters<typeof gifVideoFromMessage>[0], ReturnType<typeof gifVideoFromMessage>>();
    const resolveGif: typeof gifVideoFromMessage = message => {
        if (!gifs.has(message)) gifs.set(message, gifVideoFromMessage(message));
        return gifs.get(message)!;
    };
    const publicLinks = new Map<Parameters<typeof publicVideoFromMessage>[0], ReturnType<typeof publicVideoFromMessage>>();
    const resolvePublic: typeof publicVideoFromMessage = message => {
        if (!publicLinks.has(message)) publicLinks.set(message, publicVideoFromMessage(message));
        return publicLinks.get(message)!;
    };
    const candidates = await resolveSources(commandMessage, referencedMessage, true, resolveLink, resolveGif, resolvePublic);
    prompt = stripResolvedVideoLinks(prompt, candidates.clip);
    replacement = parseVideoReplacement(prompt);
    if (!replacement && candidates.clip) {
        const intent = await classify({ request: prompt, context: [context, candidates.postText].filter(Boolean).join('\n\n'),
            hasReplacementImage: Boolean(candidates.image), hasPreset: Boolean(preset), presetName: preset?.name }, {
            onUsage: usage => { recordTokenSpend(usage); },
        });
        if (intent.action === 'clarify') throw new Error(intent.clarification);
        if (intent.action === 'soundtrack') {
            return { replacement: null, audioVideo: candidates.clip, sources: { ...candidates, clip: null } };
        }
        if (intent.action === 'replace' || intent.action === 'add') {
            replacement = { target: intent.target, prompt: intent.replacement, mode: intent.action };
        }
    }
    if (replacement) return { replacement, sources: candidates };
    // Retain established attachment precedence for requests to make a new video.
    return { replacement: null, sources: { ...(candidates.postText ? { postText: candidates.postText } : {}),
        ...await resolveSources(commandMessage, referencedMessage, false, resolveLink, resolveGif, resolvePublic) } };
}

// Meximutt's guidance under the name the benchmarks and tests know it by.
export const OALGO_VIDEO_PLANNER_GUIDANCE = videoCharacterPlannerGuidance(MEXIMUTT);

export async function handleVideoRequest(
    model: VideoModelId,
    msg: Message,
    prompt: string,
    options: VideoRequestOptions = {},
): Promise<void> {
    const character = options.character || null;
    const commandVariant = character?.commands[model]?.variant;
    const { message: referencedMessage = null, error } = await readAIReply(msg);
    if (error) {
        await msg.reply(error);
        return;
    }
    const earlierReplyChain = fetchEarlierVideoReplyChain(referencedMessage);
    let attachedSourceImage: SubmittedVideoAttachmentOrClipSourceImage | null;
    let sourceAudio: SubmittedVideoSourceAudio | null;
    let replacement: ReturnType<typeof parseVideoReplacement>;
    let sourceVideo: SubmittedVideoClipSourceImage | null = null;
    let audioVideo: SubmittedVideoClipSourceImage | null = null;
    let postText = '';
    prompt = stripGifVideoLinks(stripTwitterPostLinks(prompt));
    // A time range such as "1:05-1:50" picks the part of a long song or source video to use.
    const promptWithRange = prompt;
    const extracted = extractVideoSourceRange(prompt);
    prompt = extracted.prompt;
    let sourceRange: VideoSourceRange | null = null;
    const editContext = JSON.stringify({ request: videoPromptPlainText(prompt, msg.channel),
        reply: referencedMessage ? videoPromptPlainText(referencedMessage.content, referencedMessage.channel).slice(0, 1500) : '',
        earlier: videoReplyChainGuidance(await earlierReplyChain) }).slice(0, 6000);
    // Animated PNGs without Discord's IsAnimated flag are recognised from their header bytes.
    await detectAnimatedPngs([msg, referencedMessage]);
    try {
        const resolved = model === 'minimax'
            ? await withTyping(msg.channel, () => resolveVideoEditRequest(prompt, msg, referencedMessage, editContext, character))
            : { replacement: null, audioVideo: undefined, sources: { image: videoSourceImageFromMessages(msg, referencedMessage), clip: null } };
        replacement = resolved.replacement;
        const sources = resolved.sources;
        postText = 'postText' in sources ? sources.postText || '' : '';
        sourceVideo = sources.clip;
        if (replacement && !sourceVideo) throw new Error('Attach a video or GIF, paste a public media or video-page link, or reply to a message containing one.');
        attachedSourceImage = sources.image;
        sourceAudio = videoSourceAudioFromMessages(msg, referencedMessage);
        // An explicit song attachment wins; otherwise extract the selected clip's soundtrack.
        audioVideo = sourceAudio ? null : resolved.audioVideo || null;
        if (sourceAudio && model !== 'minimax') throw new Error('Song lip-sync is supported by $minimax and $oalgo.');
        if (replacement && sourceAudio) throw new Error('This edit keeps your video’s soundtrack. Please remove the separate song attachment.');
        sourceRange = sourceAudio || audioVideo || replacement ? videoSourceRange(extracted.range) : null;
        if (replacement && !attachedSourceImage && !character && !replacement.prompt) {
            throw new Error('Attach a replacement image or describe the replacement: replace the character with slugs.');
        }
    } catch (error) {
        await msg.reply(error instanceof Error ? error.message : String(error));
        return;
    }
    // Without a song or edited clip, the times belong to the user's idea.
    if (!sourceRange) prompt = promptWithRange;
    const sourceImage: SubmittedVideoSourceImage | null = character && !replacement
        ? { preset: character.id }
        : attachedSourceImage || (replacement && character && videoReplacementUsesPreset(replacement.prompt, character)
            ? { preset: character.id } : null);
    const replacementImagePrompt = replacement && !sourceImage ? replacement.prompt : null;
    const compositeSourceImage = !replacement && character && options.compositeAttachedImage
        ? attachedSourceImage
        : null;
    if (replacement && options.compositeProvider) {
        await msg.reply('Remove --image-provider to edit a video.');
        return;
    }
    if (options.compositeProvider && !compositeSourceImage) {
        await msg.reply(`Attach an image or video, or reply to one, to combine it with ${character?.name || 'the character'} using --image-provider.`);
        return;
    }
    prompt = videoPromptFromMessages(replacement ? replacement.prompt : prompt, referencedMessage, msg.channel, postText, sourceVideo || audioVideo || (isVideoClipSourceImage(attachedSourceImage) ? attachedSourceImage : null));
    if (replacement && !prompt) prompt = "Use the replacement image as the new subject while preserving the source clip's action, background, camera movement, and timing.";
    const editLook = replacement && character && sourceImage && 'preset' in sourceImage ? videoCharacterEditLook(character) : '';
    if (editLook) prompt = `${prompt.trim().replace(/([^.!?])$/, '$1.')} ${editLook}`;
    if (!prompt && sourceAudio) prompt = 'Perform and lip-sync to the uploaded song.';
    if (!prompt && sourceImage) {
        prompt = VIDEO_IMAGE_ONLY_AUTO_PROMPT;
    }
    if (!prompt) {
        await msg.reply(`Usage: \`${config.prefix}${commandVariant || VIDEO_MODELS[model].command} <idea>\` — describe a video, attach an image or clip, or reply to a message.`);
        return;
    }
    if (!msg.client.user) throw new Error('Discord client is not ready.');
    const sceneOpening = Boolean(character?.sceneOpening) && !replacement && !compositeSourceImage
        && !sourceAudio && !audioVideo && prompt !== VIDEO_IMAGE_ONLY_AUTO_PROMPT;
    startVideoGenerationService(msg.client);
    const promptTease = classifyPromptTease(prompt);
    const pending = await msg.reply(replacementImagePrompt
        ? `Getting your video ready and creating ${replacement?.mode === 'add' ? 'what to add' : 'the replacement'} from your description…`
        : initialVideoRequestStatus(model, commandVariant, Array.isArray(attachedSourceImage) ? attachedSourceImage.length : 0));
    const plannerGuidance = [
        sourceAudio || audioVideo ? VIDEO_SOURCE_AUDIO_GUIDANCE : replacement || !character ? ''
            : videoCharacterPlannerGuidance(character, Array.isArray(compositeSourceImage)),
        isVideoClipSourceImage(sourceImage) ? VIDEO_CLIP_FRAME_PLANNER_GUIDANCE : '',
        videoReplyChainGuidance(await earlierReplyChain),
    ]
        .filter(Boolean)
        .join(' ');
    let response: { job: VideoJobView };
    try {
        response = await brokerRequest<{ job: VideoJobView }>(`/v1/jobs`, {
            method: 'POST',
            body: JSON.stringify({
                model,
                prompt,
                command_variant: commandVariant || VIDEO_MODELS[model].command,
                requested_at: msg.createdTimestamp / 1000,
                requester_id: msg.author.id,
                is_admin: msg.author.id === config.god,
                origin_bot_id: msg.client.user.id,
                channel_id: msg.channel.id,
                guild_id: msg.guild?.id || null,
                delivery_limit_bytes: discordVideoUploadLimitBytes(msg.guild?.premiumTier),
                command_message_id: msg.id,
                status_message_id: pending.id,
                source_image: sourceImage,
                source_image_scene: sceneOpening,
                source_video: sourceVideo,
                video_edit_target: replacement?.target,
                video_edit_mode: replacement?.mode,
                video_edit_context: replacement ? editContext : undefined,
                video_replacement_prompt: replacementImagePrompt,
                source_audio: sourceAudio,
                source_audio_video: audioVideo,
                source_range: sourceRange || undefined,
                source_image_composite: compositeSourceImage,
                source_image_provider: options.compositeProvider,
                planner_guidance: plannerGuidance || undefined,
            }),
        }, (sceneOpening || compositeSourceImage || Array.isArray(sourceImage) || sourceAudio || audioVideo || sourceVideo) ? VIDEO_SOURCE_SUBMISSION_TIMEOUT_MS : 45_000);
    } catch (error) {
        await pending.edit(`Couldn’t queue your video: ${error instanceof Error ? error.message : String(error)}`);
        return;
    }

    let job = response.job;
    try {
        await services.get(msg.client.user.id)?.watchCancellationControl(job, pending);
        await pending.edit({ content: formatVideoStatusPost(job) });
        const tease = await promptTease;
        if (tease) {
            try {
                const updated = await brokerRequest<{ job: VideoJobView }>(
                    `/v1/jobs/${job.id}/prompt-tease`,
                    { method: 'POST', body: JSON.stringify({ prompt_tease: tease }) },
                );
                job = updated.job;
                await pending.edit({ content: formatVideoStatusPost(job) });
            } catch (error) {
                console.warn(`[Video] Could not attach prompt tease to ${job.id}: ${String(error)}`);
            }
        }
        try {
            if (sourceVideo) return;
            const prepared = await brokerRequest<{ job: VideoJobView }>(
                `/v1/jobs/${job.id}/prepare`,
                { method: 'POST', body: '{}' },
                5 * 60 * 1000,
            );
            job = prepared.job;
        } catch (error) {
            console.warn(`[Video] Could not prepare the first ETA for ${job.id}: ${String(error)}`);
        }
        await pending.edit({ content: formatVideoStatusPost(job) });
        await services.get(msg.client.user.id)?.refresh();
    } catch (error) {
        console.warn(`[Video] Job ${job.id} was added, but its Discord status could not be updated: ${String(error)}`);
    }
}

export async function handleMinimaxVideo(msg: Message, prompt: string): Promise<void> {
    await handleVideoRequest('minimax', msg, prompt);
}

export function parseOalgoImageProvider(prompt: string): { prompt: string; provider?: VideoSourceCompositeProvider } {
    const text = prompt.trim();
    if (!/^--image-provider(?:[=\s]|$)/i.test(text)) return { prompt };
    const match = /^--image-provider(?:=|\s+)(\S+)(?:\s+([\s\S]*))?$/i.exec(text);
    const provider = match?.[1].toLowerCase();
    if (provider !== 'sunburst' && provider !== 'grok') {
        throw new Error('Use --image-provider grok or --image-provider sunburst before the prompt.');
    }
    const remaining = match?.[2] || '';
    if (/^--image-provider(?:[=\s]|$)/i.test(remaining)) throw new Error('Select one image provider.');
    return { prompt: remaining, provider };
}

/** The handler for a built-in character's command on one renderer. */
export function characterVideoHandler(character: VideoCharacter, model: VideoModelId) {
    return async (msg: Message, prompt: string): Promise<void> => {
        let parsed: ReturnType<typeof parseOalgoImageProvider>;
        try { parsed = parseOalgoImageProvider(prompt); }
        catch (error) { await msg.reply(error instanceof Error ? error.message : String(error)); return; }
        await handleVideoRequest(model, msg, parsed.prompt, {
            character,
            compositeAttachedImage: true,
            compositeProvider: parsed.provider,
        });
    };
}

/**
 * The handler for a cast command such as `$slug`: it stars one member at random, or the one a
 * leading `#1496` names.
 */
export function castVideoHandler(cast: string, model: VideoModelId = 'minimax', random = Math.random) {
    return async (msg: Message, prompt: string): Promise<void> => {
        const members = videoCharacterCast(cast);
        const pinned = /^#(\d{1,6})(?=\s|$)\s*/.exec(prompt.trim());
        let member = members[Math.floor(random() * members.length)];
        if (pinned) {
            const found = members.find(candidate => Number(candidate.id.replace(/\D/g, '')) === Number(pinned[1]));
            if (!found) {
                const numbers = members.map(candidate => `#${Number(candidate.id.replace(/\D/g, ''))}`).join(', ');
                await msg.reply(`There is no ${cast} #${Number(pinned[1])} in the cast. Pick one of ${numbers}, or leave the number out for a random one.`);
                return;
            }
            member = found;
            prompt = prompt.trim().slice(pinned[0].length);
        }
        await characterVideoHandler(member, model)(msg, prompt);
    };
}

export async function handleMinimaxFastVideo(msg: Message, prompt: string): Promise<void> {
    await handleVideoRequest('minimaxfast', msg, prompt);
}

export async function handleVideoQueue(msg: Message, args: string): Promise<void> {
    const guildId = msg.guild?.id || '';
    const showGlobalQueue = canViewGlobalVideoQueue(msg);
    const queueScope = showGlobalQueue
        ? ''
        : `?guild_id=${encodeURIComponent(guildId)}`;
    const response = await brokerRequest<JobsResponse>(
        `/v1/queue${queueScope}`,
    );
    const [action, requestedId] = args.trim().split(/\s+/, 2);
    if (action?.toLowerCase() === 'cancel') {
        if (!requestedId) {
            await msg.reply(`Usage: \`${config.prefix}videoqueue cancel <job-id>\``);
            return;
        }
        const matches = response.jobs.filter(job => job.id.toLowerCase().startsWith(requestedId.toLowerCase()));
        if (matches.length !== 1) {
            await msg.reply(matches.length ? 'More than one video matches that ID. Please use a longer ID.' : 'I couldn’t find a recent video with that ID.');
            return;
        }
        const result = await brokerRequest<{ ok: boolean; error?: string }>(`/v1/jobs/${matches[0].id}/cancel`, {
            method: 'POST',
            body: JSON.stringify({ requester_id: msg.author.id, is_admin: false }),
        });
        await msg.reply(result.ok ? `Cancelling video **${shortJobId(matches[0].id)}**.` : result.error || 'Couldn’t cancel that video.');
        return;
    }
    const unfinished = visibleVideoQueueJobs(response.jobs);
    if (!unfinished.length) {
        await msg.reply(`The server video queue is empty.${pauseText(response.state.paused_until)}`);
        return;
    }
    const embeds = globalVideoQueueEmbeds(
        unfinished,
        msg.guild?.id ?? null,
        3900,
        showGlobalQueue,
        Boolean(response.state.dispatch_paused),
    );
    await msg.reply({
        embeds: [embeds[0]],
        allowedMentions: { parse: [], repliedUser: false },
    });
    for (const embed of embeds.slice(1)) {
        await msg.reply({
            embeds: [embed],
            allowedMentions: { parse: [], repliedUser: false },
        });
    }
}

export async function handleVideoAdmin(msg: Message, args: string): Promise<void> {
    const [action = 'status', value] = args.trim().split(/\s+/, 2);
    if (action.toLowerCase() === 'pause') {
        const seconds = parsePauseDuration(value);
        const result = await brokerRequest<{ paused_until: number }>('/v1/control/pause', {
            method: 'POST',
            body: JSON.stringify({ seconds, actor_id: msg.author.id }),
        });
        await msg.reply(`Video generation paused until ${formatDiscordDateAndRelative(result.paused_until)}. Any active render is being stopped and returned to the front of the queue, and GPUq Gaming Mode is being enabled for all managed GPU work. Use \`${config.prefix}videogen resume\` to release GPUq explicitly.`);
        return;
    }
    if (action.toLowerCase() === 'resume') {
        await brokerRequest('/v1/control/resume', { method: 'POST', body: '{}' });
        await msg.reply('Video generation resumed. GPUq Gaming Mode is being released explicitly.');
        return;
    }
    if (action.toLowerCase() === 'cancel') {
        if (!value) {
            await msg.reply(`Usage: \`${config.prefix}videogen cancel <job-id>\``);
            return;
        }
        const result = await brokerRequest<{ ok: boolean; error?: string }>(`/v1/jobs/${value}/cancel`, {
            method: 'POST',
            body: JSON.stringify({ requester_id: msg.author.id, is_admin: true }),
        });
        await msg.reply(result.ok ? `Cancelling video **${shortJobId(value)}**.` : result.error || 'Couldn’t cancel that video.');
        return;
    }
    if (action.toLowerCase() !== 'status') {
        await msg.reply(`Usage: \`${config.prefix}videogen pause [6h]|resume|status|cancel <job-id>\``);
        return;
    }
    const state = await brokerRequest<BrokerState>('/v1/control');
    const worker = state.worker_online
        ? `online${state.worker_busy ? ' and rendering' : ' and idle'}`
        : 'offline';
    const gpuq = state.scheduler?.mode === 'gaming' || state.scheduler?.mode === 'enteringGaming'
        ? ` GPUq Gaming Mode is **${state.scheduler.gaming_ready ? 'ready' : 'being enabled'}**.`
        : '';
    await msg.reply(`Desktop worker: **${worker}**. Queued jobs: **${state.queued}**.${pauseText(state.paused_until)}${gpuq}`);
}

function metricDuration(value: number | null): string {
    return value === null ? '—' : formatVideoRuntime(value) || '—';
}

function metricNumber(value: number | null, suffix = ''): string {
    return value === null ? '—' : `${value.toFixed(1)}${suffix}`;
}

export async function handleVideoStats(msg: Message, args: string): Promise<void> {
    const requested = args.trim().toLowerCase() || 'all';
    if (requested !== 'all' && !Object.prototype.hasOwnProperty.call(VIDEO_MODELS, requested)) {
        await msg.reply(`Usage: \`${config.prefix}videostats [all|ltx|ltxfast|minimax|minimaxfast]\``);
        return;
    }
    const stats = await brokerRequest<VideoStatsResponse>(
        `/v1/stats?model=${encodeURIComponent(requested)}&limit=100`,
    );
    if (!stats.samples) {
        await msg.reply('No structured video performance samples have been recorded yet. The next completed render will populate this report.');
        return;
    }
    const blocks = stats.models.map(model => {
        const phases = model.phases;
        const bottlenecks = model.bottlenecks
            .filter(span => span.average_seconds !== null)
            .slice(0, 3)
            .map(span => `${span.name} ${metricDuration(span.average_seconds)}`)
            .join(', ') || '—';
        const peakVram = model.gpu.vram_peak_average_mb === null
            ? '—'
            : `${(model.gpu.vram_peak_average_mb / 1024).toFixed(1)} GiB`;
        return [
            `**${model.display_name}** · ${model.samples} sample${model.samples === 1 ? '' : 's'}`,
            `Total median **${metricDuration(model.total_seconds.median)}**, average ${metricDuration(model.total_seconds.average)} · ${metricNumber(model.seconds_per_output_second_average, 's')} per output second · ${metricNumber(model.output_duration_average, 's')} output`,
            `Pipeline avg: plan ${metricDuration(phases.planning)} · frame ${metricDuration(phases.first_frame)} · generator ${metricDuration(phases.generator)} · compress ${metricDuration(phases.compression)} · upload ${metricDuration(phases.upload)} · Discord ${metricDuration(phases.discord_delivery)}`,
            `Latest planner/frame: ${model.latest_environment.planner_model || '—'} · ${model.latest_environment.keyframe_provider || 'none'} / ${model.latest_environment.keyframe_model || 'none'}`,
            `GPU avg: peak VRAM ${peakVram} · utilization ${metricNumber(model.gpu.utilization_average_percent, '%')} · power ${metricNumber(model.gpu.power_average_watts, 'W')} · cold starts ${model.cold_starts}/${model.samples}`,
            `Largest spans: ${bottlenecks}`,
        ].join('\n');
    });
    const heading = `**Video performance · latest ${stats.samples} structured run${stats.samples === 1 ? '' : 's'}**`;
    const chunks: string[] = [];
    let current = heading;
    for (const block of blocks) {
        if (`${current}\n\n${block}`.length > 1900) {
            chunks.push(current);
            current = block;
        } else {
            current = `${current}\n\n${block}`;
        }
    }
    chunks.push(current);
    await msg.reply(chunks[0]);
    for (const chunk of chunks.slice(1)) await (msg.channel as any).send(chunk);
}
