export const VIDEO_PROTOCOL_VERSION = 1;
export const VIDEO_IMAGE_ONLY_AUTO_PROMPT = 'Image-only auto-direction: inspect the supplied image and create the most natural short motion continuation.';
export const VIDEO_MAX_USER_JOBS = 3;
export const VIDEO_MAX_GLOBAL_JOBS = 20;
export const VIDEO_MAX_TOTAL_DURATION_SECONDS = 2 * 60;
export const VIDEO_DISCORD_BASELINE_UPLOAD_BYTES = 10 * 1024 * 1024;
export const VIDEO_DISCORD_TIER_2_UPLOAD_BYTES = 50 * 1024 * 1024;
export const VIDEO_DISCORD_TIER_3_UPLOAD_BYTES = 100 * 1024 * 1024;
export const VIDEO_RESULT_MAX_BYTES = VIDEO_DISCORD_TIER_3_UPLOAD_BYTES;
export const VIDEO_SOURCE_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
// Three uploads leave room for the cast portrait and one corrective edit target.
export const VIDEO_MAX_REFERENCE_IMAGES = 3;
export const VIDEO_SOURCE_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
// Allow two three-minute image attempts and their 75-second visual reviews.
export const VIDEO_SOURCE_COMPOSITION_TIMEOUT_MS = 9 * 60 * 1000;
// Holds a character's guidance plus the clip-frame and reply-chain context sent with it.
export const VIDEO_PLANNER_GUIDANCE_MAX_CHARS = 10_000;
export const VIDEO_MUSE_PLANNER_MODEL = 'muse-wonder-1.0';
export const VIDEO_MUSE_PLANNER_NOTICE = 'Planned with Muse.';
export const VIDEO_QWEN_PLANNER_NOTICE = 'Planned with Qwen.';
// Include both source downloads and time to return the broker's result.
// Long songs add transcription and excerpt selection before any image composition.
export const VIDEO_SOURCE_SUBMISSION_TIMEOUT_MS = VIDEO_SOURCE_COMPOSITION_TIMEOUT_MS + 6 * 60 * 1000;

export type VideoModelId = 'ltx' | 'ltxfast' | 'minimax' | 'minimaxfast';
export type VideoGeneratorModelId = 'ltx' | 'h3';
export type VideoSourceCompositeProvider = 'sunburst' | 'grok';

export interface VideoMetricSpan {
    source: 'broker' | 'worker' | 'comfy';
    name: string;
    duration_seconds: number;
    segment_index?: number | null;
    metadata?: {
        cached?: boolean;
        status?: 'ok' | 'error' | 'skipped';
        mode?: 't2v' | 'i2v';
        quality?: 'draft' | 'final';
        transition?: 'start' | 'cut' | 'continue' | 'dissolve';
        attention_backend?: 'pytorch' | 'comfy_kitchen_int8';
        aspect?: '1:1' | '2:3' | '3:2' | '3:4' | '4:3' | '9:16' | '16:9' | '21:9';
        segment_duration_seconds?: number;
        frame_count?: number;
        run_index?: number;
        steps_observed?: number;
        steps_total?: number;
        first_step_seconds?: number;
        steady_step_mean_seconds?: number;
        steady_step_median_seconds?: number;
        steady_step_p90_seconds?: number;
        references_requested?: number;
        references_resolved?: number;
        contracts?: number;
        origin?: 'prefetch' | 'on_demand';
        joined?: boolean;
        prefetched?: boolean;
    };
}

export interface VideoWorkerMetrics {
    schema_version: 1;
    model: VideoModelId;
    generator_model: VideoGeneratorModelId;
    total_seconds: number;
    output?: {
        duration_seconds?: number;
        generated_duration_seconds?: number;
        width?: number;
        height?: number;
        fps?: number;
        segment_count?: number;
        bytes?: number;
        source_image?: boolean;
    };
    gpu?: {
        name?: string;
        driver_version?: string;
        vram_total_mb?: number;
        vram_peak_mb?: number;
        vram_average_mb?: number;
        vram_free_min_mb?: number;
        utilization_average_percent?: number;
        utilization_peak_percent?: number;
        power_average_watts?: number;
        temperature_peak_c?: number;
        pcie_link_width_min?: number;
        pcie_link_width_max?: number;
        hardware_slowdown_samples?: number;
        thermal_slowdown_samples?: number;
        power_brake_slowdown_samples?: number;
        samples?: number;
    };
    environment?: {
        worker_sha256?: string;
        generator_sha256?: string;
        python_version?: string;
        comfy_aimdo_version?: string;
        warm_model_before?: VideoGeneratorModelId | null;
        warm_model_after?: VideoGeneratorModelId | null;
        experiment_id?: string | null;
        variant_id?: string;
        planner_fingerprint?: string | null;
        keyframe_strategy?: string | null;
    };
    failure?: {
        kind: 'nvidia_driver_reset' | 'generator_failure';
        event_count?: number;
        event_ids?: number[];
        latest_utc?: string;
    };
    flags?: {
        fast?: boolean;
        turbo4?: boolean;
        ltx_one_stage?: boolean;
        quality?: 'draft' | 'final';
    };
    spans: VideoMetricSpan[];
}

export type VideoJobStatus =
    | 'queued'
    | 'leased'
    | 'planning'
    | 'running'
    | 'running_disconnected'
    | 'pausing'
    | 'cancelling'
    | 'uploading'
    | 'ready'
    | 'delivered'
    | 'failed'
    | 'cancelled';

export const ACTIVE_VIDEO_STATUSES: VideoJobStatus[] = [
    'queued',
    'leased',
    'planning',
    'running',
    'running_disconnected',
    'pausing',
    'cancelling',
    'uploading',
];

/** Statuses in which a worker lease is expected to be live. */
export const LEASED_VIDEO_STATUSES: VideoJobStatus[] = ['leased', 'planning', 'running', 'uploading'];

export const UNFINISHED_VIDEO_STATUSES: VideoJobStatus[] = [
    ...ACTIVE_VIDEO_STATUSES,
    'ready',
];

export interface VideoModelDefinition {
    id: VideoModelId;
    command: string;
    displayName: string;
    generatorModel: 'ltx' | 'h3';
    generatorArgs: string[];
    fallbackLowSeconds: number;
    fallbackHighSeconds: number;
}

export const VIDEO_MODELS: Record<VideoModelId, VideoModelDefinition> = {
    ltx: {
        id: 'ltx',
        command: 'ltx',
        displayName: 'LTX 2.5',
        generatorModel: 'ltx',
        generatorArgs: ['--model', 'ltx', '--quality', 'final'],
        fallbackLowSeconds: 480,
        fallbackHighSeconds: 1500,
    },
    minimax: {
        id: 'minimax',
        command: 'minimax',
        displayName: 'MiniMax H3',
        generatorModel: 'h3',
        generatorArgs: ['--model', 'h3', '--quality', 'final'],
        fallbackLowSeconds: 600,
        fallbackHighSeconds: 1800,
    },
    ltxfast: {
        id: 'ltxfast',
        command: 'ltxfast',
        displayName: 'LTX 2.5 Fast Preview',
        generatorModel: 'ltx',
        generatorArgs: ['--model', 'ltx', '--quality', 'draft', '--ltx-one-stage'],
        fallbackLowSeconds: 120,
        fallbackHighSeconds: 600,
    },
    minimaxfast: {
        id: 'minimaxfast',
        command: 'minimaxfast',
        displayName: 'MiniMax TaoMate',
        generatorModel: 'h3',
        generatorArgs: ['--model', 'h3', '--quality', 'final', '--fast', '--fast-profile', 'taomate'],
        fallbackLowSeconds: 360,
        fallbackHighSeconds: 1200,
    },
};

export type VideoSourceKind = 'image' | 'video_frame' | 'preset' | 'preset_image' | 'preset_video_frame' | 'video_edit' | 'text';

/** A delivered video as the gallery lists it; its media is the Discord delivery's attachment. */
export interface VideoGalleryEntry {
    id: string;
    model: VideoModelId;
    command_variant: string | null;
    prompt: string;
    planned_intent: string | null;
    prompt_tease: string | null;
    requester_id: string;
    channel_id: string;
    status_message_id: string;
    delivery_message_id: string | null;
    delivered_at: number | null;
}

export interface VideoJobView {
    delivery_message_id?: string | null;
    delivery_revision?: number;
    delivered_revision?: number;
    id: string;
    model: VideoModelId;
    prompt: string;
    requested_duration_seconds?: number | null;
    delivery_limit_bytes?: number;
    /** Requested delivery format; the original MP4 retains workflow metadata. */
    output_format?: 'mp4' | 'gif';
    prompt_tease?: string | null;
    planned_intent?: string | null;
    generation_notice?: string | null;
    requester_id: string;
    origin_bot_id: string;
    channel_id: string;
    guild_id: string | null;
    command_message_id: string;
    status_message_id: string;
    status: VideoJobStatus;
    queue_position: number | null;
    estimate_low_seconds: number;
    estimate_high_seconds: number;
    estimate_ready: boolean;
    initial_estimate_low_seconds?: number | null;
    initial_estimate_high_seconds?: number | null;
    initial_estimate_recorded_at?: number | null;
    expected_start_at: number | null;
    expected_finish_at: number | null;
    stage: string | null;
    progress: number | null;
    progress_scope?: 'job' | 'stage' | null;
    segment_index?: number | null;
    segment_count?: number | null;
    segment_progress?: number | null;
    error: string | null;
    result_path: string | null;
    result_bytes: number | null;
    has_source_image: boolean;
    /** Number of user images in a multi-reference request, excluding any built-in portrait. */
    source_image_count?: number;
    has_source_video?: boolean;
    command_variant?: string | null;
    source_kind?: VideoSourceKind | null;
    has_source_audio?: boolean;
    /** The soundtrack is a song the worker composed for the request, not the user's upload. */
    composed_song?: boolean;
    /** The composed soundtrack is an instrumental score for a dialogue-free edit. */
    composed_score?: boolean;
    source_audio_seconds?: number | null;
    /** The part of a longer song or source video that was used. */
    source_excerpt?: {
        start_seconds: number; end_seconds: number; source_seconds: number;
        label: string; chosen: 'range' | 'auto' | 'start';
    } | null;
    source_image_composition?: 'generated' | 'local_qwen' | null;
    created_at: number;
    updated_at: number;
    started_at: number | null;
    completed_at: number | null;
    runtime_seconds: number | null;
    /** GPU render time summed across every lease and attempt. */
    render_seconds?: number | null;
    delivered_at: number | null;
    worker_online: boolean;
    worker_busy: boolean;
    paused_until: number | null;
    dispatch_paused: boolean;
    gpu_queue_state?: 'submitting' | 'queued' | 'admitted' | null;
    gpu_queue_submitted_at?: number | null;
    gpu_admitted_at?: number | null;
    gpu_queue_wait_seconds?: number | null;
    gpu_queue_position?: number | null;
    gpu_queue_jobs_ahead?: number | null;
    gpu_estimated_admission_low_at?: number | null;
    gpu_estimated_admission_high_at?: number | null;
    gpu_queue_block_reason?: string | null;
    gpu_queue_block_detail?: string | null;
}

// Still images from the desktop's local Qwen models, queued on the video worker.
export type QwenImageModelId = 'qwenimage' | 'qwenedit';
export const QWEN_IMAGE_MODELS: Record<QwenImageModelId, { displayName: string; requiresReference: boolean }> = {
    qwenimage: { displayName: 'Qwen Image 2.1', requiresReference: false },
    qwenedit: { displayName: 'Qwen-Image-Edit-2511', requiresReference: true },
};
export const QWEN_IMAGE_MAX_REFERENCES = 3;
export const QWEN_IMAGE_MAX_USER_JOBS = 3;
export const QWEN_IMAGE_MAX_ATTEMPTS = 2;
export const QWEN_IMAGE_RESULT_MAX_BYTES = 25 * 1024 * 1024;
export const QWEN_IMAGE_ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9', '21:9'] as const;
export type QwenImageAspect = typeof QWEN_IMAGE_ASPECTS[number];
export type QwenImageJobStatus = 'queued' | 'running' | 'ready' | 'delivered' | 'failed';

export interface QwenImageJobView {
    id: string;
    model: QwenImageModelId;
    prompt: string;
    prompt_tease: string | null;
    fast: boolean;
    requester_id: string;
    channel_id: string;
    command_message_id: string;
    status_message_id: string;
    status: QwenImageJobStatus;
    stage: string | null;
    error: string | null;
    result_path: string | null;
    queue_position: number | null;
    video_rendering: boolean;
    worker_online: boolean;
    runtime_seconds: number | null;
}

export function isQwenImageModel(value: unknown): value is QwenImageModelId {
    return value === 'qwenimage' || value === 'qwenedit';
}

export interface VideoWorkerHello {
    source_audio_version?: number;
    song_compose_version?: number;
    song_download_version?: number;
    /** 1: downloads a linked YouTube video for the broker when an edit is submitted. */
    source_video_download_version?: number;
    video_edit_version?: number;
    recovery_version?: number;
    type: 'hello';
    protocol: number;
    worker_id: string;
    capabilities: VideoModelId[];
    image_models?: QwenImageModelId[];
    current_image_job?: { id: string; lease_id: string } | null;
    current_job: string | null;
    warm_model?: VideoGeneratorModelId | null;
    current_lease?: string | null;
    scheduler?: VideoWorkerSchedulerState;
    estimates?: Partial<Record<VideoModelId, { low: number; high: number }>>;
}

export interface VideoWorkerSchedulerState {
    available: boolean;
    mode?: 'normal' | 'draining' | 'enteringGaming' | 'gaming' | null;
    gaming_ready?: boolean;
    health?: 'healthy' | 'recovering' | 'probing' | 'externalBusy' | null;
}

export function isVideoModel(value: unknown): value is VideoModelId {
    return value === 'ltx'
        || value === 'ltxfast'
        || value === 'minimax'
        || value === 'minimaxfast';
}

export function discordVideoUploadLimitBytes(premiumTier: unknown): number {
    const tier = Number(premiumTier);
    if (Number.isFinite(tier) && tier >= 3) return VIDEO_DISCORD_TIER_3_UPLOAD_BYTES;
    if (Number.isFinite(tier) && tier >= 2) return VIDEO_DISCORD_TIER_2_UPLOAD_BYTES;
    return VIDEO_DISCORD_BASELINE_UPLOAD_BYTES;
}

function videoDurationSeconds(value: string, unit: string): number | null {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    return amount * (/^m/i.test(unit) ? 60 : 1);
}

/**
 * Extract only an explicitly stated total video duration. Shot-level pauses and
 * beat timings are deliberately ignored unless a complete 0:00-based timeline
 * supplies the total endpoint.
 */
function videoDurationRequirement(prompt: string): { seconds: number; numberRange: [number, number] | null } | null {
    const text = String(prompt || '').replace(/[‐‑‒–—]/g, '-')
        .replace(/"[^"\n]*"|“[^”\n]*”|(?<!\w)'[^'\n]*'(?!\w)/g, quote => ' '.repeat(quote.length));
    const unit = '(seconds?|secs?|minutes?|mins?)';
    const amount = '(\\d+(?:\\.\\d+)?)';
    const explicitPatterns = [
        new RegExp(`\\b(?:make|keep)\\s+(?:it|(?:the|this)\\s+(?:video|clip|animation|film|short))\\s+(?:exactly\\s+)?${amount}\\s*${unit}\\b`, 'i'),
        new RegExp(`\\b(?:total(?:\\s+(?:video\\s+)?)?(?:duration|runtime|length)|duration|runtime|length)\\s*(?:of|=|:|is|be)?\\s*${amount}\\s*${unit}\\b`, 'i'),
        new RegExp(`\\b(?:video|clip|animation|timelapse|film|sequence|montage|short)\\s+(?:with\\s+)?(?:a\\s+)?(?:total\\s+)?(?:duration|runtime|length)?\\s*(?:of|=|:|is|be|lasting|lasts|should\\s+be|must\\s+be)?\\s*${amount}\\s*${unit}\\b`, 'i'),
        new RegExp(`\\b${amount}\\s*${unit}\\s*(?:long|in\\s+total|total|overall)\\b`, 'i'),
    ];
    for (const expression of explicitPatterns) {
        const match = expression.exec(text);
        if (!match) continue;
        const seconds = videoDurationSeconds(match[1], match[2]);
        if (seconds !== null) {
            const start = match.index + match[0].indexOf(match[1]);
            return { seconds, numberRange: [start, start + match[1].length] };
        }
    }

    const modifier = new RegExp(`\\b${amount}\\s*(?:-\\s*)?${unit}\\b`, 'gi');
    let candidate: RegExpExecArray | null;
    while ((candidate = modifier.exec(text)) !== null) {
        const after = text.slice(candidate.index + candidate[0].length, candidate.index + candidate[0].length + 100);
        const media = /\b(?:video|clip|animation|timelapse|film|sequence|montage|short)\b/i.exec(after);
        if (!media) continue;
        const bridge = after.slice(0, media.index);
        if (/\b(?:then|after|before|followed|pause|wait|hold)\b/i.test(bridge)
            || new RegExp(`\\b${amount}\\s*(?:-\\s*)?${unit}\\b`, 'i').test(bridge)) continue;
        const seconds = videoDurationSeconds(candidate[1], candidate[2]);
        if (seconds !== null) return { seconds, numberRange: [candidate.index, candidate.index + candidate[1].length] };
    }

    const timeline = /\b(\d{1,2}):([0-5]\d(?:\.\d+)?)\s*-\s*(\d{1,2}):([0-5]\d(?:\.\d+)?)\b/g;
    let timelineMatch: RegExpExecArray | null;
    let beginsAtZero = false;
    let endpoint = 0;
    while ((timelineMatch = timeline.exec(text)) !== null) {
        const start = Number(timelineMatch[1]) * 60 + Number(timelineMatch[2]);
        const finish = Number(timelineMatch[3]) * 60 + Number(timelineMatch[4]);
        if (start === 0) beginsAtZero = true;
        if (finish > start) endpoint = Math.max(endpoint, finish);
    }
    return beginsAtZero && endpoint > 0 ? { seconds: endpoint, numberRange: null } : null;
}

export function requestedVideoDurationSeconds(prompt: string): number | null {
    return videoDurationRequirement(prompt)?.seconds ?? null;
}

/** Timing and outline metadata belong in structure, not visible/spoken content. */
export function videoPromptContentNumbers(prompt: string): string[] {
    const quotes = [...prompt.matchAll(/"[^"\n]*"|“[^”\n]*”|(?<!\w)'[^'\n]*'(?!\w)/g)];
    let content = prompt.replace(/"[^"\n]*"|“[^”\n]*”|(?<!\w)'[^'\n]*'(?!\w)/g,
        quote => ' '.repeat(quote.length));
    for (const pattern of [
        /^\s*(?:[-*]\s*)?(?:scene|shot|beat)\s+\d+\s*(?:[:.)\-–—]|$)/gim,
        /\[(?:scene|shot|beat)\s+\d+\]/gi,
        /^\s*\d+[.)]\s+/gm,
        /\b\d+\s+(?:scenes?|shots?|beats?)\b/gi,
        /\b\d{1,2}:[0-5]\d(?:\.\d+)?\s*[-–—]\s*\d{1,2}:[0-5]\d(?:\.\d+)?\b/g,
        /\bat\s+\d{1,2}:[0-5]\d(?:\.\d+)?\b/gi,
    ]) content = content.replace(pattern, match => ' '.repeat(match.length));
    for (const quote of quotes) {
        content = content.slice(0, quote.index!) + quote[0] + content.slice(quote.index! + quote[0].length);
    }
    // Repeated duration instructions must not become duplicate story requirements.
    for (;;) {
        const range = videoDurationRequirement(content)?.numberRange;
        if (!range) break;
        content = content.slice(0, range[0]) + ' '.repeat(range[1] - range[0]) + content.slice(range[1]);
    }
    return [...new Set(content.match(/\b\d+(?:\.\d+)?\b/g) || [])];
}

export function sanitizeVideoWorkerText(
    value: unknown,
    fallback: string,
    maxLength = 255,
): string {
    const compact = String(value || '').replace(/\s+/g, ' ').trim();
    const completedPath = /^Completed\s+([^:]{1,80}):\s*(?:[A-Za-z]:[\\/]|\\\\|\/(?:home|mnt|Users|tmp|var|opt|srv)\/)/i.exec(compact);
    if (completedPath) {
        const label = completedPath[1].trim();
        return (label.toLowerCase().endsWith('segment')
            ? `${label} complete`
            : `${label} segment complete`).slice(0, maxLength);
    }
    const sanitized = compact
        .replace(/\b[A-Za-z]:[\\/][^\r\n]*/g, '[local file]')
        .replace(/\\\\[^\r\n]*/g, '[local file]')
        .replace(/(^|\s)\/(?:home|mnt|Users|tmp|var|opt|srv)\/[^\r\n]*/g, '$1[local file]')
        .trim();
    return (sanitized || fallback).slice(0, maxLength);
}

export function parsePauseDuration(value: string | undefined): number {
    if (!value) return 6 * 60 * 60;
    const match = /^(\d+(?:\.\d+)?)(m|h|d)$/i.exec(value.trim());
    if (!match) throw new Error('Pause duration must look like 30m, 6h, or 1d.');
    const multiplier = match[2].toLowerCase() === 'm'
        ? 60
        : match[2].toLowerCase() === 'h'
            ? 60 * 60
            : 24 * 60 * 60;
    const seconds = Number(match[1]) * multiplier;
    if (seconds < 60 || seconds > 7 * 24 * 60 * 60) {
        throw new Error('Pause duration must be between 1 minute and 7 days.');
    }
    return Math.round(seconds);
}
