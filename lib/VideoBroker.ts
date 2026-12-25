import { recoveryMusic } from './VideoMusic.js';
import { config } from './Config.js';
import { planForOwner } from './PersonalPlan.js';
import { recoveryKeyframeAspect } from './VideoCanvas.js';
import { recoveryVideoProgress, recoveryCheckpointProgress, recoveryProgressContext } from './VideoProgress.js';
import { groundVideoEditTarget, locateVideoEditHead, parseVideoEditTargetAbsences, parseVideoEditTargetBoxes, videoEditHeadWording, validateVideoEditDecision, VideoEditMode, videoEditSampleTimes, VideoEditSubjects, videoEditTargetAbsences, VideoEditTargetAbsence, VideoEditTargetBox } from './VideoEditIntent.js';
import { reviewVideoEdit, validateEditReview, VIDEO_EDIT_REVIEW_VERSION, EditReview, EditReviewSample } from './VideoEditReview.js';
import { writeRemakePrompt, VIDEO_EDIT_REMAKE_PROMPT_VERSION } from './VideoEditRemakePrompt.js';
import { describeVideoEditReference, validateVideoEditReference, VIDEO_EDIT_REFERENCE_VERSION } from './VideoEditReference.js';
import { sourceAudioDescriptor, storeVideoSourceAudio, pinVideoPlanToAudio, StoredVideoSourceAudio, SubmittedVideoSourceAudio,
    transcribeVideoSourceAudio, videoSourceAudioPlannerGuidance, parseVideoSourceAudioLyrics, VideoSourceAudioLyrics,
    cutVideoSourceAudio, resolveVideoSourceExcerptLyrics, normalizeVideoSourceAudio, storeVideoSourceAudioFromClip,
    detectVideoScoreTiming } from './VideoSourceAudio.js';
import { mayWantComposedSong, videoComposedSongEnabled, VideoSongDecision, writeVideoSong } from './VideoComposedSong.js';
import { extractVideoSourceRange, selectVideoSourceAudioExcerpt, videoSourceRange, VideoSourceExcerpt, VideoSourceRange } from './VideoSourceExcerpt.js';
import { sourceClipDescriptor, storeVideoSourceClip, StoredVideoSourceClip, SubmittedVideoSourceClip, VIDEO_EDIT_LEGACY_MIN_SECONDS, VIDEO_EDIT_MAX_BYTES, VIDEO_EDIT_SINGLE_PASS_MAX_SECONDS } from './VideoSourceClip.js';
import { videoOutputFormatForSources, VideoOutputFormat } from './VideoGifDelivery.js';
import { VIDEO_RECOVERY_VERSION, VIDEO_RECOVERY_MAX_RENDER_ATTEMPTS, UnapprovedLocalRecoveryPlanError, approvedLocalRecoveryContract, continueUnbrokenLocalSegments, recoveryHash, recoveryLimitReached, repairVideoTiming, requireRecoveryPlanningPolicy } from './VideoRecovery.js';
import { createVideoPlanWithMuseFallback, prepareRecoveryPlan, prepareRecoveryPlanWithMuseFallback, RecoveryLocalPlanRequired, RecoveryStoppedError } from './VideoRecoveryService.js';
import { checkVideoCharacterContinuity, checkVideoOpeningIdentity, continuityRestoreNeeded, decodeContinuityImage, recoveryReferenceRole, recoverySceneReferenceRole,
    validateContinuityDecision, validateOpeningIdentityDecision } from './VideoCharacterContinuity.js';
import { createHash, randomUUID } from 'crypto';
import { createServer, IncomingMessage, ServerResponse } from 'http';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { pathToFileURL } from 'url';
import sqlite3 from 'sqlite3';
import { WebSocket, WebSocketServer } from 'ws';

import { configuredVideoOptimization, type VideoOptimizationSelection } from './VideoOptimizationRollout.js';
import {
    ACTIVE_VIDEO_STATUSES,
    LEASED_VIDEO_STATUSES,
    QWEN_IMAGE_ASPECTS,
    QWEN_IMAGE_MAX_ATTEMPTS,
    QWEN_IMAGE_MAX_REFERENCES,
    QWEN_IMAGE_MAX_USER_JOBS,
    QWEN_IMAGE_MODELS,
    QWEN_IMAGE_RESULT_MAX_BYTES,
    QwenImageJobView,
    QwenImageModelId,
    UNFINISHED_VIDEO_STATUSES,
    VIDEO_DISCORD_BASELINE_UPLOAD_BYTES,
    VIDEO_IMAGE_ONLY_AUTO_PROMPT,
    VIDEO_MAX_GLOBAL_JOBS,
    VIDEO_MAX_TOTAL_DURATION_SECONDS,
    VIDEO_MAX_USER_JOBS,
    VIDEO_MODELS,
    VIDEO_PLANNER_GUIDANCE_MAX_CHARS,
    VIDEO_MUSE_PLANNER_MODEL,
    VIDEO_MUSE_PLANNER_NOTICE,
    VIDEO_QWEN_PLANNER_NOTICE,
    VIDEO_PROTOCOL_VERSION,
    VIDEO_RESULT_MAX_BYTES,
    VIDEO_SOURCE_IMAGE_MAX_BYTES,
    VIDEO_SOURCE_IMAGE_MIME_TYPES,
    VIDEO_SOURCE_COMPOSITION_TIMEOUT_MS,
    VideoGalleryEntry,
    VideoJobStatus,
    VideoJobView,
    VideoGeneratorModelId,
    VideoMetricSpan,
    VideoModelId,
    VideoSourceCompositeProvider,
    VideoWorkerHello,
    VideoWorkerSchedulerState,
    isQwenImageModel,
    isVideoModel,
    requestedVideoDurationSeconds,
    sanitizeVideoWorkerText,
} from './VideoProtocol.js';
import { loadVideoSettings } from './VideoSettings.js';
import { bearer, readImageBody, readJson, safeToken, writeImage, writeJson } from './VideoBrokerHttp.js';
import {
    boundedNumber,
    generatorModel,
    normalizedMetricSpan,
    normalizedWorkerMetrics,
    schedulerAcceptsReservations,
    schedulerPausesDispatch,
    workerProgressFields,
    workerScheduler,
} from './VideoWorkerPayloads.js';
import { imageExtension } from './VideoImageMime.js';
import {
    StoredVideoSourceImage,
    VideoAttachmentSourceImageDescriptor,
    VideoSourceImageDescriptor,
    isClipSourceImage,
    isPresetSourceImage,
    videoImageInputs,
    storeCompositedSourceImage,
    storeVideoSourceImage,
    videoCharacterBodySheet,
} from './VideoSourceImage.js';
import { composeOalgoSourceImages, createOalgoSceneOpening } from './VideoOalgoComposite.js';
import { composeVideoReferences, localReferencePreview, videoReferenceGuidance } from './VideoReferences.js';
import {
    MEXIMUTT,
    VideoCharacter,
    bindLocalPresetIdentity,
    videoCharacterForCommand,
    videoCharacterForPreset,
    videoCharacterPhotorealKeyframe,
} from './VideoCharacters.js';
import { average, maximum, median, minimum, percentile, projectedVideoFinishAt, videoPlanRuntimeScale } from './VideoRuntimeStats.js';
import {
    FrontierPlannerRejectedError,
    VIDEO_PLANNER_MODEL,
    VideoPlanSourceImage,
    configuredPrimaryVideoPlannerOptions,
    createFrontierVideoPlan,
    validateLocalVideoPlanForKeyframe,
    videoPlannerFingerprint,
} from './VideoFrontierPlanner.js';
import {
    VIDEO_KEYFRAME_ASPECT_RATIOS,
    VIDEO_KEYFRAME_FAST_LITE_MODEL,
    VIDEO_KEYFRAME_MAX_BYTES,
    VideoKeyframeAspectRatio,
    VideoKeyframeOptions,
    VideoKeyframeResult,
    VideoKeyframeError,
    configuredVideoKeyframeStrategy,
    configuredVideoKeyframeVariant,
    createFrontierVideoKeyframe,
    createVideoEditStill,
    createVideoIdentityRestoreStill,
    videoEditReplacesHeadwear,
    VIDEO_EDIT_STILL_ATTEMPTS,
    VIDEO_EDIT_STILL_ROUND_ATTEMPTS,
    videoEditStillWithEffects,
    isModerationFailure,
    generateFrontierVideoKeyframeCandidate,
} from './VideoKeyframeProvider.js';
import {
    VideoKeyframeReference,
    countVideoKeyframeReferenceRequirements,
    resolveVideoKeyframeReferences,
} from './VideoKeyframeReferences.js';
import {
    VideoProviderAttempt,
    VideoProviderHooks,
    VideoProviderUsage,
    VideoUsagePersistenceError,
    configuredVideoOpenAIServiceTier,
    requestedOpenAIServiceTier,
    videoUsageCost,
} from './VideoUsage.js';
import {
    VIDEO_SEGMENT_KEYFRAME_PLANNER_MODEL,
    createVideoSegmentKeyframeContracts,
    derivedSegmentKeyframePlan,
    openingKeyframeSegment,
    openingInstantDirection,
    videoSegmentKeyframeTargetIndexes,
    videoSegmentUsesFrameZeroIdentity,
} from './VideoSegmentKeyframePlanner.js';

const ACTIVE_SQL = ACTIVE_VIDEO_STATUSES.map(status => `'${status}'`).join(',');
const LEASED_SQL = LEASED_VIDEO_STATUSES.map(status => `'${status}'`).join(',');
const LOCAL_VIDEO_PLANNER_MODEL = 'hauhaucs-qwen3.8:27b-q4kp-mtp';
// Used until the first replacement edit completes; production edits take
// about 2.5-12 minutes, far less than a full generation.
const VIDEO_EDIT_FALLBACK_LOW_SECONDS = 150;
const VIDEO_EDIT_FALLBACK_HIGH_SECONDS = 720;
type VideoRuntimeKind = 'generate' | 'edit';
export const OALGO_PHOTOREAL_KEYFRAME = videoCharacterPhotorealKeyframe(MEXIMUTT);

interface BrokerOptions {
    videoEditReviewer?: typeof reviewVideoEdit;
    videoEditRemakePrompter?: typeof writeRemakePrompt;
    videoEditReferenceDescriber?: typeof describeVideoEditReference;
    videoEditGrounder?: typeof groundVideoEditTarget;
    sourceVideoDownloader?: typeof storeVideoSourceClip;
    recoveryEnabled?: boolean;
    recoveryPlanner?: typeof prepareRecoveryPlan;
    characterContinuityChecker?: typeof checkVideoCharacterContinuity;
    continuityRestoreGenerator?: typeof createVideoIdentityRestoreStill;
    openingIdentityChecker?: typeof checkVideoOpeningIdentity;
    host: string;
    port: number;
    dbPath: string;
    resultsDir: string;
    botToken: string;
    workerToken: string;
    heartbeatTimeoutMs?: number;
    preplanQueuedJobs?: boolean;
    frontierPlanner?: typeof createFrontierVideoPlan;
    segmentContractPlanner?: typeof createVideoSegmentKeyframeContracts;
    keyframeGenerator?: (
        plan: Record<string, any>,
        references?: VideoKeyframeReference[],
        options?: VideoKeyframeOptions,
    ) => Promise<VideoKeyframeResult>;
    keyframeCandidateGenerator?: typeof generateFrontierVideoKeyframeCandidate;
    videoEditStillGenerator?: typeof createVideoEditStill;
    videoEditHeadLocator?: typeof locateVideoEditHead;
    keyframeReferenceResolver?: (
        plan: Record<string, any>,
        jobDirectory: string,
        hooks?: VideoProviderHooks,
    ) => Promise<VideoKeyframeReference[]>;
    sourceAudioDownloader?: typeof storeVideoSourceAudio;
    sourceAudioVideoDownloader?: typeof storeVideoSourceAudioFromClip;
    sourceAudioTranscriber?: typeof transcribeVideoSourceAudio;
    scoreTimer?: typeof detectVideoScoreTiming;
    songWriter?: typeof writeVideoSong;
    sourceAudioExcerptSelector?: typeof selectVideoSourceAudioExcerpt;
    sourceAudioCutter?: typeof cutVideoSourceAudio;
    sourceImageDownloader?: (
        descriptor: VideoSourceImageDescriptor,
        directory: string,
    ) => Promise<StoredVideoSourceImage>;
    sourceImageComposer?: (
        base: StoredVideoSourceImage,
        attached: StoredVideoSourceImage,
        prompt: string,
        hooks: VideoProviderHooks,
        provider?: VideoSourceCompositeProvider,
        character?: VideoCharacter,
    ) => Promise<VideoKeyframeResult>;
}

interface WorkerConnection {
    recoveryVersion: number;
    sourceAudioVersion: number;
    /** 1: composes a song request's soundtrack with MiniMax Music 3 before planning. */
    songComposeVersion: number;
    songDownloadVersion: number;
    sourceVideoDownloadVersion: number;
    videoEditVersion: number;
    socket: WebSocket;
    id: string;
    capabilities: VideoModelId[];
    lastHeartbeat: number;
    currentJob: string | null;
    ready: boolean;
    warmModel: VideoGeneratorModelId | null;
    leaseId: string | null;
    scheduler: VideoWorkerSchedulerState;
    // The desktop advertises idle capacity right after every hello acknowledgement.
    // When the hello itself already leased a job, that advertisement must not be
    // mistaken for a release of the lease that is still in flight to the worker.
    startupReadyPending: boolean;
    imageModels: QwenImageModelId[];
    currentImageJob: { id: string; leaseId: string } | null;
}

interface ImageJobRow {
    id: number;
    public_id: string;
    idempotency_key: string;
    model: QwenImageModelId;
    prompt: string;
    aspect: string | null;
    fast: number;
    prompt_tease: string | null;
    requester_id: string;
    origin_bot_id: string;
    channel_id: string;
    guild_id: string | null;
    command_message_id: string;
    status_message_id: string;
    status: QwenImageJobView['status'];
    stage: string | null;
    error: string | null;
    attempt: number;
    reference_json: string;
    worker_id: string | null;
    lease_token: string | null;
    result_path: string | null;
    result_bytes: number | null;
    created_at: number;
    updated_at: number;
    started_at: number | null;
    completed_at: number | null;
    runtime_seconds: number | null;
    notified_at: number | null;
}


interface VideoControlState {
    paused_until: number | null;
    dispatch_paused: boolean;
    gpuq_gaming_requested: boolean | null;
    gpuq_request_id: number;
}

interface ProvisionalKeyframeReferenceResult {
    references: VideoKeyframeReference[];
    status: 'ok' | 'error';
    durationSeconds: number;
}

interface ProvisionalKeyframePrefetch {
    identity: string;
    controller: AbortController;
    referencesRequested: number;
    references: Promise<ProvisionalKeyframeReferenceResult>;
    candidate: Promise<VideoKeyframeResult>;
    cleanupTimer: NodeJS.Timeout;
}

interface JobRow {
    recovery_json?: string | null;
    recovery_next_at?: number | null;
    recovery_version?: number;
    delivery_message_id?: string | null;
    delivery_revision?: number;
    delivered_revision?: number;
    id: number;
    public_id: string;
    optimization_json: string | null;
    idempotency_key: string;
    model: VideoModelId;
    prompt: string;
    planner_guidance: string | null;
    command_variant: string | null;
    source_mode: string | null;
    requested_at: number | null;
    requested_duration_seconds: number | null;
    delivery_limit_bytes: number;
    output_format: VideoOutputFormat;
    prompt_tease: string | null;
    requester_id: string;
    origin_bot_id: string;
    channel_id: string;
    guild_id: string | null;
    command_message_id: string;
    status_message_id: string;
    status: VideoJobStatus;
    attempt: number;
    readiness_retries: number;
    experiment_id: string | null;
    variant_id: string;
    planner_fingerprint: string | null;
    keyframe_strategy: string | null;
    estimate_low_seconds: number;
    estimate_high_seconds: number;
    estimate_ready: number;
    initial_estimate_low_seconds: number | null;
    initial_estimate_high_seconds: number | null;
    initial_estimate_recorded_at: number | null;
    stage: string | null;
    progress: number | null;
    progress_scope: 'job' | 'stage' | null;
    segment_index: number | null;
    segment_count: number | null;
    segment_progress: number | null;
    worker_id: string | null;
    lease_expires_at: number | null;
    lease_token: string | null;
    gpu_queue_state: 'submitting' | 'queued' | 'admitted' | null;
    gpu_queue_submitted_at: number | null;
    gpu_admitted_at: number | null;
    gpu_queue_wait_seconds: number | null;
    gpu_queue_position: number | null;
    gpu_queue_jobs_ahead: number | null;
    gpu_estimated_admission_low_at: number | null;
    gpu_estimated_admission_high_at: number | null;
    gpu_queue_block_reason: string | null;
    gpu_queue_block_detail: string | null;
    result_path: string | null;
    result_sha256: string | null;
    result_bytes: number | null;
    error: string | null;
    created_at: number;
    updated_at: number;
    started_at: number | null;
    completed_at: number | null;
    runtime_seconds: number | null;
    render_seconds: number | null;
    delivered_at: number | null;
    notified_at: number | null;
    /** A regenerate retried without posting: the bots see the job only once it is ready. */
    quiet_regenerate?: number;
    planner_json: string | null;
    frontier_analysis_json: string | null;
    planner_model: string | null;
    source_audio_path: string | null;
    source_audio_seconds: number | null;
    source_audio_lyrics_json: string | null;
    /** 'composed' when the worker composed the song; null for a user's upload. */
    source_audio_origin: 'composed' | 'recording' | null;
    source_excerpt_json: string | null;
    source_kind: VideoJobView['source_kind'];
    source_video_path: string | null;
    source_video_seconds: number | null;
    video_edit_target: string | null;
    video_edit_effects: string | null;
    video_edit_subjects: VideoEditSubjects | null;
    video_edit_target_boxes: string | null;
    video_edit_mode: VideoEditMode | null;
    video_replacement_prompt: string | null;
    source_image_path: string | null;
    source_image_mime: string | null;
    source_image_bytes: number | null;
    source_image_composite_path: string | null;
    source_image_composite_mime: string | null;
    source_image_composite_bytes: number | null;
    source_image_composition: 'generated' | 'local_qwen' | null;
    source_references_json: string | null;
    keyframe_path: string | null;
    keyframe_mime: string | null;
    keyframe_provider: string | null;
    keyframe_model: string | null;
    affinity_bypasses: number;
}

/** Only multi-image jobs need this field. The first upload uses the existing
 * source (or character composition) columns so pre-existing jobs stay readable. */
interface StoredVideoReferences {
    count: number;
    additional?: StoredVideoSourceImage[];
    provider?: VideoSourceCompositeProvider;
}

function storedReferences(job: JobRow): StoredVideoReferences | null {
    return job.source_references_json ? JSON.parse(job.source_references_json) : null;
}

interface SegmentKeyframeRow {
    job_public_id: string;
    segment_index: number;
    path: string;
    mime_type: typeof VIDEO_SOURCE_IMAGE_MIME_TYPES[number];
    provider: string;
    model: string;
    created_at: number;
}

interface VideoJobMetricRow {
    job_public_id: string;
    model: VideoModelId;
    generator_model: VideoGeneratorModelId;
    total_seconds: number;
    output_duration_seconds: number | null;
    generated_duration_seconds: number | null;
    width: number | null;
    height: number | null;
    fps: number | null;
    segment_count: number | null;
    output_bytes: number | null;
    source_image: number;
    gpu_name: string | null;
    driver_version: string | null;
    vram_total_mb: number | null;
    vram_peak_mb: number | null;
    vram_average_mb: number | null;
    vram_free_min_mb: number | null;
    gpu_utilization_average: number | null;
    gpu_utilization_peak: number | null;
    power_average_watts: number | null;
    temperature_peak_c: number | null;
    pcie_link_width_min: number | null;
    pcie_link_width_max: number | null;
    hardware_slowdown_samples: number | null;
    thermal_slowdown_samples: number | null;
    power_brake_slowdown_samples: number | null;
    gpu_samples: number | null;
    worker_sha256: string | null;
    generator_sha256: string | null;
    python_version: string | null;
    comfy_aimdo_version: string | null;
    warm_model_before: VideoGeneratorModelId | null;
    warm_model_after: VideoGeneratorModelId | null;
    quality: string | null;
    fast: number;
    turbo4: number;
    ltx_one_stage: number;
    recorded_at: number;
    planner_model: string | null;
    keyframe_provider: string | null;
    keyframe_model: string | null;
    experiment_id: string | null;
    variant_id: string;
    planner_fingerprint: string | null;
    keyframe_strategy: string | null;
}

interface VideoJobSpanRow {
    job_public_id: string;
    source: VideoMetricSpan['source'];
    name: string;
    segment_index: number;
    duration_seconds: number;
    metadata_json: string | null;
}

function plannedIntent(row: JobRow): string | null {
    if (!row.planner_json) return null;
    try {
        const intent = JSON.parse(row.planner_json)?.intent;
        return typeof intent === 'string' && intent.trim()
            ? sanitizeVideoWorkerText(intent, '', 1000).trim() || null
            : null;
    } catch {
        return null;
    }
}

function generationNotice(row: JobRow): string | null {
    if (!row.planner_json) return null;
    try {
        const notice = JSON.parse(row.planner_json)?.generation_notice;
        const clean = typeof notice === 'string' ? sanitizeVideoWorkerText(notice, '', 1000).trim() : '';
        const plannerNotice = row.planner_model === VIDEO_MUSE_PLANNER_MODEL ? VIDEO_MUSE_PLANNER_NOTICE
            : row.planner_model === LOCAL_VIDEO_PLANNER_MODEL ? VIDEO_QWEN_PLANNER_NOTICE : '';
        const attribution = plannerNotice && !clean.includes(plannerNotice) ? plannerNotice : '';
        return [attribution, clean].filter(Boolean).join('\n') || null;
    } catch {
        return null;
    }
}

const FRONTIER_REJECTION_PREFIX = 'local-fallback:';

function cachedFrontierRejection(plannerModel: string | null): string | null {
    if (!plannerModel?.startsWith(FRONTIER_REJECTION_PREFIX)) return null;
    return plannerModel.slice(FRONTIER_REJECTION_PREFIX.length).trim() || 'other';
}

function parseStoredFrontierAnalysis(value: string | null): Record<string, any> | null {
    if (!value) return null;
    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

export type VideoFailureDisposition = 'fail' | 'retry' | 'wait-readiness' | 'wait-gaming';

/** gpuq stopped the job's GPU lease because Gaming Mode began; nothing about the job failed. */
export function gamingModePreempted(error: string): boolean {
    return /gaming mode/i.test(error) && /stopped to free the gpu|preempt/i.test(error);
}

/** The desktop has exhausted candidate validation, rather than lost a service. */
export function localPlanningExhausted(error: string): boolean {
    return error.startsWith('local_planning_exhausted:');
}

export function duplicateVideoTerminalEventMatches(
    message: Record<string, any>,
    job: { status: VideoJobStatus; lease_token: string | null; error?: string | null; stage?: string | null },
): boolean {
    const leaseMatches = !job.lease_token || message.lease_id === undefined
        || message.lease_id === job.lease_token;
    if (!leaseMatches) return false;
    if (message.event === 'complete') return job.status === 'ready' || job.status === 'delivered';
    if (message.event === 'cancelled') {
        return job.status === 'cancelled'
            || (message.reason === 'pause' && job.status === 'queued' && job.stage === 'Paused for desktop use');
    }
    if (message.event === 'failed') {
        return job.status === 'failed'
            || (job.status === 'queued'
                && job.error === sanitizeVideoWorkerText(message.error, 'Worker failure', 2000));
    }
    return false;
}

export function videoFailureDisposition(
    error: string,
    retryable: boolean,
    attempt: number,
    readinessRetries: number,
    previousError: string | null,
): VideoFailureDisposition {
    // Auto Gaming Mode follows games, so a preemption is routine. The next lease
    // holds in gpuq's queue until the game exits and costs no retry attempt.
    if (gamingModePreempted(error)) return 'wait-gaming';
    if (!retryable || localPlanningExhausted(error)) return 'fail';
    const normalized = error.trim().toLowerCase().replace(/\s+/g, ' ');
    const readiness = /(?:gpuq|gpu reservation|comfyui|comfy).*(?:ready|readiness|start|respond|timeout|timed out)/.test(normalized)
        || /(?:timeout|timed out).*(?:gpuq|gpu reservation|comfyui|comfy)/.test(normalized);
    if (readiness) return readinessRetries < 6 ? 'wait-readiness' : 'fail';
    if (previousError?.trim() === error.trim() && attempt > 0) return 'fail';
    return attempt < 2 ? 'retry' : 'fail';
}

/** The worker's "left,top,right,bottom" target box inside an isolated crop, as fractions. */
export function parseSubjectBox(header: string | string[] | undefined): [number, number, number, number] | undefined {
    if (typeof header !== 'string' || header.length > 64) return undefined;
    const values = header.split(',').map(Number);
    if (values.length !== 4 || values.some(value => !Number.isFinite(value) || value < 0 || value > 1)) return undefined;
    const [left, top, right, bottom] = values;
    return right > left && bottom > top ? [left, top, right, bottom] : undefined;
}

/** The accepted repaint the broker last stored for a shot of an edit, in whichever format it came. */
export function storedVideoEditStill(directory: string, shot: number): { bytes: Buffer; mimeType: string } | null {
    const suffix = shot > 1 ? `-${shot}` : '';
    const found = (['png', 'jpg', 'webp'] as const)
        .map(extension => ({ extension, path: join(directory, `video-edit-still${suffix}.${extension}`) }))
        .filter(candidate => existsSync(candidate.path))
        .sort((a, b) => statSync(b.path).mtimeMs - statSync(a.path).mtimeMs)[0];
    if (!found) return null;
    return { bytes: readFileSync(found.path), mimeType: found.extension === 'jpg' ? 'image/jpeg' : `image/${found.extension}` };
}

function parseStoredTargetBoxes(value: string | null): Array<VideoEditTargetBox | VideoEditTargetAbsence> | null {
    if (!value) return null;
    try {
        const stored = JSON.parse(value);
        const boxes = parseVideoEditTargetBoxes(stored);
        // Absent sample times go with the boxes; a worker that predates them skips entries without box_2d.
        return boxes.length ? [...boxes, ...parseVideoEditTargetAbsences(stored)] : null;
    } catch { return null; }
}

function nowSeconds(): number {
    return Math.floor(Date.now() / 1000);
}

function experimentLabel(value: unknown, fallback: string | null): string | null {
    const text = String(value || '').trim();
    if (!text) return fallback;
    return /^[a-zA-Z0-9._:-]{1,80}$/.test(text) ? text : fallback;
}

function statusPlaceholders(values: readonly string[]): string {
    return values.map(() => '?').join(',');
}

function segmentKeyframePlanIdentity(plan: Record<string, any>): string {
    const stablePlan = { ...plan };
    delete stablePlan.segment_keyframes;
    delete stablePlan._segment_keyframe_planner_model;
    return createHash('sha256').update(JSON.stringify(stablePlan)).digest('hex');
}

function keyframePlanIdentity(plan: Record<string, any>): string {
    return createHash('sha256').update(JSON.stringify(plan?.keyframe || null)).digest('hex');
}

/** Whether the image providers refused a frame, rather than failing to reach one. */
function frontierKeyframeDeclined(error: unknown): boolean {
    return error instanceof VideoKeyframeError
        ? ['moderation', 'review_unavailable', 'identity_review', 'composition_review'].includes(error.code)
        : isModerationFailure(error);
}

export function videoReplacementReferencePrompt(prompt: string, mode: VideoEditMode = 'replace'): string {
    return [
        mode === 'add' ? `Depict the new additions requested by the user: ${prompt}`
            : `Depict the replacement requested by the user: ${prompt}`,
        'Create a clear appearance reference for inserting this subject into an existing video.',
        'Show the entire subject, including its full body or complete shape, at a useful scale against a simple neutral background.',
        'Honor the requested species, number, colors, clothing, proportions, and visual style. For plural subjects, show the requested group together.',
        mode === 'add'
            ? 'Only depict the new additions; do not include the existing subject they join, captions, diagrams, or multiple views.'
            : 'Only depict the new replacement; do not include the original subject being removed, captions, diagrams, or multiple views.',
    ].join(' ');
}

export function videoReplacementReferencePlan(prompt: string, mode: VideoEditMode = 'replace'): Record<string, unknown> {
    return {
        intent: `Create a visual reference for this ${mode === 'add' ? 'added' : 'replacement'} subject: ${prompt}`,
        keyframe: {
            recommended: true,
            prompt: videoReplacementReferencePrompt(prompt, mode),
            reference_requirements: [],
        },
        segments: [],
    };
}

/** VIDEO_EDIT_REPAINT=0 keeps every replace edit on the H3 path. */
function videoEditRepaintEnabled(environment: NodeJS.ProcessEnv = process.env): boolean {
    return environment.VIDEO_EDIT_REPAINT !== '0';
}

export class VideoBroker {
    private readonly options: BrokerOptions;
    private readonly db: sqlite3.Database;
    private readonly server = createServer((req, res) => void this.handleHttp(req, res));
    private readonly wsServer = new WebSocketServer({ noServer: true });
    private worker: WorkerConnection | null = null;
    private writeChain: Promise<unknown> = Promise.resolve();
    private readonly preparationQueued = new Set<string>();
    private readonly preparationAttempted = new Set<string>();
    private dispatchChain: Promise<void> = Promise.resolve();
    private readonly plannerInFlight = new Map<string, Promise<{ plan: Record<string, any>; plannerModel: string }>>();
    private readonly segmentContractInFlight = new Map<string, Promise<void>>();
    private readonly keyframeInFlight = new Map<string, Promise<void>>();
    private readonly provisionalKeyframePrefetch = new Map<string, ProvisionalKeyframePrefetch>();
    private readonly segmentKeyframeInFlight = new Map<string, Promise<void>>();
    private segmentKeyframeSlots = 0;
    private readonly segmentKeyframeWaiters: Array<{
        key: string;
        origin: 'prefetch' | 'on_demand';
        resolve: (release: () => void) => void;
    }> = [];
    private readonly backgroundTasks = new Set<Promise<void>>();
    private heartbeatTimer: NodeJS.Timeout | null = null;
    private cleanupTimer: NodeJS.Timeout | null = null;
    private stopping = false;

    constructor(options: BrokerOptions) {
        this.options = options;
        mkdirSync(dirname(resolve(options.dbPath)), { recursive: true });
        mkdirSync(resolve(options.resultsDir), { recursive: true });
        this.db = new sqlite3.Database(options.dbPath);
        this.server.on('upgrade', (req, socket, head) => {
            const url = new URL(req.url || '/', 'http://localhost');
            if (url.pathname !== '/v1/worker' || !safeToken(bearer(req), this.options.workerToken)) {
                socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
                socket.destroy();
                return;
            }
            this.wsServer.handleUpgrade(req, socket, head, ws => this.acceptWorker(ws));
        });
    }

    private run(sql: string, params: any[] = []): Promise<{ changes: number; lastID: number }> {
        return new Promise((resolvePromise, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) reject(err);
                else resolvePromise({ changes: this.changes, lastID: this.lastID });
            });
        });
    }

    private get<T>(sql: string, params: any[] = []): Promise<T | undefined> {
        return new Promise((resolvePromise, reject) => {
            this.db.get(sql, params, (err, row) => err ? reject(err) : resolvePromise(row as T | undefined));
        });
    }

    private all<T>(sql: string, params: any[] = []): Promise<T[]> {
        return new Promise((resolvePromise, reject) => {
            this.db.all(sql, params, (err, rows) => err ? reject(err) : resolvePromise(rows as T[]));
        });
    }

    private withWriteLock<T>(callback: () => Promise<T>): Promise<T> {
        const result = this.writeChain.then(callback, callback);
        this.writeChain = result.then(() => undefined, () => undefined);
        return result;
    }

    private trackBackground(task: Promise<void>): void {
        this.backgroundTasks.add(task);
        void task.then(
            () => this.backgroundTasks.delete(task),
            error => {
                this.backgroundTasks.delete(task);
                console.error('Video broker background task failed', error);
            },
        );
    }

    private acquireSegmentKeyframeSlot(
        key: string,
        origin: 'prefetch' | 'on_demand',
    ): Promise<() => void> {
        const release = () => {
            const onDemand = this.segmentKeyframeWaiters.findIndex(waiter => waiter.origin === 'on_demand');
            const nextIndex = onDemand >= 0 ? onDemand : 0;
            const next = this.segmentKeyframeWaiters.splice(nextIndex, 1)[0];
            if (next) next.resolve(release);
            else this.segmentKeyframeSlots = Math.max(0, this.segmentKeyframeSlots - 1);
        };
        if (this.segmentKeyframeSlots < 2) {
            this.segmentKeyframeSlots += 1;
            return Promise.resolve(release);
        }
        return new Promise(resolvePromise => {
            this.segmentKeyframeWaiters.push({ key, origin, resolve: resolvePromise });
        });
    }

    private promoteSegmentKeyframeSlot(key: string): void {
        const waiting = this.segmentKeyframeWaiters.find(waiter => waiter.key === key);
        if (waiting) waiting.origin = 'on_demand';
    }

    async initialize(): Promise<void> {
        await this.run('PRAGMA journal_mode = WAL');
        await this.run('PRAGMA busy_timeout = 5000');
        await this.run(`CREATE TABLE IF NOT EXISTS video_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            public_id TEXT NOT NULL UNIQUE,
            idempotency_key TEXT NOT NULL UNIQUE,
            model TEXT NOT NULL,
            prompt TEXT NOT NULL,
            planner_guidance TEXT,
            requested_duration_seconds REAL,
            delivery_limit_bytes INTEGER NOT NULL DEFAULT ${VIDEO_DISCORD_BASELINE_UPLOAD_BYTES},
            prompt_tease TEXT,
            requester_id TEXT NOT NULL,
            origin_bot_id TEXT NOT NULL,
            channel_id TEXT NOT NULL,
            guild_id TEXT,
            command_message_id TEXT NOT NULL,
            status_message_id TEXT NOT NULL,
            status TEXT NOT NULL,
            attempt INTEGER NOT NULL DEFAULT 0,
            readiness_retries INTEGER NOT NULL DEFAULT 0,
            experiment_id TEXT,
            variant_id TEXT NOT NULL DEFAULT 'production-v1',
            planner_fingerprint TEXT,
            keyframe_strategy TEXT,
            estimate_low_seconds INTEGER NOT NULL,
            estimate_high_seconds INTEGER NOT NULL,
            estimate_ready INTEGER NOT NULL DEFAULT 0,
            initial_estimate_low_seconds INTEGER,
            initial_estimate_high_seconds INTEGER,
            initial_estimate_recorded_at INTEGER,
            stage TEXT,
            progress REAL,
            progress_scope TEXT,
            segment_index INTEGER,
            segment_count INTEGER,
            segment_progress REAL,
            worker_id TEXT,
            lease_expires_at INTEGER,
            lease_token TEXT,
            gpu_queue_state TEXT,
            gpu_queue_submitted_at INTEGER,
            gpu_admitted_at INTEGER,
            gpu_queue_wait_seconds INTEGER,
            gpu_queue_position INTEGER,
            gpu_queue_jobs_ahead INTEGER,
            gpu_estimated_admission_low_at INTEGER,
            gpu_estimated_admission_high_at INTEGER,
            gpu_queue_block_reason TEXT,
            gpu_queue_block_detail TEXT,
            result_path TEXT,
            result_sha256 TEXT,
            result_bytes INTEGER,
            error TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            started_at INTEGER,
            completed_at INTEGER,
            runtime_seconds REAL,
            render_seconds REAL,
            delivered_at INTEGER,
            notified_at INTEGER,
            planner_json TEXT,
            planner_model TEXT,
            source_image_path TEXT,
            source_video_path TEXT,
            source_video_seconds REAL,
            video_edit_target TEXT,
            video_edit_effects TEXT,
            video_edit_subjects TEXT,
            video_edit_target_boxes TEXT,
            video_edit_mode TEXT,
            video_replacement_prompt TEXT,
            source_image_mime TEXT,
            source_image_bytes INTEGER,
            source_image_composite_path TEXT,
            source_image_composite_mime TEXT,
            source_image_composite_bytes INTEGER,
            source_image_composition TEXT,
            source_references_json TEXT,
            keyframe_path TEXT,
            keyframe_mime TEXT,
            keyframe_provider TEXT,
            keyframe_model TEXT,
            affinity_bypasses INTEGER NOT NULL DEFAULT 0
        )`);
        const jobColumns = await this.all<{ name: string }>('PRAGMA table_info(video_jobs)');
        const columnNames = new Set(jobColumns.map(column => column.name));
        if (!columnNames.has('planner_json')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN planner_json TEXT');
        }
        if (!columnNames.has('planner_model')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN planner_model TEXT');
        }
        if (!columnNames.has('planner_guidance')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN planner_guidance TEXT');
        }
        if (!columnNames.has('affinity_bypasses')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN affinity_bypasses INTEGER NOT NULL DEFAULT 0');
        }
        if (!columnNames.has('readiness_retries')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN readiness_retries INTEGER NOT NULL DEFAULT 0');
        }
        if (!columnNames.has('prompt_tease')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN prompt_tease TEXT');
        }
        if (!columnNames.has('requested_duration_seconds')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN requested_duration_seconds REAL');
        }
        if (!columnNames.has('delivery_limit_bytes')) {
            await this.run(`ALTER TABLE video_jobs ADD COLUMN delivery_limit_bytes INTEGER NOT NULL DEFAULT ${VIDEO_DISCORD_BASELINE_UPLOAD_BYTES}`);
        }
        for (const [name, definition] of [
            ['output_format', "TEXT NOT NULL DEFAULT 'mp4'"],
            ['experiment_id', 'TEXT'],
            ['variant_id', "TEXT NOT NULL DEFAULT 'production-v1'"],
            ['planner_fingerprint', 'TEXT'],
            ['keyframe_strategy', 'TEXT'],
            ['command_variant', 'TEXT'], ['source_mode', 'TEXT'], ['requested_at', 'REAL'],
            ['optimization_json', 'TEXT'],
            ['frontier_analysis_json', 'TEXT'],
        ] as const) {
            if (!columnNames.has(name)) {
                await this.run(`ALTER TABLE video_jobs ADD COLUMN ${name} ${definition}`);
            }
        }
        if (!columnNames.has('runtime_seconds')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN runtime_seconds REAL');
            await this.run(`UPDATE video_jobs SET runtime_seconds = completed_at - started_at
                WHERE completed_at IS NOT NULL AND started_at IS NOT NULL AND completed_at > started_at`);
        }
        if (!columnNames.has('estimate_ready')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN estimate_ready INTEGER NOT NULL DEFAULT 0');
        }
        if (!columnNames.has('lease_token')) {
            await this.run('ALTER TABLE video_jobs ADD COLUMN lease_token TEXT');
        }
        for (const [name, definition] of [
            ['progress_scope', 'TEXT'],
            ['segment_index', 'INTEGER'],
            ['segment_count', 'INTEGER'],
            ['segment_progress', 'REAL'],
        ] as const) {
            if (!columnNames.has(name)) {
                await this.run(`ALTER TABLE video_jobs ADD COLUMN ${name} ${definition}`);
            }
        }
        for (const [name, definition] of [
            ['gpu_queue_state', 'TEXT'],
            ['gpu_queue_submitted_at', 'INTEGER'],
            ['gpu_admitted_at', 'INTEGER'],
            ['gpu_queue_wait_seconds', 'INTEGER'],
            ['gpu_queue_position', 'INTEGER'],
            ['gpu_queue_jobs_ahead', 'INTEGER'],
            ['gpu_estimated_admission_low_at', 'INTEGER'],
            ['gpu_estimated_admission_high_at', 'INTEGER'],
            ['gpu_queue_block_reason', 'TEXT'],
            ['gpu_queue_block_detail', 'TEXT'],
        ] as const) {
            if (!columnNames.has(name)) {
                await this.run(`ALTER TABLE video_jobs ADD COLUMN ${name} ${definition}`);
            }
        }
        for (const name of [
            'initial_estimate_low_seconds',
            'initial_estimate_high_seconds',
            'initial_estimate_recorded_at',
        ]) {
            if (!columnNames.has(name)) {
                await this.run(`ALTER TABLE video_jobs ADD COLUMN ${name} INTEGER`);
            }
        }
        for (const [name, definition] of [
            ['recovery_json', 'TEXT'], ['recovery_version', 'INTEGER NOT NULL DEFAULT 0'],
            ['recovery_next_at', 'INTEGER'], ['delivery_message_id', 'TEXT'],
            ['delivery_revision', 'INTEGER NOT NULL DEFAULT 0'], ['delivered_revision', 'INTEGER NOT NULL DEFAULT 0'],
            ['quiet_regenerate', 'INTEGER NOT NULL DEFAULT 0'],
            ['source_audio_path', 'TEXT'], ['source_audio_seconds', 'REAL'], ['source_audio_lyrics_json', 'TEXT'], ['source_audio_origin', 'TEXT'], ['source_excerpt_json', 'TEXT'],
            ['source_video_path', 'TEXT'], ['source_video_seconds', 'REAL'],
            ['video_edit_target', 'TEXT'], ['video_edit_effects', 'TEXT'], ['video_edit_subjects', 'TEXT'], ['video_edit_target_boxes', 'TEXT'], ['video_edit_mode', 'TEXT'], ['video_replacement_prompt', 'TEXT'], ['source_kind', 'TEXT'],
            ['source_image_path', 'TEXT'], ['render_seconds', 'REAL'],
            ['source_image_mime', 'TEXT'],
            ['source_image_bytes', 'INTEGER'],
            ['source_image_composite_path', 'TEXT'],
            ['source_image_composite_mime', 'TEXT'],
            ['source_image_composite_bytes', 'INTEGER'],
            ['source_image_composition', 'TEXT'],
            ['source_references_json', 'TEXT'],
            ['keyframe_path', 'TEXT'],
            ['keyframe_mime', 'TEXT'],
            ['keyframe_provider', 'TEXT'],
            ['keyframe_model', 'TEXT'],
        ] as const) {
            if (!columnNames.has(name)) {
                await this.run(`ALTER TABLE video_jobs ADD COLUMN ${name} ${definition}`);
            }
        }
        await this.run(`CREATE INDEX IF NOT EXISTS video_jobs_queue_idx
            ON video_jobs(status, id)`);
        await this.run(`CREATE INDEX IF NOT EXISTS video_jobs_origin_idx
            ON video_jobs(origin_bot_id, status, updated_at)`);
        await this.run(`CREATE TABLE IF NOT EXISTS video_segment_keyframes (
            job_public_id TEXT NOT NULL,
            segment_index INTEGER NOT NULL CHECK (segment_index >= 2),
            path TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            provider TEXT NOT NULL,
            model TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY(job_public_id, segment_index)
        )`);
        await this.run(`CREATE INDEX IF NOT EXISTS video_segment_keyframes_job_idx
            ON video_segment_keyframes(job_public_id)`);
        await this.run(`CREATE TABLE IF NOT EXISTS video_control (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            paused_until INTEGER,
            dispatch_paused INTEGER NOT NULL DEFAULT 0,
            gpuq_gaming_requested INTEGER,
            gpuq_request_id INTEGER NOT NULL DEFAULT 0,
            updated_by TEXT,
            updated_at INTEGER NOT NULL
        )`);
        const controlColumns = new Set(
            (await this.all<{ name: string }>('PRAGMA table_info(video_control)'))
                .map(column => column.name),
        );
        if (!controlColumns.has('dispatch_paused')) {
            await this.run('ALTER TABLE video_control ADD COLUMN dispatch_paused INTEGER NOT NULL DEFAULT 0');
        }
        if (!controlColumns.has('gpuq_gaming_requested')) {
            await this.run('ALTER TABLE video_control ADD COLUMN gpuq_gaming_requested INTEGER');
        }
        if (!controlColumns.has('gpuq_request_id')) {
            await this.run('ALTER TABLE video_control ADD COLUMN gpuq_request_id INTEGER NOT NULL DEFAULT 0');
        }
        await this.run(
            `INSERT OR IGNORE INTO video_control(id, paused_until, dispatch_paused, updated_by, updated_at)
             VALUES(1, NULL, 0, NULL, ?)`,
            [nowSeconds()],
        );
        await this.run(`CREATE TABLE IF NOT EXISTS video_runtime_samples (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            model TEXT NOT NULL,
            runtime_seconds REAL NOT NULL,
            recorded_at INTEGER NOT NULL,
            kind TEXT
        )`);
        const runtimeSampleColumns = new Set(
            (await this.all<{ name: string }>('PRAGMA table_info(video_runtime_samples)'))
                .map(column => column.name),
        );
        if (!runtimeSampleColumns.has('kind')) {
            await this.run('ALTER TABLE video_runtime_samples ADD COLUMN kind TEXT');
        }
        // Samples recorded before the kind column mixed edits into the model
        // history. A sample is written in the same moment its job completes,
        // so the completion time identifies which samples were edits.
        await this.run(`UPDATE video_runtime_samples SET kind = CASE WHEN EXISTS (
                SELECT 1 FROM video_jobs j WHERE j.model = video_runtime_samples.model
                AND j.source_video_seconds IS NOT NULL
                AND j.completed_at BETWEEN video_runtime_samples.recorded_at - 5 AND video_runtime_samples.recorded_at + 5
            ) THEN 'edit' ELSE 'generate' END
            WHERE kind IS NULL`);
        await this.run(`CREATE TABLE IF NOT EXISTS video_job_metrics (
            job_public_id TEXT PRIMARY KEY,
            model TEXT NOT NULL,
            generator_model TEXT NOT NULL,
            total_seconds REAL NOT NULL,
            output_duration_seconds REAL,
            generated_duration_seconds REAL,
            width INTEGER,
            height INTEGER,
            fps REAL,
            segment_count INTEGER,
            output_bytes INTEGER,
            source_image INTEGER NOT NULL DEFAULT 0,
            gpu_name TEXT,
            driver_version TEXT,
            vram_total_mb REAL,
            vram_peak_mb REAL,
            vram_average_mb REAL,
            vram_free_min_mb REAL,
            gpu_utilization_average REAL,
            gpu_utilization_peak REAL,
            power_average_watts REAL,
            temperature_peak_c REAL,
            pcie_link_width_min REAL,
            pcie_link_width_max REAL,
            hardware_slowdown_samples INTEGER,
            thermal_slowdown_samples INTEGER,
            power_brake_slowdown_samples INTEGER,
            gpu_samples INTEGER,
            worker_sha256 TEXT,
            generator_sha256 TEXT,
            python_version TEXT,
            comfy_aimdo_version TEXT,
            warm_model_before TEXT,
            warm_model_after TEXT,
            quality TEXT,
            fast INTEGER NOT NULL DEFAULT 0,
            turbo4 INTEGER NOT NULL DEFAULT 0,
            ltx_one_stage INTEGER NOT NULL DEFAULT 0,
            experiment_id TEXT,
            variant_id TEXT NOT NULL DEFAULT 'production-v1',
            planner_fingerprint TEXT,
            keyframe_strategy TEXT,
            recorded_at INTEGER NOT NULL
        )`);
        const metricColumns = new Set(
            (await this.all<{ name: string }>('PRAGMA table_info(video_job_metrics)'))
                .map(column => column.name),
        );
        for (const [name, definition] of [
            ['generated_duration_seconds', 'REAL'],
            ['vram_free_min_mb', 'REAL'],
            ['temperature_peak_c', 'REAL'],
            ['pcie_link_width_min', 'REAL'],
            ['pcie_link_width_max', 'REAL'],
            ['hardware_slowdown_samples', 'INTEGER'],
            ['thermal_slowdown_samples', 'INTEGER'],
            ['power_brake_slowdown_samples', 'INTEGER'],
            ['comfy_aimdo_version', 'TEXT'],
            ['experiment_id', 'TEXT'],
            ['variant_id', "TEXT NOT NULL DEFAULT 'production-v1'"],
            ['planner_fingerprint', 'TEXT'],
            ['keyframe_strategy', 'TEXT'],
        ] as const) {
            if (!metricColumns.has(name)) {
                await this.run(`ALTER TABLE video_job_metrics ADD COLUMN ${name} ${definition}`);
            }
        }
        await this.run(`CREATE INDEX IF NOT EXISTS video_job_metrics_model_idx
            ON video_job_metrics(model, recorded_at DESC)`);
        await this.run(`CREATE TABLE IF NOT EXISTS video_job_attempt_metrics (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            job_public_id TEXT NOT NULL,
            attempt INTEGER NOT NULL,
            status TEXT NOT NULL,
            total_seconds REAL NOT NULL,
            error TEXT,
            metrics_json TEXT NOT NULL,
            recorded_at INTEGER NOT NULL,
            UNIQUE(job_public_id, attempt)
        )`);
        await this.run(`CREATE INDEX IF NOT EXISTS video_job_attempt_metrics_job_idx
            ON video_job_attempt_metrics(job_public_id, attempt)`);
        await this.run(`CREATE TABLE IF NOT EXISTS video_job_spans (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            job_public_id TEXT NOT NULL,
            source TEXT NOT NULL,
            name TEXT NOT NULL,
            segment_index INTEGER NOT NULL DEFAULT -1,
            duration_seconds REAL NOT NULL,
            metadata_json TEXT,
            recorded_at INTEGER NOT NULL,
            UNIQUE(job_public_id, source, name, segment_index)
        )`);
        await this.run(`CREATE INDEX IF NOT EXISTS video_job_spans_job_idx
            ON video_job_spans(job_public_id)`);
        // Older workers counted raw and delivery manifests separately. The
        // distinct completed segment spans are authoritative and let startup
        // repair any poisoned history, including a job that finished while a
        // worker update was waiting for a safe restart.
        await this.run(`UPDATE video_job_metrics
            SET segment_count = (
                SELECT COUNT(DISTINCT segment_index) FROM video_job_spans
                WHERE video_job_spans.job_public_id = video_job_metrics.job_public_id
                AND source = 'comfy' AND name = 'segment_total' AND segment_index > 0
            )
            WHERE EXISTS (
                SELECT 1 FROM video_job_spans
                WHERE video_job_spans.job_public_id = video_job_metrics.job_public_id
                AND source = 'comfy' AND name = 'segment_total' AND segment_index > 0
            )`);
        await this.run(`UPDATE video_job_metrics
            SET generated_duration_seconds = (
                SELECT SUM(CAST(json_extract(metadata_json, '$.segment_duration_seconds') AS REAL))
                FROM video_job_spans
                WHERE video_job_spans.job_public_id = video_job_metrics.job_public_id
                AND source = 'comfy' AND name = 'segment_total' AND segment_index > 0
                AND json_extract(metadata_json, '$.segment_duration_seconds') > 0
            )
            WHERE EXISTS (
                SELECT 1 FROM video_job_spans
                WHERE video_job_spans.job_public_id = video_job_metrics.job_public_id
                AND source = 'comfy' AND name = 'segment_total' AND segment_index > 0
                AND json_extract(metadata_json, '$.segment_duration_seconds') > 0
            )`);
        await this.run(`CREATE TABLE IF NOT EXISTS video_provider_attempt_metrics (
            job_public_id TEXT NOT NULL,
            stage TEXT NOT NULL,
            provider TEXT NOT NULL,
            model TEXT NOT NULL,
            attempt INTEGER NOT NULL,
            outcome TEXT NOT NULL,
            service_tier TEXT,
            duration_seconds REAL NOT NULL,
            detail TEXT,
            recorded_at INTEGER NOT NULL,
            PRIMARY KEY(job_public_id, stage, provider, model, attempt)
        )`);
        const attemptColumns = await this.all<{ name: string }>('PRAGMA table_info(video_provider_attempt_metrics)');
        if (!attemptColumns.some(column => column.name === 'invocation_id')) {
            await this.run('BEGIN IMMEDIATE');
            try {
                await this.run('ALTER TABLE video_provider_attempt_metrics RENAME TO video_provider_attempt_metrics_old');
                await this.run(`CREATE TABLE video_provider_attempt_metrics (
                    job_public_id TEXT NOT NULL, stage TEXT NOT NULL, provider TEXT NOT NULL,
                    model TEXT NOT NULL, attempt INTEGER NOT NULL, outcome TEXT NOT NULL,
                    service_tier TEXT, duration_seconds REAL NOT NULL, detail TEXT, recorded_at INTEGER NOT NULL,
                    invocation_id TEXT NOT NULL DEFAULT 'legacy',
                    PRIMARY KEY(job_public_id, stage, provider, model, attempt, invocation_id)
                )`);
                await this.run(`INSERT INTO video_provider_attempt_metrics
                    SELECT *, 'legacy' FROM video_provider_attempt_metrics_old`);
                await this.run('DROP TABLE video_provider_attempt_metrics_old');
                await this.run('COMMIT');
            } catch (error) {
                await this.run('ROLLBACK');
                throw error;
            }
        }
        await this.run(`CREATE INDEX IF NOT EXISTS video_provider_attempt_metrics_job_idx
            ON video_provider_attempt_metrics(job_public_id, recorded_at)`);
        await this.run(`CREATE TABLE IF NOT EXISTS video_usage_events (
            sequence INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT NOT NULL UNIQUE,
            job_public_id TEXT NOT NULL,
            origin_bot_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            channel_id TEXT NOT NULL,
            guild_id TEXT,
            command TEXT NOT NULL,
            stage TEXT NOT NULL,
            attempt INTEGER NOT NULL,
            outcome TEXT NOT NULL,
            provider TEXT NOT NULL,
            model TEXT NOT NULL,
            service_tier TEXT,
            input_tokens INTEGER NOT NULL DEFAULT 0,
            output_tokens INTEGER NOT NULL DEFAULT 0,
            cache_read_tokens INTEGER NOT NULL DEFAULT 0,
            cache_write_tokens INTEGER NOT NULL DEFAULT 0,
            images INTEGER NOT NULL DEFAULT 0,
            web_searches INTEGER NOT NULL DEFAULT 0,
            cost REAL NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            acked_at INTEGER
        )`);
        const usageColumns = new Set((await this.all<{ name: string }>('PRAGMA table_info(video_usage_events)')).map(row => row.name));
        for (const [name, definition] of [
            ['pricing_status', "TEXT NOT NULL DEFAULT 'historical_estimate'"],
            ['pricing_date', 'TEXT'], ['raw_usage_json', 'TEXT'],
        ]) {
            if (!usageColumns.has(name)) await this.run(`ALTER TABLE video_usage_events ADD COLUMN ${name} ${definition}`);
        }
        await this.run(`CREATE TABLE IF NOT EXISTS video_submission_metrics (
            public_id TEXT PRIMARY KEY, command_variant TEXT NOT NULL, source_mode TEXT NOT NULL,
            requested_at REAL NOT NULL, received_at REAL NOT NULL, completed_at REAL,
            outcome TEXT NOT NULL DEFAULT 'preparing', job_public_id TEXT
        )`);
        const submissionColumns = new Set((await this.all<{ name: string }>('PRAGMA table_info(video_submission_metrics)')).map(row => row.name));
        for (const column of ['source_download_seconds', 'source_composition_seconds']) {
            if (!submissionColumns.has(column)) await this.run(`ALTER TABLE video_submission_metrics ADD COLUMN ${column} REAL`);
        }
        await this.run(`CREATE INDEX IF NOT EXISTS video_usage_events_delivery_idx
            ON video_usage_events(origin_bot_id, acked_at, sequence)`);
        await this.run(`CREATE TABLE IF NOT EXISTS image_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            public_id TEXT NOT NULL UNIQUE,
            idempotency_key TEXT NOT NULL UNIQUE,
            model TEXT NOT NULL,
            prompt TEXT NOT NULL,
            aspect TEXT,
            prompt_tease TEXT,
            requester_id TEXT NOT NULL,
            origin_bot_id TEXT NOT NULL,
            channel_id TEXT NOT NULL,
            guild_id TEXT,
            command_message_id TEXT NOT NULL,
            status_message_id TEXT NOT NULL,
            status TEXT NOT NULL,
            stage TEXT,
            error TEXT,
            attempt INTEGER NOT NULL DEFAULT 0,
            reference_json TEXT NOT NULL DEFAULT '[]',
            worker_id TEXT,
            lease_token TEXT,
            result_path TEXT,
            result_bytes INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            started_at INTEGER,
            completed_at INTEGER,
            runtime_seconds REAL,
            notified_at INTEGER
        )`);
        const imageColumns = new Set((await this.all<{ name: string }>('PRAGMA table_info(image_jobs)')).map(row => row.name));
        if (!imageColumns.has('fast')) await this.run('ALTER TABLE image_jobs ADD COLUMN fast INTEGER NOT NULL DEFAULT 0');
        await this.run(`CREATE INDEX IF NOT EXISTS image_jobs_status_idx ON image_jobs(status, id)`);
        await this.run(`CREATE INDEX IF NOT EXISTS image_jobs_origin_idx ON image_jobs(origin_bot_id, status)`);
    }

    async start(): Promise<void> {
        await this.initialize();
        await new Promise<void>((resolvePromise, reject) => {
            this.server.once('error', reject);
            this.server.listen(this.options.port, this.options.host, () => resolvePromise());
        });
        this.heartbeatTimer = setInterval(() => void this.checkHeartbeat(), 5000);
        this.cleanupTimer = setInterval(() => void this.cleanupFiles(), 60 * 60 * 1000);
        console.log(`Video broker listening on ${this.options.host}:${this.options.port}`);
    }

    listeningPort(): number {
        const address = this.server.address();
        if (!address || typeof address === 'string') throw new Error('Video broker is not listening.');
        return address.port;
    }

    async stop(): Promise<void> {
        this.stopping = true;
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
        if (this.cleanupTimer) clearInterval(this.cleanupTimer);
        for (const publicId of [...this.provisionalKeyframePrefetch.keys()]) {
            this.discardProvisionalKeyframe(publicId);
        }
        if (this.worker) this.worker.socket.close(1001, 'broker shutdown');
        await new Promise<void>(resolvePromise => this.server.close(() => resolvePromise()));
        await Promise.allSettled([...this.backgroundTasks]);
        await new Promise<void>((resolvePromise, reject) => this.db.close(err => err ? reject(err) : resolvePromise()));
    }

    private async control(): Promise<VideoControlState> {
        const row = await this.get<{
            paused_until: number | null;
            dispatch_paused: number;
            gpuq_gaming_requested: number | null;
            gpuq_request_id: number;
        }>(
            `SELECT paused_until, dispatch_paused, gpuq_gaming_requested, gpuq_request_id
             FROM video_control WHERE id = 1`,
        );
        const paused = row?.paused_until && row.paused_until > nowSeconds() ? row.paused_until : null;
        if (!paused && row?.paused_until) {
            await this.run(
                'UPDATE video_control SET paused_until = NULL, updated_at = ? WHERE id = 1',
                [nowSeconds()],
            );
        }
        return {
            paused_until: paused,
            dispatch_paused: Boolean(row?.dispatch_paused),
            gpuq_gaming_requested: row?.gpuq_gaming_requested === null
                || row?.gpuq_gaming_requested === undefined
                ? null
                : Boolean(row.gpuq_gaming_requested),
            gpuq_request_id: Number(row?.gpuq_request_id) || 0,
        };
    }

    private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
        try {
            const url = new URL(req.url || '/', 'http://localhost');
            if (url.pathname === '/health' && req.method === 'GET') {
                writeJson(res, 200, { ok: true, protocol: VIDEO_PROTOCOL_VERSION });
                return;
            }
            if (url.pathname.startsWith('/v1/worker/')) {
                if (!safeToken(bearer(req), this.options.workerToken)) {
                    writeJson(res, 401, { error: 'Unauthorized.' });
                    return;
                }
                await this.handleWorkerHttp(req, res, url);
                return;
            }
            if (!safeToken(bearer(req), this.options.botToken)) {
                writeJson(res, 401, { error: 'Unauthorized.' });
                return;
            }
            await this.handleBotHttp(req, res, url);
        } catch (error) {
            console.error('Video broker HTTP error', error);
            writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
        }
    }

    private async handleBotHttp(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
        if (url.pathname === '/v1/stats' && req.method === 'GET') {
            const requestedModel = url.searchParams.get('model');
            const model = requestedModel && requestedModel !== 'all'
                ? requestedModel
                : null;
            if (model !== null && !isVideoModel(model)) {
                writeJson(res, 400, { error: 'Unknown video model.' });
                return;
            }
            const limit = Math.max(1, Math.min(500, Math.round(Number(url.searchParams.get('limit')) || 100)));
            writeJson(res, 200, await this.videoStats(model, limit));
            return;
        }
        if (await this.handleImageBotHttp(req, res, url)) return;
        if (url.pathname === '/v1/jobs' && req.method === 'POST') {
            const body = await readJson(req);
            const result = await this.enqueue(body);
            writeJson(res, result.status, result.body);
            return;
        }
        const usageEvents = /^\/v1\/bots\/([^/]+)\/usage-events$/.exec(url.pathname);
        if (usageEvents && req.method === 'GET') {
            const originBotId = decodeURIComponent(usageEvents[1]);
            const limit = Math.max(1, Math.min(200, Math.round(Number(url.searchParams.get('limit')) || 100)));
            const events = await this.all<any>(
                `SELECT event_id, job_public_id AS job_id, user_id, channel_id, guild_id,
                        command, stage, attempt, outcome, provider, model, service_tier,
                        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                        images, web_searches, cost, created_at
                 FROM video_usage_events
                 WHERE origin_bot_id = ? AND acked_at IS NULL
                 ORDER BY sequence ASC LIMIT ?`,
                [originBotId, limit],
            );
            writeJson(res, 200, { events });
            return;
        }
        const usageAck = /^\/v1\/bots\/([^/]+)\/usage-events\/ack$/.exec(url.pathname);
        if (usageAck && req.method === 'POST') {
            const originBotId = decodeURIComponent(usageAck[1]);
            const body = await readJson(req);
            const eventIds = Array.isArray(body.event_ids)
                ? [...new Set(body.event_ids.map((value: unknown) => String(value)).filter(Boolean))].slice(0, 200)
                : [];
            if (eventIds.length) {
                await this.run(
                    `UPDATE video_usage_events SET acked_at = ?
                     WHERE origin_bot_id = ? AND acked_at IS NULL
                     AND event_id IN (${eventIds.map(() => '?').join(',')})`,
                    [nowSeconds(), originBotId, ...eventIds],
                );
            }
            writeJson(res, 200, { ok: true, acknowledged: eventIds.length });
            return;
        }
        const botJobs = /^\/v1\/bots\/([^/]+)\/jobs$/.exec(url.pathname);
        if (botJobs && req.method === 'GET') {
            const rows = await this.all<JobRow>(
                `SELECT * FROM video_jobs WHERE origin_bot_id = ?
                 AND (status IN (${ACTIVE_SQL}) OR (status IN ('ready','failed','cancelled') AND notified_at IS NULL))
                 AND (COALESCE(quiet_regenerate, 0) = 0 OR status = 'ready')
                 ORDER BY id ASC`,
                [decodeURIComponent(botJobs[1])],
            );
            writeJson(res, 200, { jobs: await this.views(rows), state: await this.brokerState() });
            return;
        }
        const userJobs = /^\/v1\/users\/([^/]+)\/jobs$/.exec(url.pathname);
        if (userJobs && req.method === 'GET') {
            const rows = await this.all<JobRow>(
                'SELECT * FROM video_jobs WHERE requester_id = ? ORDER BY id DESC LIMIT 10',
                [decodeURIComponent(userJobs[1])],
            );
            writeJson(res, 200, { jobs: await this.views(rows), state: await this.brokerState() });
            return;
        }
        if (url.pathname === '/v1/gallery' && req.method === 'GET') {
            writeJson(res, 200, await this.gallery(url.searchParams));
            return;
        }
        if (url.pathname === '/v1/queue' && req.method === 'GET') {
            const guildId = url.searchParams.get('guild_id');
            const rows = guildId === null
                ? await this.all<JobRow>(
                    `SELECT * FROM video_jobs
                     WHERE status IN (${ACTIVE_SQL}) OR status = 'ready'
                     ORDER BY CASE WHEN status = 'queued' THEN 1 ELSE 0 END, id ASC`,
                )
                : await this.all<JobRow>(
                    `SELECT * FROM video_jobs
                     WHERE guild_id = ? AND (status IN (${ACTIVE_SQL}) OR status = 'ready')
                     ORDER BY CASE WHEN status = 'queued' THEN 1 ELSE 0 END, id ASC`,
                    [guildId],
                );
            writeJson(res, 200, { jobs: await this.views(rows), state: await this.brokerState() });
            return;
        }
        const prepare = /^\/v1\/jobs\/([0-9a-f-]+)\/prepare$/.exec(url.pathname);
        if (prepare && req.method === 'POST') {
            const job = await this.prepareInitialEstimate(prepare[1]);
            if (!job) {
                writeJson(res, 404, { error: 'Unknown video job.' });
                return;
            }
            writeJson(res, 200, { job });
            return;
        }
        const promptTease = /^\/v1\/jobs\/([0-9a-f-]+)\/prompt-tease$/.exec(url.pathname);
        if (promptTease && req.method === 'POST') {
            const body = await readJson(req);
            const tease = sanitizeVideoWorkerText(body.prompt_tease, '', 120).trim() || null;
            await this.run(
                'UPDATE video_jobs SET prompt_tease = ?, updated_at = ? WHERE public_id = ?',
                [tease, nowSeconds(), promptTease[1]],
            );
            const row = await this.get<JobRow>(
                'SELECT * FROM video_jobs WHERE public_id = ?',
                [promptTease[1]],
            );
            if (!row) {
                writeJson(res, 404, { error: 'Unknown video job.' });
                return;
            }
            writeJson(res, 200, { job: (await this.views([row]))[0] });
            return;
        }
        const cancel = /^\/v1\/jobs\/([0-9a-f-]+)\/cancel$/.exec(url.pathname);
        if (cancel && req.method === 'POST') {
            const body = await readJson(req);
            writeJson(res, 200, await this.cancelJob(cancel[1], String(body.requester_id || ''), Boolean(body.is_admin)));
            return;
        }
        const regenerate = /^\/v1\/jobs\/([0-9a-f-]+)\/regenerate$/.exec(url.pathname);
        if (regenerate && req.method === 'POST') {
            const body = await readJson(req);
            const row = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id=?', [regenerate[1]]);
            const exhaustedQueue = row?.status === 'queued' && row.recovery_version
                && recoveryLimitReached(JSON.parse(row.recovery_json || '{}'));
            if (!row || (!['ready', 'delivered', 'failed'].includes(row.status) && !exhaustedQueue)) {
                writeJson(res, 409, { error: 'Only a finished job or an exhausted recovery can be regenerated.' });
                return;
            }
            if (row.source_image_bytes && !row.source_image_path) {
                writeJson(res, 409, { error: 'The original images expired. Please send the request again with the images attached.' });
                return;
            }
            const guidance = typeof body.planner_guidance === 'string' ? body.planner_guidance.slice(0, VIDEO_PLANNER_GUIDANCE_MAX_CHARS) : row.planner_guidance;
            // A quiet regenerate (an operator retrying a fix) shows the bots nothing until it is ready:
            // no progress edits and no failure post, while a success is delivered as usual.
            const quiet = body.quiet === true ? 1 : 0;
            await this.run(`UPDATE video_jobs SET status='queued', recovery_json=NULL, recovery_next_at=NULL, quiet_regenerate=${quiet},
                planner_json=NULL, frontier_analysis_json=NULL, planner_guidance=?, error=NULL,
                source_audio_path=CASE WHEN source_audio_origin='composed' THEN NULL ELSE source_audio_path END,
                source_audio_seconds=CASE WHEN source_audio_origin='composed' THEN NULL ELSE source_audio_seconds END,
                source_audio_lyrics_json=CASE WHEN source_audio_origin='composed' THEN NULL ELSE source_audio_lyrics_json END,
                source_audio_origin=CASE WHEN source_audio_origin='composed' THEN NULL ELSE source_audio_origin END,
                result_path=NULL, result_sha256=NULL, result_bytes=NULL, notified_at=NULL, delivered_at=NULL,
                completed_at=NULL, started_at=NULL, worker_id=NULL, lease_token=NULL, lease_expires_at=NULL,
                progress=NULL, progress_scope=NULL, segment_index=NULL, runtime_seconds=NULL, render_seconds=NULL,
                delivery_revision=delivery_revision+1, stage='Regenerating the actual video', updated_at=? WHERE public_id=?`,
                [guidance, nowSeconds(), row.public_id]);
            await this.dispatchNext();
            writeJson(res, 200, { ok: true, id: row.public_id });
            return;
        }
        const delivered = /^\/v1\/jobs\/([0-9a-f-]+)\/delivered$/.exec(url.pathname);
        if (delivered && req.method === 'POST') {
            const body = await readJson(req);
            await this.run(
                `UPDATE video_jobs SET status = 'delivered', delivery_message_id=COALESCE(?, delivery_message_id),
                 delivered_revision=delivery_revision, delivered_at = ?, notified_at = ?, updated_at = ?
                 WHERE public_id = ? AND status = 'ready' AND delivery_revision=?`,
                [/^\d+$/.test(String(body.message_id || '')) ? String(body.message_id) : null, nowSeconds(), nowSeconds(), nowSeconds(), delivered[1], Number(body.revision) || 0],
            );
            if (body.duration_seconds !== null && body.duration_seconds !== undefined) {
                await this.recordMetricSpan(delivered[1], {
                    source: 'broker',
                    name: 'discord_delivery',
                    duration_seconds: boundedNumber(body.duration_seconds, 0, 10 * 60, false)!,
                    metadata: { status: 'ok' },
                });
            }
            writeJson(res, 200, { ok: true });
            return;
        }
        const notified = /^\/v1\/jobs\/([0-9a-f-]+)\/notified$/.exec(url.pathname);
        if (notified && req.method === 'POST') {
            await this.run(
                'UPDATE video_jobs SET notified_at = ?, updated_at = ? WHERE public_id = ?',
                [nowSeconds(), nowSeconds(), notified[1]],
            );
            writeJson(res, 200, { ok: true });
            return;
        }
        if (url.pathname === '/v1/control' && req.method === 'GET') {
            writeJson(res, 200, await this.brokerState());
            return;
        }
        if (url.pathname === '/v1/control/pause' && req.method === 'POST') {
            const body = await readJson(req);
            const until = nowSeconds() + Math.max(60, Math.min(7 * 86400, Number(body.seconds) || 21600));
            await this.run(
                `UPDATE video_control SET paused_until = ?, gpuq_gaming_requested = 1,
                 gpuq_request_id = gpuq_request_id + 1, updated_by = ?, updated_at = ? WHERE id = 1`,
                [until, String(body.actor_id || ''), nowSeconds()],
            );
            const control = await this.control();
            if (this.worker?.currentJob) {
                await this.run(
                    `UPDATE video_jobs SET status = 'pausing', updated_at = ? WHERE public_id = ?`,
                    [nowSeconds(), this.worker.currentJob],
                );
                this.sendWorker({ type: 'cancel', job_id: this.worker.currentJob, reason: 'pause' });
            } else if (this.worker) {
                this.sendWorker({ type: 'unload', reason: 'pause' });
                this.worker.warmModel = null;
            }
            this.sendPendingGpuqControl(control);
            writeJson(res, 200, { paused_until: until, state: await this.brokerState() });
            return;
        }
        if (url.pathname === '/v1/control/drain' && req.method === 'POST') {
            const body = await readJson(req);
            await this.run(
                'UPDATE video_control SET dispatch_paused = 1, updated_by = ?, updated_at = ? WHERE id = 1',
                [String(body.actor_id || ''), nowSeconds()],
            );
            writeJson(res, 200, { state: await this.brokerState() });
            return;
        }
        if (url.pathname === '/v1/control/resume-dispatch' && req.method === 'POST') {
            await this.run(
                'UPDATE video_control SET dispatch_paused = 0, updated_by = NULL, updated_at = ? WHERE id = 1',
                [nowSeconds()],
            );
            await this.dispatchNext();
            writeJson(res, 200, { state: await this.brokerState() });
            return;
        }
        if (url.pathname === '/v1/control/resume' && req.method === 'POST') {
            await this.run(
                `UPDATE video_control SET paused_until = NULL, dispatch_paused = 0,
                 gpuq_gaming_requested = 0, gpuq_request_id = gpuq_request_id + 1,
                 updated_by = NULL, updated_at = ? WHERE id = 1`,
                [nowSeconds()],
            );
            this.sendPendingGpuqControl(await this.control());
            writeJson(res, 200, { state: await this.brokerState() });
            return;
        }
        writeJson(res, 404, { error: 'Not found.' });
    }

    private async handleImageBotHttp(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
        if (url.pathname === '/v1/image-jobs' && req.method === 'POST') {
            const result = await this.enqueueImage(await readJson(req));
            writeJson(res, result.status, result.body);
            return true;
        }
        const botJobs = /^\/v1\/bots\/([^/]+)\/image-jobs$/.exec(url.pathname);
        if (botJobs && req.method === 'GET') {
            const rows = await this.all<ImageJobRow>(
                `SELECT * FROM image_jobs WHERE origin_bot_id = ?
                 AND (status IN ('queued','running') OR (status IN ('ready','failed') AND notified_at IS NULL))
                 ORDER BY id ASC`,
                [decodeURIComponent(botJobs[1])],
            );
            writeJson(res, 200, { jobs: await this.imageViews(rows) });
            return true;
        }
        const notified = /^\/v1\/image-jobs\/([0-9a-f-]+)\/notified$/.exec(url.pathname);
        if (notified && req.method === 'POST') {
            await this.run(
                `UPDATE image_jobs SET status = CASE WHEN status = 'ready' THEN 'delivered' ELSE status END,
                 notified_at = ?, updated_at = ? WHERE public_id = ? AND status IN ('ready','failed')`,
                [nowSeconds(), nowSeconds(), notified[1]],
            );
            writeJson(res, 200, { ok: true });
            return true;
        }
        return false;
    }

    private async enqueueImage(body: any): Promise<{ status: number; body: any }> {
        if (!isQwenImageModel(body.model)) return { status: 400, body: { error: 'Unknown image model.' } };
        const model = body.model as QwenImageModelId;
        const prompt = String(body.prompt || '').trim().slice(0, 4000);
        if (!prompt) return { status: 400, body: { error: 'Prompt must not be empty.' } };
        const aspect = body.aspect === undefined || body.aspect === null ? null : String(body.aspect);
        if (aspect !== null && !QWEN_IMAGE_ASPECTS.includes(aspect as any)) {
            return { status: 400, body: { error: `Aspect must be one of ${QWEN_IMAGE_ASPECTS.join(', ')}.` } };
        }
        for (const field of ['requester_id', 'origin_bot_id', 'channel_id', 'command_message_id', 'status_message_id']) {
            if (!String(body[field] || '').trim()) return { status: 400, body: { error: `Missing ${field}.` } };
        }
        const descriptors: VideoAttachmentSourceImageDescriptor[] = Array.isArray(body.references) ? body.references : [];
        if (descriptors.length > QWEN_IMAGE_MAX_REFERENCES) {
            return { status: 400, body: { error: `Attach at most ${QWEN_IMAGE_MAX_REFERENCES} images.` } };
        }
        const fast = body.fast === true;
        if (fast && model !== 'qwenedit') return { status: 400, body: { error: 'Only Qwen-Image-Edit has a fast mode.' } };
        if (QWEN_IMAGE_MODELS[model].requiresReference && !descriptors.length) {
            return { status: 400, body: { error: 'Attach or reply to an image to edit.' } };
        }
        for (const descriptor of descriptors) {
            if (!descriptor || typeof descriptor.url !== 'string'
                || !VIDEO_SOURCE_IMAGE_MIME_TYPES.includes(descriptor.mime_type)) {
                return { status: 400, body: { error: 'Reference images must be PNG, JPEG, or WebP attachments.' } };
            }
            if (!(Number(descriptor.bytes) > 0) || Number(descriptor.bytes) > VIDEO_SOURCE_IMAGE_MAX_BYTES) {
                return { status: 400, body: { error: `Reference images must be no larger than ${VIDEO_SOURCE_IMAGE_MAX_BYTES / 1024 / 1024} MiB.` } };
            }
        }
        const idempotencyKey = `${String(body.command_message_id)}:${model}`;
        const existing = await this.get<ImageJobRow>('SELECT * FROM image_jobs WHERE idempotency_key = ?', [idempotencyKey]);
        if (existing) return { status: 200, body: { job: (await this.imageViews([existing]))[0], duplicate: true } };
        const userLimitReached = async () => {
            if (body.is_admin === true) return false;
            const user = await this.get<{ count: number }>(
                `SELECT COUNT(*) AS count FROM image_jobs WHERE requester_id = ? AND status IN ('queued','running')`,
                [String(body.requester_id)],
            );
            return (user?.count || 0) >= QWEN_IMAGE_MAX_USER_JOBS;
        };
        const limitError = { status: 409, body: { error: `You already have ${QWEN_IMAGE_MAX_USER_JOBS} unfinished Qwen images.` } };
        if (await userLimitReached()) return limitError;

        const publicId = randomUUID();
        const directory = resolve(this.options.resultsDir, 'images', publicId);
        const references: Array<{ path: string; mime_type: string }> = [];
        try {
            const download = this.options.sourceImageDownloader || storeVideoSourceImage;
            for (const [index, descriptor] of descriptors.entries()) {
                const stored = await download(descriptor, join(directory, `reference-${index}`));
                references.push({ path: stored.path, mime_type: stored.mimeType });
            }
        } catch (error) {
            rmSync(directory, { recursive: true, force: true });
            return {
                status: 400,
                body: { error: `Could not use the reference image: ${error instanceof Error ? error.message : String(error)}` },
            };
        }
        const result = await this.withWriteLock(async () => {
            if (await userLimitReached()) {
                rmSync(directory, { recursive: true, force: true });
                return limitError;
            }
            const now = nowSeconds();
            await this.run(
                `INSERT INTO image_jobs(public_id, idempotency_key, model, prompt, aspect, fast, prompt_tease,
                    requester_id, origin_bot_id, channel_id, guild_id, command_message_id, status_message_id,
                    status, stage, reference_json, created_at, updated_at)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'queued','Queued',?,?,?)`,
                [
                    publicId, idempotencyKey, model, prompt, aspect, fast ? 1 : 0,
                    sanitizeVideoWorkerText(body.prompt_tease, '', 120).trim() || null,
                    String(body.requester_id), String(body.origin_bot_id), String(body.channel_id),
                    body.guild_id ? String(body.guild_id) : null,
                    String(body.command_message_id), String(body.status_message_id),
                    JSON.stringify(references), now, now,
                ],
            );
            const row = await this.get<ImageJobRow>('SELECT * FROM image_jobs WHERE public_id = ?', [publicId]);
            return { status: 201, body: { job: (await this.imageViews([row!]))[0], duplicate: false } };
        });
        if (result.status === 201) await this.dispatchNext();
        return result;
    }

    private async imageViews(rows: ImageJobRow[]): Promise<QwenImageJobView[]> {
        const queued = await this.all<{ public_id: string }>(
            `SELECT public_id FROM image_jobs WHERE status = 'queued' ORDER BY id ASC`,
        );
        const positions = new Map(queued.map((row, index) => [row.public_id, index + 1]));
        return rows.map(row => ({
            id: row.public_id,
            model: row.model,
            prompt: row.prompt,
            prompt_tease: row.prompt_tease,
            fast: Boolean(row.fast),
            requester_id: row.requester_id,
            channel_id: row.channel_id,
            command_message_id: row.command_message_id,
            status_message_id: row.status_message_id,
            status: row.status,
            stage: row.stage,
            error: row.error,
            result_path: row.result_path,
            queue_position: positions.get(row.public_id) ?? null,
            video_rendering: Boolean(this.worker?.currentJob),
            worker_online: Boolean(this.worker),
            runtime_seconds: row.runtime_seconds,
        }));
    }

    /** Image jobs are short, so they lease ahead of queued videos. */
    private async dispatchImageJob(): Promise<boolean> {
        const worker = this.worker;
        if (!worker?.imageModels?.length) return false;
        const row = await this.get<ImageJobRow>(
            `SELECT * FROM image_jobs WHERE status = 'queued'
             AND model IN (${worker.imageModels.map(() => '?').join(',')}) ORDER BY id ASC LIMIT 1`,
            worker.imageModels,
        );
        if (!row) return false;
        const leaseId = randomUUID();
        const result = await this.run(
            `UPDATE image_jobs SET status = 'running', worker_id = ?, lease_token = ?, attempt = attempt + 1,
             stage = 'Waiting for the GPU', started_at = COALESCE(started_at, ?), updated_at = ?
             WHERE public_id = ? AND status = 'queued'`,
            [worker.id, leaseId, nowSeconds(), nowSeconds(), row.public_id],
        );
        if (result.changes !== 1) return false;
        worker.ready = false;
        worker.currentImageJob = { id: row.public_id, leaseId };
        this.sendWorker({
            type: 'image_job',
            job: {
                id: row.public_id,
                model: row.model,
                prompt: row.prompt,
                aspect: row.aspect,
                fast: Boolean(row.fast),
                reference_count: JSON.parse(row.reference_json || '[]').length,
                lease_id: leaseId,
            },
        });
        return true;
    }

    /** Return an interrupted image job to the queue, or fail it once its attempts are spent. */
    private async releaseImageJob(publicId: string, leaseId: string | null, error: string, retryable: boolean): Promise<void> {
        const row = await this.get<ImageJobRow>('SELECT * FROM image_jobs WHERE public_id = ?', [publicId]);
        if (!row || row.status !== 'running' || (leaseId && row.lease_token !== leaseId)) return;
        const retry = retryable && row.attempt < QWEN_IMAGE_MAX_ATTEMPTS;
        await this.run(
            retry
                ? `UPDATE image_jobs SET status = 'queued', stage = 'Retrying', error = ?, worker_id = NULL,
                   lease_token = NULL, updated_at = ? WHERE public_id = ?`
                : `UPDATE image_jobs SET status = 'failed', stage = NULL, error = ?, worker_id = NULL,
                   lease_token = NULL, completed_at = ?, updated_at = ? WHERE public_id = ?`,
            retry ? [error, nowSeconds(), publicId] : [error, nowSeconds(), nowSeconds(), publicId],
        );
    }

    private async handleImageWorkerMessage(message: any): Promise<void> {
        const worker = this.worker;
        const current = worker?.currentImageJob;
        if (!worker || !current || message.job_id !== current.id || message.lease_id !== current.leaseId) return;
        const event = String(message.event || '');
        if (event === 'progress') {
            await this.run(
                `UPDATE image_jobs SET stage = ?, updated_at = ? WHERE public_id = ? AND status = 'running'`,
                [sanitizeVideoWorkerText(message.stage, 'Generating'), nowSeconds(), current.id],
            );
            return;
        }
        if (event !== 'complete' && event !== 'failed') return;
        if (event === 'complete') {
            const row = await this.get<ImageJobRow>('SELECT * FROM image_jobs WHERE public_id = ?', [current.id]);
            if (!row?.result_path || !existsSync(row.result_path)) {
                await this.releaseImageJob(current.id, current.leaseId, 'The worker finished without uploading an image.', true);
            } else {
                const runtime = Number(message.runtime_seconds) > 0 ? Number(message.runtime_seconds) : null;
                await this.run(
                    `UPDATE image_jobs SET status = 'ready', stage = NULL, error = NULL, runtime_seconds = ?,
                     completed_at = ?, updated_at = ? WHERE public_id = ? AND status = 'running'`,
                    [runtime, nowSeconds(), nowSeconds(), current.id],
                );
            }
        } else {
            await this.releaseImageJob(
                current.id,
                current.leaseId,
                sanitizeVideoWorkerText(message.error, 'Image generation failed.', 1000),
                message.retryable !== false,
            );
        }
        worker.currentImageJob = null;
    }

    private async handleImageWorkerHttp(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
        const match = /^\/v1\/worker\/image-jobs\/([0-9a-f-]+)\/(reference|result)$/.exec(url.pathname);
        if (!match) return false;
        const current = this.worker?.currentImageJob;
        const row = await this.get<ImageJobRow>('SELECT * FROM image_jobs WHERE public_id = ?', [match[1]]);
        if (!row || row.status !== 'running' || current?.id !== row.public_id
            || req.headers['x-video-lease'] !== row.lease_token) {
            writeJson(res, 409, { error: 'Image job is not leased to this worker.' });
            return true;
        }
        if (match[2] === 'reference' && req.method === 'POST') {
            const references: Array<{ path: string; mime_type: string }> = JSON.parse(row.reference_json || '[]');
            const reference = references[Number(url.searchParams.get('index'))];
            if (!reference || !existsSync(reference.path)) {
                writeJson(res, 404, { error: 'The reference image is unavailable.' });
                return true;
            }
            writeImage(res, reference.path, reference.mime_type, {});
            return true;
        }
        if (match[2] === 'result' && req.method === 'PUT') {
            const expectedLength = Number(req.headers['content-length'] || 0);
            const expectedHash = String(req.headers['x-content-sha256'] || '').toLowerCase();
            if (!expectedLength || expectedLength > QWEN_IMAGE_RESULT_MAX_BYTES || !/^[0-9a-f]{64}$/.test(expectedHash)) {
                writeJson(res, 400, { error: 'Missing length or SHA-256, or the image is too large.' });
                return true;
            }
            const directory = resolve(this.options.resultsDir, 'images', row.public_id);
            mkdirSync(directory, { recursive: true });
            const temporary = join(directory, 'result.png.part');
            const destination = join(directory, 'result.png');
            rmSync(temporary, { force: true });
            const hash = createHash('sha256');
            let bytes = 0;
            const meter = new Transform({
                transform(chunk, _encoding, callback) {
                    bytes += chunk.length;
                    if (bytes > QWEN_IMAGE_RESULT_MAX_BYTES) {
                        callback(new Error('The image is too large.'));
                        return;
                    }
                    hash.update(chunk);
                    callback(null, chunk);
                },
            });
            try {
                await pipeline(req, meter, createWriteStream(temporary, { flags: 'wx' }));
            } catch (error) {
                rmSync(temporary, { force: true });
                throw error;
            }
            if (bytes !== expectedLength || hash.digest('hex') !== expectedHash) {
                rmSync(temporary, { force: true });
                writeJson(res, 400, { error: 'Result length or checksum mismatch.' });
                return true;
            }
            renameSync(temporary, destination);
            await this.run(
                'UPDATE image_jobs SET result_path = ?, result_bytes = ?, updated_at = ? WHERE public_id = ?',
                [destination, bytes, nowSeconds(), row.public_id],
            );
            writeJson(res, 200, { ok: true, bytes });
            return true;
        }
        writeJson(res, 405, { error: 'Method not allowed.' });
        return true;
    }

    private async enqueue(body: any): Promise<{ status: number; body: any }> {
        if (!isVideoModel(body.model)) return { status: 400, body: { error: 'Unknown video model.' } };
        const prompt = String(body.prompt || '').trim();
        if (!prompt) return { status: 400, body: { error: 'Prompt must not be empty.' } };
        let plannerGuidance = sanitizeVideoWorkerText(
            body.planner_guidance,
            '',
            // Character guidance combines visual-story and voice rules. The old
            // 2,000-character cap silently removed its trailing voice rules.
            VIDEO_PLANNER_GUIDANCE_MAX_CHARS,
        ).trim() || null;
        const deliveryLimit = Number(
            body.delivery_limit_bytes ?? VIDEO_DISCORD_BASELINE_UPLOAD_BYTES,
        );
        if (!Number.isInteger(deliveryLimit)
            || deliveryLimit < VIDEO_DISCORD_BASELINE_UPLOAD_BYTES
            || deliveryLimit > VIDEO_RESULT_MAX_BYTES) {
            return {
                status: 400,
                body: { error: 'Discord delivery limit is outside the supported range.' },
            };
        }
        const requestedDurationValue = body.requested_duration_seconds
            ?? requestedVideoDurationSeconds(prompt);
        let requestedDuration = requestedDurationValue === null
            || requestedDurationValue === undefined
            ? null
            : Number(requestedDurationValue);
        if (requestedDuration !== null && (!Number.isFinite(requestedDuration)
            || requestedDuration < 0.5
            || requestedDuration > VIDEO_MAX_TOTAL_DURATION_SECONDS)) {
            return {
                status: 400,
                body: {
                    error: `Requested video duration must be between 0.5 and ${VIDEO_MAX_TOTAL_DURATION_SECONDS} seconds.`,
                },
            };
        }
        const required = ['requester_id', 'origin_bot_id', 'channel_id', 'command_message_id', 'status_message_id'];
        if (required.some(key => !String(body[key] || '').trim())) {
            return { status: 400, body: { error: 'Missing Discord job identity.' } };
        }
        let sourceDescriptor: VideoSourceImageDescriptor | null;
        let videoDescriptor: SubmittedVideoSourceClip | null;
        let audioDescriptor: SubmittedVideoSourceAudio | null;
        let audioVideoDescriptor: SubmittedVideoSourceClip | null;
        let compositeDescriptor: VideoSourceImageDescriptor | null;
        let additionalImages: VideoAttachmentSourceImageDescriptor[];
        let sourceRange: VideoSourceRange | null;
        try {
            sourceRange = videoSourceRange(body.source_range);
            audioDescriptor = sourceAudioDescriptor(body.source_audio);
            audioVideoDescriptor = sourceClipDescriptor(body.source_audio_video);
            if ((audioDescriptor || audioVideoDescriptor) && body.model !== 'minimax') throw new Error('Song lip-sync is supported by MiniMax and OALGO.');
            const source = videoImageInputs(body.source_image);
            const composite = videoImageInputs(body.source_image_composite);
            sourceDescriptor = source.first;
            videoDescriptor = sourceClipDescriptor(body.source_video);
            compositeDescriptor = composite.first;
            additionalImages = [...source.additional, ...composite.additional];
            if (audioVideoDescriptor && (audioDescriptor || videoDescriptor
                || (sourceDescriptor && isClipSourceImage(sourceDescriptor))
                || (compositeDescriptor && isClipSourceImage(compositeDescriptor)))) {
                throw new Error('Use one soundtrack source and a separate image or character preset for a music video.');
            }
        } catch (error) {
            return { status: 400, body: { error: error instanceof Error ? error.message : String(error) } };
        }
        let videoEditTarget = String(body.video_edit_target || '').trim();
        let videoEditEffects = '';
        let videoEditSubjects: VideoEditSubjects = 'primary';
        let videoEditTargetBoxes: Array<VideoEditTargetBox | VideoEditTargetAbsence> = [];
        if (body.video_edit_mode !== undefined && body.video_edit_mode !== null
            && (!['replace', 'add'].includes(body.video_edit_mode) || !videoEditTarget)) {
            return { status: 400, body: { error: 'Video edit mode must be replace or add, with a subject.' } };
        }
        const videoEditMode: VideoEditMode = body.video_edit_mode === 'add' ? 'add' : 'replace';
        const videoEditContext = typeof body.video_edit_context === 'string' ? body.video_edit_context.slice(0, 6000)
            : JSON.stringify({ target: videoEditTarget, replacement: prompt });
        const replacementPrompt = String(body.video_replacement_prompt || '').trim();
        if (replacementPrompt && (!videoDescriptor || sourceDescriptor || replacementPrompt.length > 2000)) {
            return { status: 400, body: { error: 'A generated replacement needs a source video, a description up to 2000 characters, and no replacement image.' } };
        }
        if (videoDescriptor && (!videoEditTarget || videoEditTarget.length > 120
            || (!sourceDescriptor && !replacementPrompt) || (sourceDescriptor && isClipSourceImage(sourceDescriptor))
            || audioDescriptor || compositeDescriptor || body.model !== 'minimax')) {
            return { status: 400, body: { error: 'Video replacement needs a subject, one source clip, and a replacement image or description; separate audio and image composition are unsupported.' } };
        }
        if (!videoDescriptor && videoEditTarget) {
            return { status: 400, body: { error: 'Video replacement needs a source clip.' } };
        }
        if (compositeDescriptor && (!sourceDescriptor
            || !isPresetSourceImage(sourceDescriptor)
            || isPresetSourceImage(compositeDescriptor))) {
            return {
                status: 400,
                body: { error: 'Image compositing requires a character preset and attached media.' },
            };
        }
        const compositeProvider: VideoSourceCompositeProvider = body.source_image_provider === undefined
            ? 'sunburst' : body.source_image_provider;
        if (compositeProvider !== 'sunburst' && compositeProvider !== 'grok') {
            return { status: 400, body: { error: 'Image provider must be sunburst or grok.' } };
        }
        if (body.source_image_provider !== undefined && (!compositeDescriptor
            || (body.model !== 'minimax' && body.model !== 'minimaxfast'))) {
            return { status: 400, body: { error: 'Image provider selection requires a character image combination.' } };
        }
        const existingBeforeDownload = await this.get<JobRow>(
            'SELECT * FROM video_jobs WHERE idempotency_key = ?',
            [String(body.command_message_id)],
        );
        if (existingBeforeDownload) {
            return { status: 200, body: { job: (await this.views([existingBeforeDownload]))[0], duplicate: true } };
        }
        const [globalBeforeDownload, userBeforeDownload] = await Promise.all([
            this.get<{ count: number }>(
                `SELECT COUNT(*) AS count FROM video_jobs WHERE status IN (${statusPlaceholders(UNFINISHED_VIDEO_STATUSES)})`,
                UNFINISHED_VIDEO_STATUSES,
            ),
            this.get<{ count: number }>(
                `SELECT COUNT(*) AS count FROM video_jobs WHERE requester_id = ?
                 AND status IN (${statusPlaceholders(UNFINISHED_VIDEO_STATUSES)})`,
                [String(body.requester_id), ...UNFINISHED_VIDEO_STATUSES],
            ),
        ]);
        if ((globalBeforeDownload?.count || 0) >= VIDEO_MAX_GLOBAL_JOBS) {
            return { status: 409, body: { error: `The video queue is full (${VIDEO_MAX_GLOBAL_JOBS} jobs).` } };
        }
        // Only authenticated bots reach enqueue; they derive this flag from config.god.
        const bypassUserLimit = body.is_admin === true;
        if (!bypassUserLimit && (userBeforeDownload?.count || 0) >= VIDEO_MAX_USER_JOBS) {
            return { status: 409, body: { error: `You already have ${VIDEO_MAX_USER_JOBS} unfinished video jobs.` } };
        }
        const receivedAt = Date.now() / 1000;
        const suppliedRequestedAt = Number(body.requested_at);
        const requestedAt = Number.isFinite(suppliedRequestedAt) && suppliedRequestedAt <= receivedAt
            && suppliedRequestedAt > receivedAt - 86400 ? suppliedRequestedAt : receivedAt;
        const presetCharacter = sourceDescriptor && isPresetSourceImage(sourceDescriptor)
            ? videoCharacterForPreset(sourceDescriptor.preset) : null;
        const requestedCommandVariant = String(body.command_variant || (
            presetCharacter ? presetCharacter.commands[body.model as VideoModelId]?.variant
                : VIDEO_MODELS[body.model as VideoModelId].command
        ));
        // Older clients may still send an alias; share rollout selection and metrics.
        const commandVariant = ['meximutt', 'minimutt'].includes(requestedCommandVariant)
            ? 'oalgo' : requestedCommandVariant;
        const commandCharacter = videoCharacterForCommand(commandVariant);
        if (commandVariant !== VIDEO_MODELS[body.model as VideoModelId].command
            && commandCharacter?.commands[body.model as VideoModelId]?.variant !== commandVariant) {
            return { status: 400, body: { error: 'Invalid video command variant.' } };
        }
        if (additionalImages.length && !videoDescriptor && (presetCharacter || commandCharacter) && presetCharacter !== commandCharacter) {
            return { status: 400, body: { error: 'A character reference set needs the matching character preset.' } };
        }
        if (presetCharacter && commandCharacter && presetCharacter !== commandCharacter) {
            return { status: 400, body: { error: 'The starting-image preset belongs to another character command.' } };
        }
        const sceneOpening = body.source_image_scene === true;
        if ((body.source_image_scene !== undefined && typeof body.source_image_scene !== 'boolean')
            || (sceneOpening && (!presetCharacter?.sceneOpening || commandCharacter !== presetCharacter
                || compositeDescriptor || audioDescriptor || audioVideoDescriptor || videoDescriptor
                || prompt === VIDEO_IMAGE_ONLY_AUTO_PROMPT))) {
            return { status: 400, body: { error: 'A scene opening requires a text-only character request and its character preset.' } };
        }
        const sourceMode = videoDescriptor ? 'video_edit' : compositeDescriptor ? 'preset_composite'
            : sourceDescriptor ? (isPresetSourceImage(sourceDescriptor) ? 'preset' : 'attachment') : 'generated';
        const sourceKind: VideoJobView['source_kind'] = videoDescriptor ? 'video_edit'
            : compositeDescriptor ? (isClipSourceImage(compositeDescriptor) ? 'preset_video_frame' : 'preset_image')
            : sourceDescriptor ? (isPresetSourceImage(sourceDescriptor) ? 'preset'
                : isClipSourceImage(sourceDescriptor) ? 'video_frame' : 'image') : 'text';
        const publicId = randomUUID();
        const optimization = body.model === 'minimax' && !videoDescriptor
            ? configuredVideoOptimization(commandVariant, publicId) : null;
        await this.run(`INSERT INTO video_submission_metrics(public_id, command_variant, source_mode, requested_at, received_at)
            VALUES(?,?,?,?,?)`, [publicId, commandVariant, sourceMode, requestedAt, receivedAt]);
        const submissionHooks = this.providerHooks({
            public_id: publicId, model: body.model, command_variant: commandVariant,
            origin_bot_id: String(body.origin_bot_id), requester_id: String(body.requester_id),
            channel_id: String(body.channel_id), guild_id: body.guild_id ? String(body.guild_id) : null,
        });
        const directory = resolve(this.options.resultsDir, publicId);
        let sourceVideo: StoredVideoSourceClip | null = null;
        let sourceExcerpt: VideoSourceExcerpt | null = null;
        if (videoDescriptor) {
            try {
                sourceVideo = await (this.options.sourceVideoDownloader || storeVideoSourceClip)(videoDescriptor, directory, sourceRange,
                    (url, destination) => this.fetchWorkerSourceVideo(url, destination));
                sourceExcerpt = sourceVideo.excerpt || null;
                requestedDuration = sourceVideo.duration;
                const grounding = validateVideoEditDecision(await (this.options.videoEditGrounder || groundVideoEditTarget)(
                    sourceVideo, videoEditTarget, videoEditContext, submissionHooks, videoEditMode), false);
                if (grounding.action === 'clarify') throw new Error(grounding.clarification);
                writeFileSync(join(directory, 'video-edit-grounding.json'), JSON.stringify({
                    mode: videoEditMode, requested_target: videoEditTarget, context: videoEditContext,
                    sample_times: videoEditSampleTimes(sourceVideo.duration), ...grounding,
                }, null, 2));
                videoEditTarget = grounding.target;
                videoEditEffects = grounding.effects;
                videoEditSubjects = grounding.subjects;
                videoEditTargetBoxes = [...(grounding.targetBoxes || []),
                    ...videoEditTargetAbsences(videoEditSampleTimes(sourceVideo.duration), grounding.targetBoxes || [])];
            } catch (error) {
                rmSync(directory, { recursive: true, force: true });
                await this.run("UPDATE video_submission_metrics SET outcome='rejected', completed_at=? WHERE public_id=?", [Date.now() / 1000, publicId]);
                return { status: 400, body: { error: error instanceof Error ? error.message : String(error) } };
            }
        }
        let sourceAudio: StoredVideoSourceAudio | null = null;
        let sourceAudioLyrics: VideoSourceAudioLyrics | null = null;
        if (audioDescriptor || audioVideoDescriptor) {
            try {
                const song = audioVideoDescriptor
                    ? await (this.options.sourceAudioVideoDownloader || storeVideoSourceAudioFromClip)(audioVideoDescriptor, directory,
                        (url, destination) => this.fetchWorkerSourceVideo(url, destination))
                    : await (this.options.sourceAudioDownloader || storeVideoSourceAudio)(audioDescriptor!, directory);
                // Lyric timing improves the plan, but a song without it still renders.
                const songLyrics = await (this.options.sourceAudioTranscriber || transcribeVideoSourceAudio)(song, submissionHooks)
                    .catch(error => {
                        console.warn(`Could not transcribe the song for ${publicId}; planning without lyric timing.`, error);
                        return null;
                    });
                // Rendering costs over a minute of GPU per second, so a long song becomes a short excerpt.
                sourceExcerpt = await (this.options.sourceAudioExcerptSelector || selectVideoSourceAudioExcerpt)(
                    { prompt, lyrics: songLyrics, seconds: song.duration, range: sourceRange }, submissionHooks);
                sourceAudio = await (this.options.sourceAudioCutter || cutVideoSourceAudio)(song, sourceExcerpt, directory);
                sourceAudioLyrics = await resolveVideoSourceExcerptLyrics(songLyrics, sourceExcerpt, sourceAudio,
                    submissionHooks, this.options.sourceAudioTranscriber || transcribeVideoSourceAudio);
                requestedDuration = sourceAudio.duration;
                plannerGuidance = videoSourceAudioPlannerGuidance(sourceAudioLyrics, sourceAudio.duration);
            } catch (error) {
                rmSync(directory, { recursive: true, force: true });
                await this.run("UPDATE video_submission_metrics SET outcome='rejected', completed_at=? WHERE public_id=?", [Date.now() / 1000, publicId]);
                return { status: 400, body: { error: error instanceof Error ? error.message : String(error) } };
            }
        }
        let sourceImage: StoredVideoSourceImage | null = null;
        let compositeSourceImage: StoredVideoSourceImage | null = null;
        let referenceSet: StoredVideoReferences | null = null;
        let sourceImageDownloadSeconds: number | null = null;
        let sourceImageCompositionSeconds: number | null = null;
        let sourceImageComposition: 'generated' | 'local_qwen' | null = null;
        if (sourceDescriptor || replacementPrompt) {
            const sourceImageStarted = Date.now();
            try {
                const sourceImageDownloader = this.options.sourceImageDownloader || storeVideoSourceImage;
                if (additionalImages.length && sourceDescriptor) {
                    // Keep the original bytes in distinct directories. Sequential downloads bound
                    // memory and finish before any failure removes the entire job directory.
                    const originals: StoredVideoSourceImage[] = [];
                    for (const input of [sourceDescriptor, ...(compositeDescriptor ? [compositeDescriptor] : []), ...additionalImages]) {
                        const destination = join(directory, 'references', String(originals.length));
                        try {
                            originals.push(await sourceImageDownloader(input, destination));
                        } catch {
                            const number = originals.length + 1 - Number(Boolean(compositeDescriptor));
                            throw new Error(number ? `Couldn’t load reference image ${number}. Please reattach it and try again.`
                                : 'Couldn’t load the built-in character portrait.');
                        }
                    }
                    sourceImageDownloadSeconds = (Date.now() - sourceImageStarted) / 1000;
                    referenceSet = { count: additionalImages.length + 1 };
                    if (this.options.recoveryEnabled && !videoDescriptor) {
                        // A recovery worker receives all originals again for each scene and retry.
                        sourceImage = originals[0];
                        if (compositeDescriptor) compositeSourceImage = originals[1];
                        referenceSet.additional = originals.slice(compositeDescriptor ? 2 : 1);
                        referenceSet.provider = body.source_image_provider;
                    } else {
                        // Clip edits and legacy renderers consume a single prepared input.
                        const started = Date.now();
                        try {
                            const composed = await composeVideoReferences({
                                originals, prompt, character: presetCharacter, provider: body.source_image_provider,
                                editPlan: videoDescriptor ? videoReplacementReferencePlan(prompt, videoEditMode) : undefined,
                            }, submissionHooks, this.options.keyframeGenerator || createFrontierVideoKeyframe);
                            sourceImage = storeCompositedSourceImage(composed, directory);
                            sourceImageComposition = 'generated';
                            rmSync(join(directory, 'references'), { recursive: true, force: true });
                        } finally {
                            sourceImageCompositionSeconds = (Date.now() - started) / 1000;
                        }
                    }
                } else if (replacementPrompt) {
                    const controller = new AbortController();
                    const timeout = setTimeout(() => controller.abort(), VIDEO_SOURCE_COMPOSITION_TIMEOUT_MS);
                    try {
                        const generated = await (this.options.keyframeGenerator || createFrontierVideoKeyframe)(
                            videoReplacementReferencePlan(replacementPrompt, videoEditMode), [], {
                                ...submissionHooks,
                                aspectRatio: '1:1', abortSignal: controller.signal,
                                onAttempt: attempt => submissionHooks.onAttempt?.({ ...attempt, stage: `replacement_reference_${attempt.stage}` }),
                                onUsage: usage => submissionHooks.onUsage?.({ ...usage, stage: `replacement_reference_${usage.stage}` }),
                            },
                        );
                        sourceImage = storeCompositedSourceImage(generated, directory);
                    } catch (error) {
                        // A refused description has the desktop draw the reference with
                        // local Qwen Image before the edit; an outage still rejects.
                        if (!frontierKeyframeDeclined(error)) throw error;
                        console.log(`[Video] Image providers declined the replacement reference for ${publicId}; drawing it locally.`);
                        sourceImageComposition = 'local_qwen';
                    } finally {
                        clearTimeout(timeout);
                        sourceImageCompositionSeconds = (Date.now() - sourceImageStarted) / 1000;
                    }
                } else if (compositeDescriptor && sourceDescriptor) {
                    const base = await sourceImageDownloader(
                        sourceDescriptor,
                        join(directory, 'composite-base'),
                    );
                    const attached = await sourceImageDownloader(
                        compositeDescriptor,
                        join(directory, 'composite-attached'),
                    );
                    sourceImageDownloadSeconds = (Date.now() - sourceImageStarted) / 1000;
                    const compositionStarted = Date.now();
                    const hooks: VideoProviderHooks = {
                        ...submissionHooks,
                        ...optimization?.options,
                        onAttempt: attempt => submissionHooks.onAttempt?.({
                            ...attempt, stage: `source_image_composite_${attempt.stage}`,
                        }),
                        onUsage: usage => submissionHooks.onUsage?.({
                            ...usage, stage: `source_image_composite_${usage.stage}`,
                        }),
                    };
                    try {
                        if (this.options.recoveryEnabled) {
                            // Keep both originals until the story is approved. The
                            // legacy storage tag denotes an uncomposed source pair.
                            sourceImage = base;
                            compositeSourceImage = attached;
                            sourceImageComposition = 'local_qwen';
                        } else {
                            const composed = await (
                                this.options.sourceImageComposer || composeOalgoSourceImages
                            )(base, attached, prompt, hooks, compositeProvider, presetCharacter || undefined);
                            sourceImage = storeCompositedSourceImage(composed, directory);
                            sourceImageComposition = 'generated';
                        }
                    } catch (error) {
                        if (error instanceof VideoUsagePersistenceError) throw error;
                        await submissionHooks.onAttempt?.({
                            stage: 'source_image_composite_failed',
                            attempt: 1,
                            outcome: 'error',
                            provider: 'broker',
                            model: 'oalgo-composite',
                            serviceTier: 'default',
                            durationSeconds: (Date.now() - compositionStarted) / 1000,
                            detail: sanitizeVideoWorkerText(
                                error instanceof Error ? error.message : String(error),
                                'Unknown image-composition error.',
                                1000,
                            ),
                        });
                        console.warn(
                            `[Video] ${presetCharacter?.name} source-image composition failed; queueing the local Qwen fallback.`,
                            error,
                        );
                        sourceImage = base;
                        compositeSourceImage = attached;
                        sourceImageComposition = 'local_qwen';
                    } finally {
                        sourceImageCompositionSeconds = (Date.now() - compositionStarted) / 1000;
                        if (sourceImageComposition !== 'local_qwen') {
                            rmSync(join(directory, 'composite-base'), { recursive: true, force: true });
                            rmSync(join(directory, 'composite-attached'), { recursive: true, force: true });
                        }
                    }
                } else if (sourceDescriptor) {
                    sourceImage = await sourceImageDownloader(sourceDescriptor, directory);
                    sourceImageDownloadSeconds = (Date.now() - sourceImageStarted) / 1000;
                    if (sceneOpening) {
                        const openingStarted = Date.now();
                        // Keep the original safe if generation, review, or storage fails.
                        const base = sourceImage;
                        try {
                            const opening = await createOalgoSceneOpening(base, prompt, {
                                ...submissionHooks,
                                onAttempt: attempt => submissionHooks.onAttempt?.({
                                    ...attempt, stage: `scene_opening_${attempt.stage}`,
                                }),
                                onUsage: usage => submissionHooks.onUsage?.({
                                    ...usage, stage: `scene_opening_${usage.stage}`,
                                }),
                            }, this.options.keyframeGenerator, presetCharacter || undefined);
                            sourceImage = storeCompositedSourceImage(opening, join(directory, 'scene-opening'));
                            sourceImageComposition = 'generated';
                        } catch (error) {
                            if (error instanceof VideoUsagePersistenceError) throw error;
                            await submissionHooks.onAttempt?.({
                                stage: 'scene_opening_fallback', attempt: 1, outcome: 'error',
                                provider: 'broker', model: 'oalgo-opening', serviceTier: 'default',
                                durationSeconds: (Date.now() - openingStarted) / 1000,
                                detail: sanitizeVideoWorkerText(error instanceof Error ? error.message : String(error),
                                    'Scene opening unavailable; using original portrait.', 1000),
                            });
                            console.warn(`[Video] Scene opening unavailable; using the original ${presetCharacter?.name} portrait.`, error);
                            sourceImage = base;
                        } finally {
                            sourceImageCompositionSeconds = (Date.now() - openingStarted) / 1000;
                        }
                    }
                }
            } catch (error) {
                rmSync(directory, { recursive: true, force: true });
                await this.run("UPDATE video_submission_metrics SET outcome='rejected', completed_at=? WHERE public_id=?", [Date.now() / 1000, publicId]);
                return {
                    status: 400,
                    body: { error: `Could not use the starting image: ${error instanceof Error ? error.message : String(error)}` },
                };
            } finally {
                await this.run('UPDATE video_submission_metrics SET source_download_seconds=?, source_composition_seconds=? WHERE public_id=?',
                    [sourceImageDownloadSeconds, sourceImageCompositionSeconds, publicId]);
            }
        }
        const result = await this.withWriteLock(async () => {
            const existing = await this.get<JobRow>(
                'SELECT * FROM video_jobs WHERE idempotency_key = ?',
                [String(body.command_message_id)],
            );
            if (existing) {
                if (sourceImage || sourceAudio || sourceVideo) rmSync(directory, { recursive: true, force: true });
                return { status: 200, body: { job: (await this.views([existing]))[0], duplicate: true } };
            }
            const global = await this.get<{ count: number }>(
                `SELECT COUNT(*) AS count FROM video_jobs WHERE status IN (${statusPlaceholders(UNFINISHED_VIDEO_STATUSES)})`,
                UNFINISHED_VIDEO_STATUSES,
            );
            if ((global?.count || 0) >= VIDEO_MAX_GLOBAL_JOBS) {
                if (sourceImage || sourceAudio || sourceVideo) rmSync(directory, { recursive: true, force: true });
                return { status: 409, body: { error: `The video queue is full (${VIDEO_MAX_GLOBAL_JOBS} jobs).` } };
            }
            const user = await this.get<{ count: number }>(
                `SELECT COUNT(*) AS count FROM video_jobs WHERE requester_id = ?
                 AND status IN (${statusPlaceholders(UNFINISHED_VIDEO_STATUSES)})`,
                [String(body.requester_id), ...UNFINISHED_VIDEO_STATUSES],
            );
            if (!bypassUserLimit && (user?.count || 0) >= VIDEO_MAX_USER_JOBS) {
                if (sourceImage || sourceAudio || sourceVideo) rmSync(directory, { recursive: true, force: true });
                return { status: 409, body: { error: `You already have ${VIDEO_MAX_USER_JOBS} unfinished video jobs.` } };
            }
            const estimate = sourceVideo
                ? await this.editRuntimeEstimate(body.model as VideoModelId, sourceVideo.duration)
                : await this.runtimeEstimate(body.model as VideoModelId);
            const now = nowSeconds();
            try {
                await this.run(
                    `INSERT INTO video_jobs(
                        public_id, idempotency_key, model, prompt, planner_guidance,
                        requested_duration_seconds,
                        delivery_limit_bytes, output_format,
                        requester_id, origin_bot_id,
                        channel_id, guild_id, command_message_id, status_message_id, status,
                        estimate_low_seconds, estimate_high_seconds, created_at, updated_at,
                        source_audio_path, source_audio_seconds, source_audio_lyrics_json, source_excerpt_json,
                        source_video_path, source_video_seconds, video_edit_target, video_edit_effects, video_edit_subjects, video_edit_target_boxes, video_edit_mode, video_replacement_prompt,
                        source_image_path, source_image_mime, source_image_bytes,
                        source_image_composite_path, source_image_composite_mime, source_image_composite_bytes,
                        source_image_composition, source_references_json,
                        experiment_id, variant_id, command_variant, source_mode, requested_at, optimization_json, source_kind
                    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                    [
                        publicId,
                        String(body.command_message_id),
                        body.model,
                        prompt,
                        plannerGuidance,
                        requestedDuration,
                        deliveryLimit,
                        videoOutputFormatForSources(videoDescriptor, compositeDescriptor, sourceDescriptor),
                        String(body.requester_id),
                        String(body.origin_bot_id),
                        String(body.channel_id),
                        body.guild_id ? String(body.guild_id) : null,
                        String(body.command_message_id),
                        String(body.status_message_id),
                        'queued',
                        estimate.low,
                        estimate.high,
                        now,
                        now,
                        sourceAudio?.path || null, sourceAudio?.duration || null,
                        sourceAudioLyrics ? JSON.stringify(sourceAudioLyrics) : null,
                        sourceExcerpt ? JSON.stringify(sourceExcerpt) : null,
                        sourceVideo?.path || null, sourceVideo?.duration || null, videoEditTarget || null,
                        videoEditEffects || null, sourceVideo ? videoEditSubjects : null,
                        videoEditTargetBoxes.length ? JSON.stringify(videoEditTargetBoxes) : null,
                        sourceVideo ? videoEditMode : null, replacementPrompt || null,
                        sourceImage?.path || null,
                        sourceImage?.mimeType || null,
                        sourceImage?.bytes || null,
                        compositeSourceImage?.path || null,
                        compositeSourceImage?.mimeType || null,
                        compositeSourceImage?.bytes || null,
                        sourceImageComposition,
                        referenceSet ? JSON.stringify(referenceSet) : null,
                        optimization?.experimentId || experimentLabel(process.env.VIDEO_EXPERIMENT_ID, null),
                        optimization?.variantId || experimentLabel(process.env.VIDEO_PIPELINE_VARIANT, 'production-v1'),
                        commandVariant, sourceMode, requestedAt,
                        optimization ? JSON.stringify(optimization) : null,
                        sourceKind,
                    ],
                );
                if (sourceImageDownloadSeconds !== null) {
                    await this.recordMetricSpan(publicId, {
                        source: 'broker',
                        name: 'source_image_download',
                        duration_seconds: sourceImageDownloadSeconds,
                        metadata: { status: 'ok' },
                    });
                }
                if (sourceImageCompositionSeconds !== null && sourceImageComposition) {
                    await this.recordMetricSpan(publicId, {
                        source: 'broker',
                        name: 'source_image_composite',
                        duration_seconds: sourceImageCompositionSeconds,
                        metadata: {
                            status: sourceImageComposition === 'generated' ? 'ok' : 'error',
                        },
                    });
                }
            } catch (error) {
                if (sourceImage || sourceAudio || sourceVideo) rmSync(directory, { recursive: true, force: true });
                throw error;
            }
            const row = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [publicId]);
            return {
                status: 201,
                body: {
                    job: (await this.views([row!]))[0],
                    duplicate: false,
                    source_image_composition: sourceImageComposition,
                },
            };
        }).catch(async error => {
            await this.run("UPDATE video_submission_metrics SET outcome='error', completed_at=? WHERE public_id=?", [Date.now() / 1000, publicId]);
            throw error;
        });
        await this.run('UPDATE video_submission_metrics SET outcome=?, completed_at=?, job_public_id=? WHERE public_id=?', [
            result.status === 201 ? 'queued' : result.status === 200 ? 'duplicate' : 'rejected',
            Date.now() / 1000, result.body.job?.id || null, publicId,
        ]);
        if (result.status === 201) {
            if (this.worker?.currentJob) await this.scheduleNextQueuedPreparation();
            await this.dispatchNext();
        }
        return result;
    }

    private async runtimeEstimate(
        model: VideoModelId,
        kind: VideoRuntimeKind = 'generate',
    ): Promise<{ low: number; high: number }> {
        const definition = VIDEO_MODELS[model];
        const rows = await this.all<{ runtime_seconds: number }>(
            `SELECT runtime_seconds FROM video_runtime_samples
             WHERE model = ? AND COALESCE(kind, 'generate') = ? ORDER BY id DESC LIMIT 20`,
            [model, kind],
        );
        const samples = rows
            .map(row => Number(row.runtime_seconds))
            .filter(value => Number.isFinite(value) && value > 0)
            .sort((a, b) => a - b);
        if (samples.length === 0) {
            return kind === 'edit'
                ? { low: VIDEO_EDIT_FALLBACK_LOW_SECONDS, high: VIDEO_EDIT_FALLBACK_HIGH_SECONDS }
                : { low: definition.fallbackLowSeconds, high: definition.fallbackHighSeconds };
        }
        const percentile = (fraction: number) => samples[Math.min(
            samples.length - 1,
            Math.max(0, Math.round((samples.length - 1) * fraction)),
        )];
        const sparse = samples.length < 3;
        const low = Math.max(sparse ? 30 : 60, Math.round(percentile(0.2) * (sparse ? 0.75 : 0.9)));
        const high = Math.max(low + (sparse ? 30 : 60), Math.round(percentile(0.9) * (sparse ? 1.75 : 1.15)));
        return { low, high };
    }

    // Replacement edits run a much shorter pipeline than full generation and
    // their runtime barely tracks clip length, so they learn only from earlier
    // edits. Each extra single-pass window is a separate render.
    private async editRuntimeEstimate(
        model: VideoModelId,
        sourceSeconds: number,
    ): Promise<{ low: number; high: number }> {
        const base = await this.runtimeEstimate(model, 'edit');
        const passes = Math.max(1, Math.ceil((Number(sourceSeconds) || 0) / VIDEO_EDIT_SINGLE_PASS_MAX_SECONDS));
        return { low: base.low * passes, high: base.high * passes };
    }

    private async plannedRuntimeEstimate(
        job: JobRow,
        plan: Record<string, any>,
    ): Promise<{ low: number; high: number }> {
        if (job.source_video_seconds != null) return this.editRuntimeEstimate(job.model, job.source_video_seconds);
        const segments = Array.isArray(plan.segments) ? plan.segments : [];
        const plannedDuration = segments.reduce(
            (sum: number, segment: any) => sum + Math.max(0, Number(segment?.target_seconds) || 0),
            0,
        );
        const segmentCount = Math.max(1, segments.length);
        if (!(plannedDuration > 0)) return this.runtimeEstimate(job.model);
        const usesStartFrame = Boolean(job.source_image_path || plan?.keyframe?.recommended === true);
        const rows = await this.all<{
            total_seconds: number;
            generated_duration_seconds: number;
            segment_count: number;
            source_image: number;
        }>(
            `SELECT total_seconds,
                COALESCE(generated_duration_seconds, output_duration_seconds) AS generated_duration_seconds,
                segment_count, source_image
             FROM video_job_metrics
             WHERE model = ?
             AND COALESCE(generated_duration_seconds, output_duration_seconds) > 0
             AND segment_count > 0
             AND NOT EXISTS (
                SELECT 1 FROM video_jobs j WHERE j.public_id = video_job_metrics.job_public_id
                AND j.source_video_seconds IS NOT NULL
             )
             ORDER BY recorded_at DESC LIMIT 50`,
            [job.model],
        );
        const predictions = rows.map(row => {
            const sourceFactor = usesStartFrame === Boolean(row.source_image)
                ? 1
                : usesStartFrame ? 1.08 : 0.96;
            const factor = videoPlanRuntimeScale({
                plannedDuration,
                plannedSegments: segmentCount,
                sampleDuration: Number(row.generated_duration_seconds),
                sampleSegments: Number(row.segment_count),
                sourceFactor,
            });
            return Number(row.total_seconds) * factor;
        }).filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
        if (predictions.length) {
            const percentile = (fraction: number) => predictions[Math.min(
                predictions.length - 1,
                Math.max(0, Math.round((predictions.length - 1) * fraction)),
            )];
            const center = percentile(0.5);
            let low = Math.max(30, Math.round(center * 0.45));
            let high = Math.max(low + 30, Math.round(center * 1.55));
            // One or two structured samples must not create a falsely precise ETA.
            // Blend the broader model history until plan-aware evidence is mature.
            if (predictions.length < 3) {
                const legacy = await this.runtimeEstimate(job.model);
                const durationFactor = Math.max(0.4, Math.min(2.5, 0.25 + 0.75 * (plannedDuration / 10)));
                const segmentFactor = 1 + Math.max(0, segmentCount - 1) * 0.12;
                low = Math.min(low, Math.max(30, Math.round(legacy.low * durationFactor * segmentFactor)));
                high = Math.max(high, Math.round(legacy.high * durationFactor * segmentFactor));
            }
            return { low, high };
        }
        const legacy = await this.runtimeEstimate(job.model);
        const durationFactor = Math.max(0.4, Math.min(2.5, 0.25 + 0.75 * (plannedDuration / 10)));
        const segmentFactor = 1 + Math.max(0, segmentCount - 1) * 0.12;
        return {
            low: Math.max(30, Math.round(legacy.low * durationFactor * segmentFactor)),
            high: Math.max(60, Math.round(legacy.high * durationFactor * segmentFactor)),
        };
    }

    private async prepareInitialEstimate(publicId: string): Promise<VideoJobView | null> {
        let job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [publicId]);
        if (!job) return null;
        if (!job.source_video_path && !this.options.recoveryEnabled && ACTIVE_VIDEO_STATUSES.includes(job.status)) {
            try {
                const { plan } = await this.ensurePlan(job, true);
                await this.storePlanEstimate(job, plan);
                job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [publicId]) || job;
            } catch (error) {
                console.warn(`Could not prepare initial ETA for ${publicId}`, error);
            }
        }
        return (await this.views([job]))[0] || null;
    }

    private async storePlanEstimate(job: JobRow, plan: Record<string, any>): Promise<void> {
        const estimate = await this.plannedRuntimeEstimate(job, plan);
        const now = nowSeconds();
        // This history-scaled range is for queue/display ETA only. The desktop
        // generator has model/config-specific segment timings and truncates a
        // screenplay there when its conservative GPU estimate exceeds budget.
        await this.run(
            `UPDATE video_jobs SET estimate_low_seconds = ?, estimate_high_seconds = ?,
             estimate_ready = 1,
             initial_estimate_low_seconds = COALESCE(initial_estimate_low_seconds, ?),
             initial_estimate_high_seconds = COALESCE(initial_estimate_high_seconds, ?),
             initial_estimate_recorded_at = COALESCE(initial_estimate_recorded_at, ?),
             updated_at = ?
             WHERE public_id = ? AND status IN (${ACTIVE_SQL})`,
            [estimate.low, estimate.high, estimate.low, estimate.high, now, now, job.public_id],
        );
    }

    private async refreshQueuedEstimates(model: VideoModelId): Promise<void> {
        const estimate = await this.runtimeEstimate(model);
        await this.run(
            `UPDATE video_jobs SET estimate_low_seconds = ?, estimate_high_seconds = ?, updated_at = ?
             WHERE model = ? AND status = 'queued' AND estimate_ready = 0 AND source_video_seconds IS NULL`,
            [estimate.low, estimate.high, nowSeconds(), model],
        );
        const edits = await this.all<{ public_id: string; source_video_seconds: number }>(
            `SELECT public_id, source_video_seconds FROM video_jobs
             WHERE model = ? AND status = 'queued' AND estimate_ready = 0 AND source_video_seconds IS NOT NULL`,
            [model],
        );
        for (const edit of edits) {
            const editEstimate = await this.editRuntimeEstimate(model, edit.source_video_seconds);
            await this.run(
                `UPDATE video_jobs SET estimate_low_seconds = ?, estimate_high_seconds = ?, updated_at = ?
                 WHERE public_id = ? AND status = 'queued'`,
                [editEstimate.low, editEstimate.high, nowSeconds(), edit.public_id],
            );
        }
    }

    private async singleLeaseRenderSeconds(jobId: string): Promise<number | null> {
        const row = await this.get<{ seconds: number | null }>(
            `SELECT SUM(duration_seconds) AS seconds FROM video_job_spans
             WHERE job_public_id = ? AND source = 'worker'
             AND name IN ('generator_process', 'video_edit_local_reference', 'video_edit_render')`,
            [jobId],
        );
        return Number(row?.seconds) > 0 ? Number(row?.seconds) : null;
    }

    private async recordMetricSpan(jobId: string, span: VideoMetricSpan): Promise<void> {
        const normalized = normalizedMetricSpan(span);
        await this.run(
            `INSERT INTO video_job_spans(
                job_public_id, source, name, segment_index, duration_seconds, metadata_json, recorded_at
             ) VALUES(?,?,?,?,?,?,?)
             ON CONFLICT(job_public_id, source, name, segment_index) DO UPDATE SET
                duration_seconds = excluded.duration_seconds,
                metadata_json = excluded.metadata_json,
                recorded_at = excluded.recorded_at`,
            [
                jobId,
                normalized.source,
                normalized.name,
                normalized.segment_index ?? -1,
                normalized.duration_seconds,
                normalized.metadata ? JSON.stringify(normalized.metadata) : null,
                nowSeconds(),
            ],
        );
    }

    private async storeWorkerMetrics(job: JobRow, body: any): Promise<void> {
        const metrics = normalizedWorkerMetrics(body, job.model);
        const output = metrics.output || {};
        const gpu = metrics.gpu || {};
        const environment = metrics.environment || {};
        const flags = metrics.flags || {};
        await this.withWriteLock(async () => {
            await this.run(
                `INSERT INTO video_job_metrics(
                    job_public_id, model, generator_model, total_seconds,
                    output_duration_seconds, width, height, fps, segment_count, output_bytes,
                    source_image, gpu_name, driver_version, vram_total_mb, vram_peak_mb,
                    vram_average_mb, vram_free_min_mb, gpu_utilization_average, gpu_utilization_peak,
                    power_average_watts, temperature_peak_c, pcie_link_width_min, pcie_link_width_max,
                    hardware_slowdown_samples, thermal_slowdown_samples, power_brake_slowdown_samples,
                    gpu_samples, worker_sha256, generator_sha256,
                    python_version, comfy_aimdo_version, warm_model_before, warm_model_after, quality, fast,
                    turbo4, ltx_one_stage, experiment_id, variant_id, planner_fingerprint,
                    keyframe_strategy, recorded_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(job_public_id) DO UPDATE SET
                    model = excluded.model,
                    generator_model = excluded.generator_model,
                    total_seconds = excluded.total_seconds,
                    output_duration_seconds = excluded.output_duration_seconds,
                    width = excluded.width,
                    height = excluded.height,
                    fps = excluded.fps,
                    segment_count = excluded.segment_count,
                    output_bytes = excluded.output_bytes,
                    source_image = excluded.source_image,
                    gpu_name = excluded.gpu_name,
                    driver_version = excluded.driver_version,
                    vram_total_mb = excluded.vram_total_mb,
                    vram_peak_mb = excluded.vram_peak_mb,
                    vram_average_mb = excluded.vram_average_mb,
                    vram_free_min_mb = excluded.vram_free_min_mb,
                    gpu_utilization_average = excluded.gpu_utilization_average,
                    gpu_utilization_peak = excluded.gpu_utilization_peak,
                    power_average_watts = excluded.power_average_watts,
                    temperature_peak_c = excluded.temperature_peak_c,
                    pcie_link_width_min = excluded.pcie_link_width_min,
                    pcie_link_width_max = excluded.pcie_link_width_max,
                    hardware_slowdown_samples = excluded.hardware_slowdown_samples,
                    thermal_slowdown_samples = excluded.thermal_slowdown_samples,
                    power_brake_slowdown_samples = excluded.power_brake_slowdown_samples,
                    gpu_samples = excluded.gpu_samples,
                    worker_sha256 = excluded.worker_sha256,
                    generator_sha256 = excluded.generator_sha256,
                    python_version = excluded.python_version,
                    comfy_aimdo_version = excluded.comfy_aimdo_version,
                    warm_model_before = excluded.warm_model_before,
                    warm_model_after = excluded.warm_model_after,
                    quality = excluded.quality,
                    fast = excluded.fast,
                    turbo4 = excluded.turbo4,
                    ltx_one_stage = excluded.ltx_one_stage,
                    experiment_id = excluded.experiment_id,
                    variant_id = excluded.variant_id,
                    planner_fingerprint = excluded.planner_fingerprint,
                    keyframe_strategy = excluded.keyframe_strategy,
                    recorded_at = excluded.recorded_at`,
                [
                    job.public_id,
                    metrics.model,
                    metrics.generator_model,
                    metrics.total_seconds,
                    output.duration_seconds ?? null,
                    output.width ?? null,
                    output.height ?? null,
                    output.fps ?? null,
                    output.segment_count ?? null,
                    output.bytes ?? null,
                    output.source_image ? 1 : 0,
                    gpu.name ?? null,
                    gpu.driver_version ?? null,
                    gpu.vram_total_mb ?? null,
                    gpu.vram_peak_mb ?? null,
                    gpu.vram_average_mb ?? null,
                    gpu.vram_free_min_mb ?? null,
                    gpu.utilization_average_percent ?? null,
                    gpu.utilization_peak_percent ?? null,
                    gpu.power_average_watts ?? null,
                    gpu.temperature_peak_c ?? null,
                    gpu.pcie_link_width_min ?? null,
                    gpu.pcie_link_width_max ?? null,
                    gpu.hardware_slowdown_samples ?? null,
                    gpu.thermal_slowdown_samples ?? null,
                    gpu.power_brake_slowdown_samples ?? null,
                    gpu.samples ?? null,
                    environment.worker_sha256 ?? null,
                    environment.generator_sha256 ?? null,
                    environment.python_version ?? null,
                    environment.comfy_aimdo_version ?? null,
                    environment.warm_model_before ?? null,
                    environment.warm_model_after ?? null,
                    flags.quality ?? null,
                    flags.fast ? 1 : 0,
                    flags.turbo4 ? 1 : 0,
                    flags.ltx_one_stage ? 1 : 0,
                    job.experiment_id,
                    job.variant_id,
                    job.planner_fingerprint,
                    job.keyframe_strategy,
                    nowSeconds(),
                ],
            );
            // Repeated admissions have the same key. Sum within this snapshot, then upsert
            // the total so retransmitting the snapshot cannot double-count it.
            const spans = new Map<string, VideoMetricSpan>();
            for (const span of metrics.spans) {
                const key = JSON.stringify([span.source, span.name, span.segment_index ?? -1]);
                const prior = spans.get(key);
                spans.set(key, { ...span, duration_seconds: (prior?.duration_seconds || 0) + span.duration_seconds });
            }
            for (const span of spans.values()) await this.recordMetricSpan(job.public_id, span);
            const gpuWait = [...spans.values()].filter(span => span.source === 'worker' && span.name === 'gpu_queue_wait');
            if (gpuWait.length) await this.run('UPDATE video_jobs SET gpu_queue_wait_seconds=? WHERE public_id=?',
                [gpuWait.reduce((sum, span) => sum + span.duration_seconds, 0), job.public_id]);
            await this.run(
                `UPDATE video_job_metrics SET generated_duration_seconds = ? WHERE job_public_id = ?`,
                [output.generated_duration_seconds ?? null, job.public_id],
            );
        });
    }

    private async storeWorkerAttemptMetrics(job: JobRow, body: any, error: string): Promise<void> {
        const metrics = normalizedWorkerMetrics(body, job.model);
        await this.run(
            `INSERT INTO video_job_attempt_metrics(
                job_public_id, attempt, status, total_seconds, error, metrics_json, recorded_at
             ) VALUES(?,?,?,?,?,?,?)
             ON CONFLICT(job_public_id, attempt) DO UPDATE SET
                status = excluded.status,
                total_seconds = excluded.total_seconds,
                error = excluded.error,
                metrics_json = excluded.metrics_json,
                recorded_at = excluded.recorded_at`,
            [
                job.public_id,
                job.attempt,
                metrics.failure?.kind || 'generator_failure',
                metrics.total_seconds,
                error,
                JSON.stringify(metrics),
                nowSeconds(),
            ],
        );
    }

    private async videoStats(model: VideoModelId | null, limit: number): Promise<any> {
        const params: any[] = [];
        const filter = model ? 'WHERE m.model = ?' : '';
        if (model) params.push(model);
        params.push(limit);
        const storedRows = await this.all<VideoJobMetricRow>(
            `SELECT m.*, j.planner_model, j.keyframe_provider, j.keyframe_model
             FROM video_job_metrics m
             JOIN video_jobs j ON j.public_id = m.job_public_id
             ${filter} ORDER BY m.recorded_at DESC LIMIT ?`,
            params,
        );
        const rows = storedRows.filter(row => isVideoModel(row.model));
        if (!rows.length) {
            return { generated_at: nowSeconds(), filter: model || 'all', samples: 0, models: [] };
        }
        const ids = rows.map(row => row.job_public_id);
        const spans = await this.all<VideoJobSpanRow>(
            `SELECT job_public_id, source, name, segment_index, duration_seconds, metadata_json
             FROM video_job_spans WHERE job_public_id IN (${ids.map(() => '?').join(',')})`,
            ids,
        );
        const summaries = [...new Set(rows.map(row => row.model))].map(modelId => {
            const modelRows = rows.filter(row => row.model === modelId);
            const jobIds = new Set(modelRows.map(row => row.job_public_id));
            const modelSpans = spans.filter(span => jobIds.has(span.job_public_id));
            const phase = (source: VideoMetricSpan['source'], name: string) => average(
                modelSpans
                    .filter(span => span.source === source && span.name === name)
                    .map(span => span.duration_seconds),
            );
            const spanGroups = new Map<string, VideoJobSpanRow[]>();
            for (const span of modelSpans) {
                const key = `${span.source}\u0000${span.name}`;
                spanGroups.set(key, [...(spanGroups.get(key) || []), span]);
            }
            const bottlenecks = [...spanGroups.entries()]
                .map(([key, values]) => {
                    const [source, name] = key.split('\u0000');
                    return {
                        source,
                        name,
                        average_seconds: average(values.map(value => value.duration_seconds)),
                        samples: values.length,
                    };
                })
                .sort((a, b) => (b.average_seconds || 0) - (a.average_seconds || 0))
                .slice(0, 8);
            return {
                model: modelId,
                display_name: VIDEO_MODELS[modelId].displayName,
                samples: modelRows.length,
                total_seconds: {
                    average: average(modelRows.map(row => row.total_seconds)),
                    median: median(modelRows.map(row => row.total_seconds)),
                    p90: percentile(modelRows.map(row => row.total_seconds), 0.9),
                    p95: percentile(modelRows.map(row => row.total_seconds), 0.95),
                    minimum: Math.min(...modelRows.map(row => row.total_seconds)),
                    maximum: Math.max(...modelRows.map(row => row.total_seconds)),
                },
                output_duration_average: average(modelRows.map(row => row.output_duration_seconds)),
                seconds_per_output_second_average: average(modelRows.map(row => (
                    row.output_duration_seconds && row.output_duration_seconds > 0
                        ? row.total_seconds / row.output_duration_seconds
                        : null
                ))),
                segment_count_average: average(modelRows.map(row => row.segment_count)),
                phases: {
                    planning: phase('broker', 'frontier_planner'),
                    first_frame: phase('broker', 'frontier_keyframe'),
                    generator: phase('worker', 'generator_process'),
                    compression: phase('worker', 'delivery_compression'),
                    upload: phase('worker', 'result_upload'),
                    discord_delivery: phase('broker', 'discord_delivery'),
                },
                gpu: {
                    vram_peak_average_mb: average(modelRows.map(row => row.vram_peak_mb)),
                    vram_free_minimum_mb: minimum(modelRows.map(row => row.vram_free_min_mb)),
                    utilization_average_percent: average(modelRows.map(row => row.gpu_utilization_average)),
                    power_average_watts: average(modelRows.map(row => row.power_average_watts)),
                    temperature_peak_c: maximum(modelRows.map(row => row.temperature_peak_c)),
                },
                cold_starts: modelRows.filter(row => row.warm_model_before !== row.generator_model).length,
                variants: [...new Set(modelRows.map(row => row.variant_id || 'production-v1'))]
                    .map(variantId => {
                        const variantRows = modelRows.filter(
                            row => (row.variant_id || 'production-v1') === variantId,
                        );
                        return {
                            experiment_id: variantRows[0]?.experiment_id || null,
                            variant_id: variantId,
                            samples: variantRows.length,
                            median_seconds: median(variantRows.map(row => row.total_seconds)),
                            p90_seconds: percentile(variantRows.map(row => row.total_seconds), 0.9),
                            planner_fingerprint: variantRows[0]?.planner_fingerprint || null,
                            keyframe_strategy: variantRows[0]?.keyframe_strategy || null,
                        };
                    }),
                bottlenecks,
                latest_environment: {
                    gpu_name: modelRows[0].gpu_name,
                    driver_version: modelRows[0].driver_version,
                    worker_sha256: modelRows[0].worker_sha256,
                    generator_sha256: modelRows[0].generator_sha256,
                    python_version: modelRows[0].python_version,
                    comfy_aimdo_version: modelRows[0].comfy_aimdo_version,
                    planner_model: modelRows[0].planner_model,
                    keyframe_provider: modelRows[0].keyframe_provider,
                    keyframe_model: modelRows[0].keyframe_model,
                },
            };
        });
        return {
            generated_at: nowSeconds(),
            filter: model || 'all',
            samples: rows.length,
            models: summaries,
        };
    }

    private providerHooks(job: Pick<JobRow, 'public_id' | 'origin_bot_id' | 'requester_id' | 'channel_id' | 'guild_id' | 'model' | 'command_variant'>): VideoProviderHooks {
        const invocationId = randomUUID();
        return {
            personalPlan: planForOwner(config.god, job.requester_id),
            onUsage: async (usage: VideoProviderUsage) => {
                let cost = 0;
                let pricingStatus = usage.usageMissing ? 'usage_missing' : 'estimated';
                try { cost = videoUsageCost(usage); }
                catch { pricingStatus = 'unknown_price'; }
                if (pricingStatus !== 'estimated') console.warn(`[Video usage] ${pricingStatus}: ${usage.model}/${usage.stage}`);
                const eventId = [
                    job.public_id,
                    usage.stage,
                    usage.provider,
                    usage.model,
                    usage.attempt,
                ].join(':');
                const integer = (value: number | undefined) => Math.max(0, Math.round(Number(value) || 0));
                await this.run(
                    `INSERT OR IGNORE INTO video_usage_events(
                        event_id, job_public_id, origin_bot_id, user_id, channel_id, guild_id,
                        command, stage, attempt, outcome, provider, model, service_tier,
                        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                        images, web_searches, cost, created_at, pricing_status, pricing_date, raw_usage_json
                     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                    [
                        eventId,
                        job.public_id,
                        job.origin_bot_id,
                        job.requester_id,
                        job.channel_id,
                        job.guild_id,
                        job.command_variant || VIDEO_MODELS[job.model].command,
                        usage.stage,
                        Math.max(1, Math.round(usage.attempt)),
                        usage.outcome,
                        usage.provider,
                        usage.model,
                        usage.serviceTier || null,
                        integer(usage.inputTokens),
                        integer(usage.outputTokens),
                        integer(usage.cacheReadTokens),
                        integer(usage.cacheWriteTokens),
                        integer(usage.images),
                        integer(usage.webSearches),
                        cost, nowSeconds(), pricingStatus,
                        usage.pricingDate || new Date().toISOString().slice(0, 10),
                        usage.rawUsage ? JSON.stringify(usage.rawUsage) : null,
                    ],
                ).catch((error) => {
                    throw new VideoUsagePersistenceError(
                        `Could not persist provider usage for ${job.public_id}.`,
                        error,
                    );
                });
            },
            onAttempt: async (attempt: VideoProviderAttempt) => {
                await this.run(
                    `INSERT INTO video_provider_attempt_metrics(
                        job_public_id, stage, provider, model, attempt, outcome,
                        service_tier, duration_seconds, detail, recorded_at, invocation_id
                     ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                     ON CONFLICT(job_public_id, stage, provider, model, attempt, invocation_id) DO UPDATE SET
                        outcome = excluded.outcome,
                        service_tier = excluded.service_tier,
                        duration_seconds = excluded.duration_seconds,
                        detail = excluded.detail,
                        recorded_at = excluded.recorded_at`,
                    [
                        job.public_id,
                        attempt.stage,
                        attempt.provider,
                        attempt.model,
                        Math.max(1, Math.round(attempt.attempt)),
                        attempt.outcome,
                        attempt.serviceTier || null,
                        Math.max(0, attempt.durationSeconds),
                        attempt.detail ? sanitizeVideoWorkerText(attempt.detail, '', 1000) : null,
                        nowSeconds(), invocationId,
                    ],
                ).catch((error) => {
                    console.warn(`Could not persist provider attempt timing for ${job.public_id}`, error);
                    return { changes: 0, lastID: 0 };
                });
            },
        };
    }

    private optimization(job: JobRow): VideoOptimizationSelection | null {
        return job.optimization_json ? JSON.parse(job.optimization_json) : null;
    }

    private frontierOptions(job: JobRow, _criticalPath: boolean): VideoKeyframeOptions {
        const configured = configuredPrimaryVideoPlannerOptions(job.channel_id);
        // An uploaded song replaces the persona guidance at submission. A composed song keeps it
        // and adds the song rules, which override its voice and dialogue lead-in instructions.
        const song = job.source_audio_origin === 'recording' && job.recovery_json
            ? JSON.parse(job.recovery_json).song : null;
        const songGuidance = job.source_audio_origin && job.source_audio_seconds
            ? videoSourceAudioPlannerGuidance(parseVideoSourceAudioLyrics(job.source_audio_lyrics_json),
                job.source_audio_seconds, job.source_audio_origin, song ? {
                    title: song.recording?.title || song.source?.title,
                    artist: song.recording?.artist,
                } : undefined) : '';
        const plannerGuidance = [job.planner_guidance, songGuidance]
            .map(value => String(value || '').trim())
            .filter(Boolean)
            .join('\n');
        return {
            serviceTier: configuredVideoOpenAIServiceTier(),
            ...configured,
            ...this.optimization(job)?.options,
            ...(job.source_audio_seconds ? { truncateAutomaticDuration: false } : {}),
            ...(plannerGuidance ? { plannerGuidance } : {}),
            ...(job.requested_duration_seconds !== null ? {
                requestedDurationSeconds: job.requested_duration_seconds,
            } : {}),
            ...this.providerHooks(job),
        };
    }

    private keyframeStrategy(job: JobRow): 'serial-v1' | 'conditional-v2' | 'fast-gated-v3' {
        return configuredVideoKeyframeStrategy(job.channel_id);
    }

    private discardProvisionalKeyframe(publicId: string): void {
        const prefetch = this.provisionalKeyframePrefetch.get(publicId);
        if (!prefetch) return;
        this.provisionalKeyframePrefetch.delete(publicId);
        clearTimeout(prefetch.cleanupTimer);
        prefetch.controller.abort();
    }

    private scheduleProvisionalKeyframe(
        job: JobRow,
        keyframe: Record<string, unknown>,
        criticalPath: boolean,
    ): void {
        const candidateGenerator = this.options.keyframeCandidateGenerator
            || (this.options.keyframeGenerator ? null : generateFrontierVideoKeyframeCandidate);
        if (this.stopping || job.source_image_path || keyframe?.recommended !== true
            || this.keyframeStrategy(job) !== 'fast-gated-v3'
            || this.provisionalKeyframePrefetch.has(job.public_id)
            || !candidateGenerator) return;
        const plan = { keyframe };
        const directory = resolve(this.options.resultsDir, job.public_id);
        mkdirSync(directory, { recursive: true });
        const controller = new AbortController();
        const referencesRequested = countVideoKeyframeReferenceRequirements(plan);
        const referenceStarted = Date.now();
        const hooks = this.providerHooks(job);
        const references = (async (): Promise<ProvisionalKeyframeReferenceResult> => {
            let status: 'ok' | 'error' = 'ok';
            let resolved: VideoKeyframeReference[] = [];
            try {
                resolved = this.options.keyframeReferenceResolver
                    ? await this.options.keyframeReferenceResolver(plan, directory, hooks)
                    : await resolveVideoKeyframeReferences(plan, directory, undefined, undefined, hooks);
            } catch (error) {
                status = 'error';
                console.warn(
                    `Provisional first-frame reference retrieval failed for ${job.public_id}; continuing without references.`,
                    error,
                );
            }
            return {
                references: resolved,
                status,
                durationSeconds: (Date.now() - referenceStarted) / 1000,
            };
        })();
        const candidate = references.then(result => candidateGenerator(
            plan,
            result.references,
            {
                ...this.frontierOptions(job, criticalPath),
                ...configuredVideoKeyframeVariant(),
                geminiModel: VIDEO_KEYFRAME_FAST_LITE_MODEL,
                imageSize: '1K',
                abortSignal: controller.signal,
            },
        ));
        void candidate.catch(() => undefined);
        const cleanupTimer = setTimeout(
            () => this.discardProvisionalKeyframe(job.public_id),
            5 * 60 * 1000,
        );
        cleanupTimer.unref();
        this.provisionalKeyframePrefetch.set(job.public_id, {
            identity: keyframePlanIdentity(plan),
            controller,
            referencesRequested,
            references,
            candidate,
            cleanupTimer,
        });
    }

    private hasSegmentKeyframeContracts(plan: Record<string, any>): boolean {
        const targets = videoSegmentKeyframeTargetIndexes(plan);
        const contracts = Array.isArray(plan?.segment_keyframes) ? plan.segment_keyframes : [];
        return targets.length > 0 && targets.every(index => contracts.some((contract: any) =>
            Number(contract?.segment_index) === index
            && String(contract?.prompt || '').trim()
            && [
                'subject_orientation',
                'gaze_direction',
                'travel_direction',
                'camera_relation',
                'first_second_action',
            ].every(field => String(contract?.motion_contract?.[field] || '').trim())));
    }

    private scheduleSegmentKeyframeContracts(job: JobRow, plan: Record<string, any>): void {
        const contractPlanner = this.options.segmentContractPlanner
            || (this.options.frontierPlanner ? null : createVideoSegmentKeyframeContracts);
        if ((!job.source_image_path && plan?.keyframe?.recommended !== true)
            || !videoSegmentKeyframeTargetIndexes(plan).length
            || this.hasSegmentKeyframeContracts(plan)
            || this.segmentContractInFlight.has(job.public_id)
            || !contractPlanner) return;
        const started = Date.now();
        const generation = (async () => {
            let status: 'ok' | 'error' | 'skipped' = 'error';
            let contractCount = 0;
            try {
                const contracts = await contractPlanner(
                    job.prompt,
                    plan,
                    this.providerHooks(job),
                );
                contractCount = contracts.length;
                const current = await this.get<Pick<JobRow, 'planner_json' | 'status'>>(
                    'SELECT planner_json, status FROM video_jobs WHERE public_id = ?',
                    [job.public_id],
                );
                if (!current?.planner_json || !ACTIVE_VIDEO_STATUSES.includes(current.status)) {
                    status = 'skipped';
                    return;
                }
                const storedPlan = JSON.parse(current.planner_json);
                if (this.hasSegmentKeyframeContracts(storedPlan)) {
                    status = 'skipped';
                    return;
                }
                storedPlan.segment_keyframes = contracts;
                storedPlan._segment_keyframe_planner_model = VIDEO_SEGMENT_KEYFRAME_PLANNER_MODEL;
                plan.segment_keyframes = contracts;
                plan._segment_keyframe_planner_model = VIDEO_SEGMENT_KEYFRAME_PLANNER_MODEL;
                await this.run(
                    `UPDATE video_jobs SET planner_json = ?, updated_at = ?
                     WHERE public_id = ? AND status IN (${ACTIVE_SQL})`,
                    [JSON.stringify(storedPlan), nowSeconds(), job.public_id],
                );
                status = 'ok';
            } catch (error) {
                console.warn(
                    `Segment frame-zero planning failed for ${job.public_id}; using deterministic derivation.`,
                    error,
                );
            } finally {
                this.segmentContractInFlight.delete(job.public_id);
                try {
                    await this.recordMetricSpan(job.public_id, {
                        source: 'broker',
                        name: 'segment_keyframe_contracts',
                        duration_seconds: (Date.now() - started) / 1000,
                        metadata: { status, contracts: contractCount },
                    });
                } catch (error) {
                    console.warn(`Could not store segment frame-zero planning timing for ${job.public_id}`, error);
                }
            }
        })();
        this.segmentContractInFlight.set(job.public_id, generation);
        this.trackBackground(generation);
    }

    private async enrichedSegmentKeyframePlan(
        job: JobRow,
        fallback: Record<string, any>,
    ): Promise<Record<string, any>> {
        this.scheduleSegmentKeyframeContracts(job, fallback);
        await this.segmentContractInFlight.get(job.public_id);
        const current = await this.get<Pick<JobRow, 'planner_json'>>(
            'SELECT planner_json FROM video_jobs WHERE public_id = ?',
            [job.public_id],
        );
        if (!current?.planner_json) return fallback;
        try {
            return JSON.parse(current.planner_json);
        } catch {
            return fallback;
        }
    }

    private async ensurePlan(
        job: JobRow,
        criticalPath = false,
    ): Promise<{ plan: Record<string, any>; plannerModel: string }> {
        if (job.planner_json) {
            const plan = JSON.parse(job.planner_json);
            this.scheduleSegmentKeyframeContracts(job, plan);
            return {
                plan,
                plannerModel: job.planner_model || VIDEO_PLANNER_MODEL,
            };
        }
        const cachedRejection = cachedFrontierRejection(job.planner_model);
        if (cachedRejection) {
            throw new FrontierPlannerRejectedError(
                cachedRejection,
                `Frontier planner previously classified this request for local fallback (${cachedRejection}).`,
                parseStoredFrontierAnalysis(job.frontier_analysis_json),
            );
        }
        let planning = this.plannerInFlight.get(job.public_id);
        if (!planning) {
            planning = (async () => {
                const started = Date.now();
                let status: 'ok' | 'error' = 'error';
                try {
                    const sourceImages: VideoPlanSourceImage[] = [];
                    if (job.source_image_path && job.source_image_mime
                        && VIDEO_SOURCE_IMAGE_MIME_TYPES.includes(job.source_image_mime as any)
                        && existsSync(job.source_image_path)
                        && statSync(job.source_image_path).isFile()) {
                        sourceImages.push({
                            mimeType: job.source_image_mime as VideoPlanSourceImage['mimeType'],
                            data: readFileSync(job.source_image_path),
                        });
                    }
                    if (job.source_image_composition === 'local_qwen'
                        && job.source_image_composite_path
                        && job.source_image_composite_mime
                        && VIDEO_SOURCE_IMAGE_MIME_TYPES.includes(job.source_image_composite_mime as any)
                        && existsSync(job.source_image_composite_path)
                        && statSync(job.source_image_composite_path).isFile()) {
                        sourceImages.push({
                            mimeType: job.source_image_composite_mime as VideoPlanSourceImage['mimeType'],
                            data: readFileSync(job.source_image_composite_path),
                        });
                    }
                    const plannerOptions = this.frontierOptions(job, criticalPath);
                    plannerOptions.onProvisionalKeyframe = value => this.scheduleProvisionalKeyframe(
                        job,
                        value.keyframe,
                        criticalPath,
                    );
                    const plannerSourceImage = sourceImages.length > 1
                        ? sourceImages
                        : sourceImages[0];
                    const plan = await createVideoPlanWithMuseFallback(
                        job.prompt,
                        job.model,
                        job.requester_id,
                        plannerSourceImage,
                        plannerOptions,
                        this.options.frontierPlanner || createFrontierVideoPlan,
                    );
                    if (job.source_audio_seconds) pinVideoPlanToAudio(plan, job.source_audio_seconds, parseVideoSourceAudioLyrics(job.source_audio_lyrics_json));
                    const provisional = this.provisionalKeyframePrefetch.get(job.public_id);
                    if (provisional && provisional.identity !== keyframePlanIdentity(plan)) {
                        this.discardProvisionalKeyframe(job.public_id);
                    }
                    const plannerModel = typeof (plan as any)._planner_model === 'string'
                        ? (plan as any)._planner_model
                        : plannerOptions.plannerModel || VIDEO_PLANNER_MODEL;
                    const plannerFingerprint = typeof (plan as any)._planner_fingerprint === 'string'
                        ? (plan as any)._planner_fingerprint
                        : videoPlannerFingerprint(
                            plannerModel,
                            plannerOptions.analysisReasoningEffort,
                            plannerOptions.screenplayReasoningEffort,
                            plannerOptions.plannerGuidance,
                            plannerOptions.plannerStrategy,
                            plannerOptions.plannerPromptVariant,
                        );
                    const plannerMetrics = (plan as any).planner_metrics;
                    if (plannerMetrics && typeof plannerMetrics === 'object') {
                        for (const [name, seconds] of [
                            ['frontier_prompt_analysis', Number(plannerMetrics.prompt_analysis_seconds)],
                            ['frontier_screenplay', Number(plannerMetrics.screenplay_seconds)],
                            ['frontier_single_pass', Number(plannerMetrics.single_pass_seconds)],
                            ['frontier_single_pass_fallback', Number(plannerMetrics.single_pass_fallback_seconds)],
                        ] as const) {
                            if (Number.isFinite(seconds) && seconds >= 0) {
                                await this.recordMetricSpan(job.public_id, {
                                    source: 'broker',
                                    name,
                                    duration_seconds: seconds,
                                });
                            }
                        }
                    }
                    await this.run(
                        `UPDATE video_jobs SET planner_json = ?, planner_model = ?, planner_fingerprint = ?, updated_at = ?
                         WHERE public_id = ? AND status IN (${ACTIVE_SQL})`,
                        [JSON.stringify(plan), plannerModel, plannerFingerprint, nowSeconds(), job.public_id],
                    );
                    this.scheduleSegmentKeyframeContracts(job, plan);
                    status = 'ok';
                    return { plan, plannerModel };
                } catch (error) {
                    this.discardProvisionalKeyframe(job.public_id);
                    if (error instanceof FrontierPlannerRejectedError) {
                        const reasonCode = /^[a-z_]+$/.test(error.reasonCode)
                            ? error.reasonCode
                            : 'other';
                        const rejectionVariant = this.frontierOptions(job, criticalPath);
                        const rejectionStrategy = rejectionVariant.plannerStrategy || 'single-pass';
                        await this.run(
                            `UPDATE video_jobs SET planner_model = ?, planner_fingerprint = ?,
                                    frontier_analysis_json = ?, updated_at = ?
                             WHERE public_id = ? AND status IN (${ACTIVE_SQL})`,
                            [
                                `${FRONTIER_REJECTION_PREFIX}${reasonCode}`,
                                videoPlannerFingerprint(
                                    rejectionVariant.plannerModel || VIDEO_PLANNER_MODEL,
                                    rejectionVariant.analysisReasoningEffort,
                                    rejectionVariant.screenplayReasoningEffort,
                                    rejectionVariant.plannerGuidance || '',
                                    rejectionStrategy,
                                    rejectionVariant.plannerPromptVariant,
                                ),
                                // Keep the rejected run's dialogue contract; a retry hits the
                                // cached-rejection path and would otherwise plan locally blind.
                                error.promptAnalysis ? JSON.stringify(error.promptAnalysis) : null,
                                nowSeconds(),
                                job.public_id,
                            ],
                        );
                    }
                    throw error;
                } finally {
                    try {
                        await this.recordMetricSpan(job.public_id, {
                            source: 'broker',
                            name: 'frontier_planner',
                            duration_seconds: (Date.now() - started) / 1000,
                            metadata: { status },
                        });
                    } catch (error) {
                        console.warn(`Could not store planner timing for ${job.public_id}`, error);
                    }
                }
            })();
            this.plannerInFlight.set(job.public_id, planning);
        }
        try {
            return await planning;
        } finally {
            if (this.plannerInFlight.get(job.public_id) === planning) {
                this.plannerInFlight.delete(job.public_id);
            }
        }
    }

    private async ensureKeyframe(
        job: JobRow,
        plan: Record<string, any>,
        criticalPath = false,
    ): Promise<void> {
        const provisional = this.provisionalKeyframePrefetch.get(job.public_id);
        const provisionalMatches = Boolean(
            provisional
            && !job.source_image_path
            && plan?.keyframe?.recommended === true
            && !(job.keyframe_path && job.keyframe_mime)
            && provisional.identity === keyframePlanIdentity(plan),
        );
        if (provisional && !provisionalMatches) this.discardProvisionalKeyframe(job.public_id);
        if (job.source_image_path || plan?.keyframe?.recommended !== true
            || (job.keyframe_path && job.keyframe_mime)) return;
        let generation = this.keyframeInFlight.get(job.public_id);
        if (!generation) {
            const prefetch = provisionalMatches ? provisional : undefined;
            if (prefetch) {
                this.provisionalKeyframePrefetch.delete(job.public_id);
                clearTimeout(prefetch.cleanupTimer);
            }
            generation = (async () => {
                const started = Date.now();
                let status: 'ok' | 'error' | 'skipped' = 'error';
                try {
                    const directory = resolve(this.options.resultsDir, job.public_id);
                    mkdirSync(directory, { recursive: true });
                    const referenceStarted = Date.now();
                    let referenceResult: ProvisionalKeyframeReferenceResult;
                    if (prefetch) {
                        referenceResult = await prefetch.references;
                    } else {
                        let referenceStatus: 'ok' | 'error' = 'ok';
                        let references: VideoKeyframeReference[] = [];
                        try {
                            const hooks = this.providerHooks(job);
                            references = this.options.keyframeReferenceResolver
                                ? await this.options.keyframeReferenceResolver(plan, directory, hooks)
                                : await resolveVideoKeyframeReferences(
                                    plan,
                                    directory,
                                    undefined,
                                    undefined,
                                    hooks,
                                );
                        } catch (error) {
                            referenceStatus = 'error';
                            console.warn(`First-frame reference retrieval failed for ${job.public_id}; continuing without references.`, error);
                        }
                        referenceResult = {
                            references,
                            status: referenceStatus,
                            durationSeconds: (Date.now() - referenceStarted) / 1000,
                        };
                    }
                    try {
                        await this.recordMetricSpan(job.public_id, {
                            source: 'broker',
                            name: 'frontier_keyframe_references',
                            duration_seconds: referenceResult.durationSeconds,
                            metadata: {
                                status: referenceResult.status,
                                references_requested: prefetch?.referencesRequested
                                    ?? countVideoKeyframeReferenceRequirements(plan),
                                references_resolved: referenceResult.references.length,
                                prefetched: Boolean(prefetch),
                            },
                        });
                    } catch (error) {
                        console.warn(`Could not store first-frame reference timing for ${job.public_id}`, error);
                    }
                    const strategy = this.keyframeStrategy(job);
                    await this.run(
                        `UPDATE video_jobs SET keyframe_strategy = ?, updated_at = ?
                         WHERE public_id = ? AND status IN (${ACTIVE_SQL})`,
                        [strategy, nowSeconds(), job.public_id],
                    );
                    const result = await (this.options.keyframeGenerator || createFrontierVideoKeyframe)(
                        plan,
                        referenceResult.references,
                        {
                            ...this.frontierOptions(job, criticalPath),
                            ...configuredVideoKeyframeVariant(),
                            strategy,
                            initialCandidate: prefetch?.candidate,
                        },
                    );
                    if (!result.bytes.length || result.bytes.length > VIDEO_KEYFRAME_MAX_BYTES) {
                        throw new Error('Generated first frame is empty or too large.');
                    }
                    await this.providerHooks(job).onAttempt?.({
                        stage: 'keyframe_review_decision',
                        attempt: 1,
                        outcome: result.reviewStatus === 'unreviewed'
                            ? 'unreviewed'
                            : result.reviewStatus === 'best_effort' ? 'best_effort' : 'accepted',
                        provider: result.provider,
                        model: result.model,
                        serviceTier: requestedOpenAIServiceTier(
                            configuredVideoOpenAIServiceTier(),
                        ) || 'default',
                        durationSeconds: 0,
                    });
                    const current = await this.get<JobRow>(
                        'SELECT status FROM video_jobs WHERE public_id = ?',
                        [job.public_id],
                    );
                    if (!current || !ACTIVE_VIDEO_STATUSES.includes(current.status)) {
                        status = 'skipped';
                        return;
                    }
                    const extension = imageExtension(result.mimeType);
                    const temporary = join(directory, `keyframe.${extension}.part`);
                    const destination = join(directory, `keyframe.${extension}`);
                    rmSync(temporary, { force: true });
                    const stream = createWriteStream(temporary, { flags: 'wx' });
                    await new Promise<void>((resolvePromise, reject) => {
                        stream.once('finish', resolvePromise);
                        stream.once('error', reject);
                        stream.end(result.bytes);
                    });
                    rmSync(destination, { force: true });
                    renameSync(temporary, destination);
                    await this.run(
                        `UPDATE video_jobs SET keyframe_path = ?, keyframe_mime = ?,
                         keyframe_provider = ?, keyframe_model = ?, updated_at = ?
                         WHERE public_id = ? AND status IN (${ACTIVE_SQL})`,
                        [
                            destination,
                            result.mimeType,
                            result.provider,
                            result.model,
                            nowSeconds(),
                            job.public_id,
                        ],
                    );
                    status = 'ok';
                } finally {
                    try {
                        await this.recordMetricSpan(job.public_id, {
                            source: 'broker',
                            name: 'frontier_keyframe',
                            duration_seconds: (Date.now() - started) / 1000,
                            metadata: { status },
                        });
                    } catch (error) {
                        console.warn(`Could not store first-frame timing for ${job.public_id}`, error);
                    }
                }
            })();
            this.keyframeInFlight.set(job.public_id, generation);
        }
        try {
            await generation;
        } finally {
            if (this.keyframeInFlight.get(job.public_id) === generation) {
                this.keyframeInFlight.delete(job.public_id);
            }
        }
    }

    private segmentProviderHooks(job: JobRow, segmentIndex: number): VideoProviderHooks {
        const hooks = this.providerHooks(job);
        const stage = (value: string) => `segment_${segmentIndex}_${value}`;
        return {
            ...hooks,
            onAttempt: hooks.onAttempt
                ? attempt => hooks.onAttempt!({ ...attempt, stage: stage(attempt.stage) })
                : undefined,
            onUsage: hooks.onUsage
                ? usage => hooks.onUsage!({ ...usage, stage: stage(usage.stage) })
                : undefined,
        };
    }

    private async segmentIdentityReference(
        job: JobRow,
        plan: Record<string, any>,
        segmentIndex: number,
    ): Promise<VideoKeyframeReference | null> {
        const segments = Array.isArray(plan?.segments) ? plan.segments : [];
        if (!segments.length || !videoSegmentUsesFrameZeroIdentity(plan, segmentIndex)) return null;
        let current = job;
        if (!current.source_image_path && !current.keyframe_path && plan?.keyframe?.recommended === true) {
            await this.ensureKeyframe(current, plan, true);
            current = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [job.public_id]) || current;
        }
        const path = current.source_image_path || current.keyframe_path;
        const mimeType = current.source_image_path ? current.source_image_mime : current.keyframe_mime;
        if (!path || !mimeType || !existsSync(path)
            || !VIDEO_SOURCE_IMAGE_MIME_TYPES.includes(mimeType as any)) return null;
        return {
            label: 'Recurring cast identity from frame zero',
            kind: 'identity',
            visualFactsToPreserve: (
                'Use this frame as the sole authority for each recurring face. Preserve the exact '
                + 'eye aperture, eye shape and spacing, iris and pupil scale, nose and nostril shape, '
                + 'cheek volume and contour, lip proportions, jaw width, chin silhouette, body '
                + 'proportions, hairline, haircut height, top contour, outer hair silhouette, skin tone, '
                + 'and defining appearance; style is not anatomy. Use the target shot camera distance '
                + 'and composition while retaining these identity features.'
            ),
            bytes: readFileSync(path),
            mimeType: mimeType as VideoKeyframeReference['mimeType'],
            sourceUrl: current.source_image_path ? 'user-attachment' : 'generated-frame-zero',
            contextUrl: current.source_image_path ? 'user-attachment' : 'generated-frame-zero',
        };
    }

    private async ensureSegmentKeyframe(
        job: JobRow,
        plan: Record<string, any>,
        segmentIndex: number,
        aspectRatio: VideoKeyframeAspectRatio,
        criticalPath = true,
        origin: 'prefetch' | 'on_demand' = 'on_demand',
    ): Promise<void> {
        plan = await this.enrichedSegmentKeyframePlan(job, plan);
        const derivedPlan = derivedSegmentKeyframePlan(plan, segmentIndex);
        if (!derivedPlan) return;
        const character = videoCharacterForCommand(job.command_variant);
        if (character) derivedPlan.keyframe.prompt += ` ${videoCharacterPhotorealKeyframe(character)}`;
        const existing = await this.get<SegmentKeyframeRow>(
            'SELECT * FROM video_segment_keyframes WHERE job_public_id = ? AND segment_index = ?',
            [job.public_id, segmentIndex],
        );
        if (existing?.path && existsSync(existing.path)) return;
        if (existing) {
            await this.run(
                'DELETE FROM video_segment_keyframes WHERE job_public_id = ? AND segment_index = ?',
                [job.public_id, segmentIndex],
            );
        }
        const inflightKey = `${job.public_id}:${segmentIndex}`;
        let generation = this.segmentKeyframeInFlight.get(inflightKey);
        if (!generation) {
            generation = (async () => {
                const started = Date.now();
                const slotStarted = Date.now();
                let slotWaitSeconds = 0;
                let status: 'ok' | 'error' | 'skipped' = 'error';
                let releaseSlot: (() => void) | null = null;
                try {
                    releaseSlot = await this.acquireSegmentKeyframeSlot(inflightKey, origin);
                    slotWaitSeconds = (Date.now() - slotStarted) / 1000;
                    const currentBeforeGeneration = await this.get<Pick<JobRow, 'status'>>(
                        'SELECT status FROM video_jobs WHERE public_id = ?',
                        [job.public_id],
                    );
                    if (this.stopping || !currentBeforeGeneration
                        || !ACTIVE_VIDEO_STATUSES.includes(currentBeforeGeneration.status)) {
                        status = 'skipped';
                        return;
                    }
                    const identity = await this.segmentIdentityReference(job, plan, segmentIndex);
                    const hooks = this.segmentProviderHooks(job, segmentIndex);
                    const result = await (this.options.keyframeGenerator || createFrontierVideoKeyframe)(
                        derivedPlan,
                        identity ? [identity] : [],
                        {
                            serviceTier: configuredVideoOpenAIServiceTier(),
                            ...this.frontierOptions(job, false),
                            ...hooks,
                            ...configuredVideoKeyframeVariant(),
                            strategy: this.keyframeStrategy(job),
                            aspectRatio,
                        },
                    );
                    if (!result.bytes.length || result.bytes.length > VIDEO_KEYFRAME_MAX_BYTES) {
                        throw new Error('Generated segment frame is empty or too large.');
                    }
                    await hooks.onAttempt?.({
                        stage: 'keyframe_review_decision',
                        attempt: 1,
                        outcome: result.reviewStatus === 'unreviewed'
                            ? 'unreviewed'
                            : result.reviewStatus === 'best_effort' ? 'best_effort' : 'accepted',
                        provider: result.provider,
                        model: result.model,
                        serviceTier: requestedOpenAIServiceTier(
                            configuredVideoOpenAIServiceTier(),
                        ) || 'default',
                        durationSeconds: 0,
                    });
                    const currentAfterGeneration = await this.get<JobRow>(
                        'SELECT status FROM video_jobs WHERE public_id = ?',
                        [job.public_id],
                    );
                    if (!currentAfterGeneration || !ACTIVE_VIDEO_STATUSES.includes(currentAfterGeneration.status)) {
                        status = 'skipped';
                        return;
                    }
                    const directory = resolve(this.options.resultsDir, job.public_id);
                    mkdirSync(directory, { recursive: true });
                    const extension = imageExtension(result.mimeType);
                    const temporary = join(directory, `segment-${segmentIndex}-keyframe.${extension}.part`);
                    const destination = join(directory, `segment-${segmentIndex}-keyframe.${extension}`);
                    rmSync(temporary, { force: true });
                    const stream = createWriteStream(temporary, { flags: 'wx' });
                    await new Promise<void>((resolvePromise, reject) => {
                        stream.once('finish', resolvePromise);
                        stream.once('error', reject);
                        stream.end(result.bytes);
                    });
                    rmSync(destination, { force: true });
                    renameSync(temporary, destination);
                    await this.run(
                        `INSERT INTO video_segment_keyframes(
                            job_public_id, segment_index, path, mime_type, provider, model, created_at
                         ) VALUES(?, ?, ?, ?, ?, ?, ?)
                         ON CONFLICT(job_public_id, segment_index) DO UPDATE SET
                            path = excluded.path, mime_type = excluded.mime_type,
                            provider = excluded.provider, model = excluded.model,
                            created_at = excluded.created_at`,
                        [
                            job.public_id,
                            segmentIndex,
                            destination,
                            result.mimeType,
                            result.provider,
                            result.model,
                            nowSeconds(),
                        ],
                    );
                    status = 'ok';
                } finally {
                    releaseSlot?.();
                    try {
                        await this.recordMetricSpan(job.public_id, {
                            source: 'broker',
                            name: 'segment_keyframe_slot_wait',
                            segment_index: segmentIndex,
                            duration_seconds: slotWaitSeconds,
                            metadata: { status, origin },
                        });
                        await this.recordMetricSpan(job.public_id, {
                            source: 'broker',
                            name: 'frontier_segment_keyframe',
                            segment_index: segmentIndex,
                            duration_seconds: (Date.now() - started) / 1000,
                            metadata: { status, origin },
                        });
                    } catch (error) {
                        console.warn(`Could not store segment-frame timing for ${job.public_id}`, error);
                    }
                }
            })();
            this.segmentKeyframeInFlight.set(inflightKey, generation);
        } else if (origin === 'on_demand') {
            this.promoteSegmentKeyframeSlot(inflightKey);
        }
        try {
            await generation;
        } finally {
            if (this.segmentKeyframeInFlight.get(inflightKey) === generation) {
                this.segmentKeyframeInFlight.delete(inflightKey);
            }
        }
    }

    private async ensureQueuedSegmentKeyframes(
        job: JobRow,
        plan: Record<string, any>,
        criticalPath: boolean,
    ): Promise<void> {
        // Generated primary frames are always 16:9. User attachments can have
        // arbitrary aspect ratios, so those remain a worker-side preparation
        // where the decoded dimensions are already known.
        if (!job.keyframe_path || job.source_image_path || !existsSync(job.keyframe_path)) return;
        const indexes = (Array.isArray(plan?.segments) ? plan.segments : [])
            .map((_segment: unknown, index: number) => index + 1)
            .filter((index: number) => index > 1 && derivedSegmentKeyframePlan(plan, index));
        let cursor = 0;
        const worker = async () => {
            while (cursor < indexes.length) {
                const index = indexes[cursor++];
                const current = await this.get<Pick<JobRow, 'status'>>(
                    'SELECT status FROM video_jobs WHERE public_id = ?',
                    [job.public_id],
                );
                if (this.stopping || !current || !ACTIVE_VIDEO_STATUSES.includes(current.status)) return;
                await this.ensureSegmentKeyframe(job, plan, index, '16:9', criticalPath, 'prefetch');
            }
        };
        await Promise.allSettled(Array.from({ length: Math.min(2, indexes.length) }, () => worker()));
    }

    private preparationComplete(job: JobRow): boolean {
        if (this.options.recoveryEnabled) {
            const state = job.recovery_json ? JSON.parse(job.recovery_json) : {};
            return Boolean(state.prepared || state.local_plan || state.song);
        }
        if (cachedFrontierRejection(job.planner_model)) return true;
        if (!job.planner_json || !job.estimate_ready) return false;
        if (job.source_image_path || (job.keyframe_path && job.keyframe_mime)) return true;
        try {
            return JSON.parse(job.planner_json)?.keyframe?.recommended !== true;
        } catch {
            return false;
        }
    }

    private schedulePreparation(publicId: string, criticalPath: boolean): void {
        if (!this.options.preplanQueuedJobs
            || this.preparationQueued.has(publicId) || this.preparationAttempted.has(publicId)
            || this.preparationQueued.size >= 1) return;
        this.preparationQueued.add(publicId);
        const task = (async () => {
            try {
                const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [publicId]);
                if (!job || job.status !== 'queued') return;
                if (this.options.recoveryEnabled) {
                    const state = await this.prepareRecoveryJob(job, criticalPath);
                    if (state.prepared) await this.storePlanEstimate(job, state.prepared.plan);
                    return;
                }
                const { plan } = await this.ensurePlan(job, criticalPath);
                await this.storePlanEstimate(job, plan);
                const refreshed = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [publicId]);
                if (!refreshed || refreshed.status !== 'queued') return;
                await this.ensureKeyframe(refreshed, plan, criticalPath);
                const withKeyframe = await this.get<JobRow>(
                    'SELECT * FROM video_jobs WHERE public_id = ?',
                    [publicId],
                );
                if (withKeyframe?.status === 'queued') {
                    const segmentPrefetch = this.ensureQueuedSegmentKeyframes(
                        withKeyframe,
                        plan,
                        criticalPath,
                    );
                    // On an idle worker, dispatch as soon as the screenplay and
                    // primary frame are ready. Later cut frames then overlap GPU
                    // startup and segment one instead of delaying the lease.
                    if (criticalPath) await this.dispatchNext();
                    await segmentPrefetch;
                }
            } catch (error) {
                if (error instanceof FrontierPlannerRejectedError) {
                    console.log(
                        `Frontier planner routed ${publicId} to the local planner (${error.reasonCode}).`,
                    );
                } else {
                    console.warn(`Queued video preparation failed for ${publicId}; the worker will retry on demand.`, error);
                }
            } finally {
                this.preparationQueued.delete(publicId);
                const current = await this.get<{ status: VideoJobStatus }>(
                    'SELECT status FROM video_jobs WHERE public_id = ?',
                    [publicId],
                );
                if (current?.status === 'queued') this.preparationAttempted.add(publicId);
                else this.preparationAttempted.delete(publicId);
                await this.dispatchNext();
                await this.scheduleNextQueuedPreparation();
            }
        })();
        this.trackBackground(task);
    }

    private async scheduleNextQueuedPreparation(): Promise<void> {
        if (!this.options.preplanQueuedJobs || !this.worker?.currentJob || this.preparationQueued.size >= 1) return;
        const placeholders = this.worker.capabilities.map(() => '?').join(',');
        if (!placeholders) return;
        const candidates = await this.all<JobRow>(
            `SELECT * FROM video_jobs WHERE status = 'queued' AND model IN (${placeholders})
             AND COALESCE(recovery_next_at, 0) <= CAST(strftime('%s', 'now') AS INTEGER)
             AND (source_audio_path IS NULL OR ${this.worker.sourceAudioVersion >= 1 ? 1 : 0} = 1)
             AND (source_video_path IS NULL OR (source_video_seconds BETWEEN ${VIDEO_EDIT_LEGACY_MIN_SECONDS} AND ${VIDEO_EDIT_SINGLE_PASS_MAX_SECONDS} AND ${this.worker.videoEditVersion >= 1 ? 1 : 0} = 1)
                  OR ${this.worker.videoEditVersion >= 2 ? 1 : 0} = 1)
             AND (source_video_path IS NULL OR source_image_path IS NOT NULL OR ${this.worker.videoEditVersion >= 3 ? 1 : 0} = 1)
             AND (COALESCE(video_edit_mode, 'replace') <> 'add' OR ${this.worker.videoEditVersion >= 4 ? 1 : 0} = 1)
             AND (source_video_path IS NULL OR COALESCE(video_edit_mode, 'replace') = 'add' OR ${this.worker.videoEditVersion >= 8 ? 1 : 0} = 1)
             ORDER BY id ASC LIMIT 2`,
            this.worker.capabilities,
        );
        if (!candidates.length) return;
        let row = candidates[0];
        if (candidates.length > 1 && this.worker.warmModel
            && VIDEO_MODELS[row.model].generatorModel !== this.worker.warmModel
            && row.affinity_bypasses < 1
            && VIDEO_MODELS[candidates[1].model].generatorModel === this.worker.warmModel) {
            row = candidates[1];
        }
        if (!row.source_video_path && !this.preparationComplete(row)) this.schedulePreparation(row.public_id, false);
    }

    private async cancelJob(id: string, requesterId: string, isAdmin: boolean): Promise<any> {
        const matches = await this.all<JobRow>(
            'SELECT * FROM video_jobs WHERE public_id LIKE ? ORDER BY id DESC LIMIT 2',
            [`${id}%`],
        );
        if (!matches.length) return { ok: false, error: 'Unknown video job.' };
        if (matches.length > 1) return { ok: false, error: 'That video job prefix is ambiguous.' };
        const row = matches[0];
        const publicId = row.public_id;
        if (!isAdmin && row.requester_id !== requesterId) {
            return { ok: false, error: 'That is not your video job.' };
        }
        if (['delivered', 'failed', 'cancelled'].includes(row.status)) {
            return { ok: false, error: `Job is already ${row.status}.` };
        }
        if (row.status === 'queued' || row.status === 'ready') {
            await this.run(
                `UPDATE video_jobs SET status = 'cancelled', error = 'Cancelled by request',
                 completed_at = ?, updated_at = ? WHERE public_id = ?`,
                [nowSeconds(), nowSeconds(), publicId],
            );
            return { ok: true };
        }
        await this.run(
            `UPDATE video_jobs SET status = 'cancelling', updated_at = ? WHERE public_id = ?`,
            [nowSeconds(), publicId],
        );
        this.sendWorker({ type: 'cancel', job_id: publicId, reason: 'user' });
        return { ok: true };
    }

    private async brokerState(): Promise<any> {
        const control = await this.control();
        const queued = await this.get<{ count: number }>(
            `SELECT COUNT(*) AS count FROM video_jobs WHERE status = 'queued'`,
        );
        const active = await this.get<{ count: number }>(
            `SELECT COUNT(*) AS count FROM video_jobs
             WHERE status IN (${ACTIVE_SQL}) AND status != 'queued'`,
        );
        return {
            worker_online: Boolean(this.worker),
            worker_busy: Boolean(this.worker?.currentJob),
            worker_id: this.worker?.id || null,
            current_job: this.worker?.currentJob || null,
            paused_until: control.paused_until,
            dispatch_paused: control.dispatch_paused
                || Boolean(this.worker && schedulerPausesDispatch(this.worker.scheduler)),
            scheduler: this.worker?.scheduler || null,
            queued: queued?.count || 0,
            active_jobs: active?.count || 0,
            preparation_busy: this.plannerInFlight.size > 0 || this.keyframeInFlight.size > 0
                || this.preparationQueued.size > 0,
        };
    }

    private async views(rows: JobRow[]): Promise<VideoJobView[]> {
        if (rows.length === 0) return [];
        rows = rows.map(row => ({ ...row, ...recoveryVideoProgress(row) }));
        const allActive = (await this.all<JobRow>(
            `SELECT * FROM video_jobs WHERE status IN (${ACTIVE_SQL})
             ORDER BY CASE WHEN status = 'queued' THEN 1 ELSE 0 END, id ASC`,
        )).map(row => ({ ...row, ...recoveryVideoProgress(row) }));
        const control = await this.control();
        const online = Boolean(this.worker);
        const busy = Boolean(this.worker?.currentJob);
        const now = nowSeconds();
        // Keep a deliberately rough projection available before planning and GPU
        // admission. Runtime history gives every job a usable initial estimate;
        // later plan-aware estimates and actual GPU admission refine the same
        // timeline. Pauses with a known end anchor the projection there. An
        // offline worker, a dispatch drain, or unrelated gpuq work can move it
        // later. An explicit GPU block has no known end, so it invalidates the
        // projected timeline for that job and every job waiting behind it.
        let cursor = Math.max(now, control.paused_until || now);
        let admissionBlocked = false;
        const projections = new Map<string, { position: number | null; start: number | null; finish: number | null }>();
        let pipelinePosition = 0;
        for (const row of allActive) {
            pipelinePosition += 1;
            if (row.status !== 'queued' && row.gpu_queue_position) {
                pipelinePosition = Math.max(pipelinePosition, row.gpu_queue_position);
            }
            if ((row.gpu_queue_state === 'queued' || row.gpu_queue_state === 'submitting')
                && row.gpu_queue_block_reason) admissionBlocked = true;
            if (admissionBlocked) {
                projections.set(row.public_id, {
                    position: row.status === 'queued' ? pipelinePosition : null,
                    start: null,
                    finish: null,
                });
                continue;
            }
            const expectedRuntime = Math.max(
                1,
                Math.round((row.estimate_low_seconds + row.estimate_high_seconds) / 2),
            );
            if (row.status === 'queued') {
                const start = cursor;
                cursor += expectedRuntime;
                projections.set(row.public_id, { position: pipelinePosition, start, finish: cursor });
            } else {
                const admitted = row.gpu_queue_state === 'admitted' || Boolean(row.gpu_admitted_at);
                const estimatedAdmission = row.gpu_estimated_admission_low_at
                    && row.gpu_estimated_admission_high_at
                    ? Math.round((row.gpu_estimated_admission_low_at + row.gpu_estimated_admission_high_at) / 2)
                    : row.gpu_estimated_admission_high_at || row.gpu_estimated_admission_low_at;
                const start = admitted
                    ? row.gpu_admitted_at || row.started_at || now
                    : Math.max(cursor, estimatedAdmission || cursor);
                const finish = admitted
                    ? projectedVideoFinishAt({
                        now,
                        startedAt: start,
                        expectedRuntime,
                        progress: row.progress,
                        progressScope: row.progress_scope,
                    })
                    : Math.max(now + 30, start + expectedRuntime);
                cursor = Math.max(cursor, finish);
                projections.set(row.public_id, { position: null, start, finish });
            }
        }
        return rows.map(row => {
            const projection = projections.get(row.public_id) || { position: null, start: null, finish: null };
            return {
                id: row.public_id,
                model: row.model,
                prompt: row.prompt,
                requested_duration_seconds: row.requested_duration_seconds,
                delivery_limit_bytes: row.delivery_limit_bytes,
                output_format: row.output_format || 'mp4',
                prompt_tease: row.prompt_tease,
                planned_intent: plannedIntent(row),
                generation_notice: generationNotice(row),
                command_variant: row.command_variant,
                // Older jobs still identify full-video edits and the built-in portrait.
                source_kind: row.source_kind || (row.source_video_path ? 'video_edit'
                    : row.source_mode === 'preset' ? 'preset' : null),
                delivery_message_id: row.delivery_message_id || null,
                delivery_revision: row.delivery_revision || 0,
                delivered_revision: row.delivered_revision || 0,
                requester_id: row.requester_id,
                origin_bot_id: row.origin_bot_id,
                channel_id: row.channel_id,
                guild_id: row.guild_id,
                command_message_id: row.command_message_id,
                status_message_id: row.status_message_id,
                status: row.status,
                queue_position: projection.position,
                estimate_low_seconds: row.estimate_low_seconds,
                estimate_high_seconds: row.estimate_high_seconds,
                estimate_ready: Boolean(row.estimate_ready),
                initial_estimate_low_seconds: row.initial_estimate_low_seconds,
                initial_estimate_high_seconds: row.initial_estimate_high_seconds,
                initial_estimate_recorded_at: row.initial_estimate_recorded_at,
                expected_start_at: projection.start,
                expected_finish_at: projection.finish,
                stage: row.stage,
                progress: row.progress,
                progress_scope: row.progress_scope,
                segment_index: row.segment_index,
                segment_count: row.segment_count,
                segment_progress: row.segment_progress,
                error: row.error,
                result_path: row.result_path,
                result_bytes: row.result_bytes,
                has_source_audio: Boolean(row.source_audio_path),
                composed_song: row.source_audio_origin === 'composed' && Boolean(row.source_audio_path),
                composed_score: row.source_audio_origin === 'composed' && Boolean(row.source_audio_path)
                    && Boolean(parseVideoSourceAudioLyrics(row.source_audio_lyrics_json)?.score),
                source_audio_seconds: row.source_audio_seconds,
                source_excerpt: row.source_excerpt_json ? JSON.parse(row.source_excerpt_json) : null,
                has_source_video: Boolean(row.source_video_path),
                source_video_seconds: row.source_video_seconds,
                video_edit_target: row.video_edit_target,
                has_source_image: Boolean(row.source_image_path),
                source_image_count: storedReferences(row)?.count,
                source_image_composition: row.source_image_composition || null,
                created_at: row.created_at,
                updated_at: row.updated_at,
                started_at: row.started_at,
                completed_at: row.completed_at,
                runtime_seconds: row.runtime_seconds,
                render_seconds: row.render_seconds,
                delivered_at: row.delivered_at,
                worker_online: online,
                worker_busy: busy,
                paused_until: control.paused_until,
                dispatch_paused: control.dispatch_paused
                    || Boolean(this.worker && schedulerPausesDispatch(this.worker.scheduler)),
                gpu_queue_state: row.gpu_queue_state,
                gpu_queue_submitted_at: row.gpu_queue_submitted_at,
                gpu_admitted_at: row.gpu_admitted_at,
                gpu_queue_wait_seconds: row.gpu_queue_wait_seconds,
                gpu_queue_position: row.gpu_queue_position,
                gpu_queue_jobs_ahead: row.gpu_queue_jobs_ahead,
                gpu_estimated_admission_low_at: row.gpu_estimated_admission_low_at,
                gpu_estimated_admission_high_at: row.gpu_estimated_admission_high_at,
                gpu_queue_block_reason: row.gpu_queue_block_reason,
                gpu_queue_block_detail: row.gpu_queue_block_detail,
            };
        });
    }

    private acceptWorker(socket: WebSocket): void {
        let initialized = false;
        let messageChain: Promise<void> = Promise.resolve();
        const helloTimeout = setTimeout(() => socket.close(1008, 'hello timeout'), 10000);
        socket.on('message', raw => {
            messageChain = messageChain.then(async () => {
                let message: any;
                try {
                    message = JSON.parse(raw.toString());
                } catch {
                    socket.close(1007, 'invalid JSON');
                    return;
                }
                if (!initialized) {
                    if (message.type !== 'hello') {
                        socket.close(1008, 'hello required');
                        return;
                    }
                    const hello = message as VideoWorkerHello;
                    if (hello.protocol !== VIDEO_PROTOCOL_VERSION || !hello.worker_id
                        || !Array.isArray(hello.capabilities)
                        || hello.capabilities.some(model => !isVideoModel(model))) {
                        socket.close(1008, 'incompatible worker');
                        return;
                    }
                    clearTimeout(helloTimeout);
                    if (this.worker && this.worker.socket !== socket) {
                        this.worker.socket.close(1012, 'replaced by worker reconnect');
                    }
                    this.worker = {
                        socket,
                        id: hello.worker_id,
                        capabilities: hello.capabilities,
                        recoveryVersion: Number(hello.recovery_version) || 0,
                        sourceAudioVersion: Number(hello.source_audio_version) || 0,
                        songComposeVersion: Number(hello.song_compose_version) || 0,
                        songDownloadVersion: Number(hello.song_download_version) || 0,
                        sourceVideoDownloadVersion: Number(hello.source_video_download_version) || 0,
                        videoEditVersion: Number(hello.video_edit_version) || 0,
                        lastHeartbeat: Date.now(),
                        currentJob: hello.current_job,
                        ready: !hello.current_job,
                        warmModel: generatorModel(hello.warm_model),
                        leaseId: hello.current_lease || null,
                        scheduler: workerScheduler(hello.scheduler),
                        startupReadyPending: !hello.current_job,
                        imageModels: Array.isArray(hello.image_models)
                            ? hello.image_models.filter(isQwenImageModel) : [],
                        currentImageJob: null,
                    };
                    initialized = true;
                    const reconciliation = await this.reconcileWorker(hello);
                    const imageCancel = await this.reconcileImageJob(hello);
                    this.sendWorker({
                        type: 'hello_ack',
                        protocol: VIDEO_PROTOCOL_VERSION,
                        state: await this.brokerState(),
                        resume_current_job: reconciliation.resumeCurrentJob,
                    });
                    if (reconciliation.cancel) this.sendWorker(reconciliation.cancel);
                    if (imageCancel) this.sendWorker(imageCancel);
                    await this.synchronizeSchedulerGaming(null);
                    const control = await this.control();
                    if (!hello.current_job && !this.worker.currentImageJob) {
                        if (control.paused_until) {
                            this.sendWorker({ type: 'unload', reason: 'pause' });
                            this.worker.warmModel = null;
                        } else if (control.gpuq_gaming_requested === null) {
                            await this.dispatchNext();
                        }
                    }
                    this.sendPendingGpuqControl(control);
                    return;
                }
                await this.handleWorkerMessage(message);
            }).catch(error => {
                console.error('Worker message failure', error);
                socket.close(1011, 'worker message failure');
            });
        });
        socket.on('close', () => {
            clearTimeout(helloTimeout);
            if (!this.stopping && this.worker?.socket === socket) {
                this.trackBackground(this.markWorkerOffline());
            }
        });
        socket.on('error', error => console.error('Video worker socket error', error));
    }

    /** Adopt the worker's in-flight image job if its lease still holds; requeue every other running one. */
    private async reconcileImageJob(hello: VideoWorkerHello): Promise<{ type: 'image_cancel'; job_id: string } | null> {
        const claimed = hello.current_image_job;
        let cancel: { type: 'image_cancel'; job_id: string } | null = null;
        if (claimed?.id && this.worker) {
            const row = await this.get<ImageJobRow>('SELECT * FROM image_jobs WHERE public_id = ?', [claimed.id]);
            if (row?.status === 'running' && row.lease_token === claimed.lease_id) {
                this.worker.currentImageJob = { id: row.public_id, leaseId: claimed.lease_id };
                this.worker.ready = false;
                this.worker.startupReadyPending = false;
            } else {
                cancel = { type: 'image_cancel', job_id: claimed.id };
            }
        }
        const orphaned = await this.all<ImageJobRow>(
            `SELECT * FROM image_jobs WHERE status = 'running' AND public_id != ?`,
            [this.worker?.currentImageJob?.id || ''],
        );
        for (const row of orphaned) {
            await this.releaseImageJob(row.public_id, row.lease_token, 'The desktop worker restarted during generation.', true);
        }
        return cancel;
    }

    private async reconcileWorker(hello: VideoWorkerHello): Promise<{
        resumeCurrentJob: boolean;
        cancel?: { type: 'cancel'; job_id: string; reason: 'pause' | 'user' | 'release' | 'orphan' };
    }> {
        if (hello.estimates) {
            for (const [model, estimate] of Object.entries(hello.estimates)) {
                if (!isVideoModel(model) || !estimate) continue;
                await this.run(
                    `UPDATE video_jobs SET estimate_low_seconds = ?, estimate_high_seconds = ?, updated_at = ?
                     WHERE status = 'queued' AND model = ? AND estimate_ready = 0 AND source_video_seconds IS NULL`,
                    [Math.max(1, estimate.low), Math.max(1, estimate.high), nowSeconds(), model],
                );
            }
        }
        if (hello.current_job) {
            const row = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [hello.current_job]);
            const leaseMatches = Boolean(row)
                && (row!.lease_token
                    ? row!.lease_token === hello.current_lease
                    : !hello.current_lease);
            if (row && ACTIVE_VIDEO_STATUSES.includes(row.status) && leaseMatches) {
                if (row.status === 'pausing' || row.status === 'cancelling') {
                    return {
                        resumeCurrentJob: false,
                        cancel: {
                            type: 'cancel',
                            job_id: hello.current_job,
                            reason: row.status === 'pausing' ? 'pause' : 'user',
                        },
                    };
                }
                await this.run(
                    `UPDATE video_jobs SET status = 'running', worker_id = ?, lease_expires_at = ?, updated_at = ?
                     WHERE public_id = ?`,
                    [hello.worker_id, nowSeconds() + 60, nowSeconds(), hello.current_job],
                );
                return { resumeCurrentJob: true };
            }
            if (row && ACTIVE_VIDEO_STATUSES.includes(row.status)
                && row.worker_id === hello.worker_id) {
                await this.run(
                    `UPDATE video_jobs SET status = 'queued', stage = 'Resuming with a fresh worker lease',
                     progress = NULL, progress_scope = NULL, segment_index = NULL,
                     segment_count = NULL, segment_progress = NULL,
                     worker_id = NULL, lease_expires_at = NULL, lease_token = NULL,
                     gpu_queue_state = NULL, gpu_queue_submitted_at = NULL,
                     gpu_admitted_at = NULL, gpu_queue_wait_seconds = NULL,
                     gpu_queue_position = NULL, gpu_queue_jobs_ahead = NULL,
                     gpu_estimated_admission_low_at = NULL,
                     gpu_estimated_admission_high_at = NULL,
                     gpu_queue_block_reason = NULL, gpu_queue_block_detail = NULL, updated_at = ?
                     WHERE public_id = ? AND worker_id = ? AND lease_token = ?
                     AND status IN (${ACTIVE_SQL})`,
                    [
                        nowSeconds(),
                        hello.current_job,
                        hello.worker_id,
                        row.lease_token,
                    ],
                );
            }
            return {
                resumeCurrentJob: false,
                cancel: {
                    type: 'cancel',
                    job_id: hello.current_job,
                    reason: row ? 'release' : 'orphan',
                },
            };
        }
        const disconnected = await this.get<JobRow>(
            `SELECT * FROM video_jobs WHERE status = 'running_disconnected' ORDER BY id ASC LIMIT 1`,
        );
        if (disconnected) {
            await this.run(
                `UPDATE video_jobs SET status = 'queued', stage = 'Resuming after reconnect',
                 progress = NULL, progress_scope = NULL, segment_index = NULL,
                 segment_count = NULL, segment_progress = NULL,
                 worker_id = NULL, lease_expires_at = NULL, gpu_queue_state = NULL,
                 gpu_queue_submitted_at = NULL, gpu_admitted_at = NULL, gpu_queue_wait_seconds = NULL,
                 gpu_queue_position = NULL, gpu_queue_jobs_ahead = NULL,
                 gpu_estimated_admission_low_at = NULL, gpu_estimated_admission_high_at = NULL,
                 gpu_queue_block_reason = NULL, gpu_queue_block_detail = NULL,
                 updated_at = ? WHERE public_id = ?`,
                [nowSeconds(), disconnected.public_id],
            );
        }
        return { resumeCurrentJob: false };
    }

    private async updateRecoveryProgress(message: any): Promise<boolean> {
        const row = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id=?', [message.job_id]);
        const progress = row && recoveryVideoProgress(row, message);
        if (!progress) return false;
        await this.run(`UPDATE video_jobs SET
            status=CASE WHEN ? AND status IN ('leased', 'planning', 'running_disconnected')
                THEN 'running' ELSE status END,
            stage=COALESCE(?, stage), progress=?, progress_scope='job',
            segment_index=?, segment_count=?, segment_progress=?, lease_expires_at=?, updated_at=?
            WHERE public_id=?`, [message.type === 'event' ? 1 : 0,
            message.stage === undefined ? null : sanitizeVideoWorkerText(message.stage, 'Generating'),
            progress.progress, progress.segment_index, progress.segment_count, progress.segment_progress,
            nowSeconds() + 60, nowSeconds(), message.job_id]);
        return true;
    }

    private async handleWorkerMessage(message: any): Promise<void> {
        if (!this.worker) return;
        this.worker.lastHeartbeat = Date.now();
        if (message.type === 'heartbeat') {
            if (message.scheduler !== undefined) {
                const previousScheduler = this.worker.scheduler;
                this.worker.scheduler = workerScheduler(message.scheduler);
                await this.synchronizeSchedulerGaming(previousScheduler);
            }
            if (message.job_id && message.job_id === this.worker.currentJob
                && !(await this.updateRecoveryProgress(message))) {
                const workerProgress = workerProgressFields(message);
                await this.run(
                    `UPDATE video_jobs SET lease_expires_at = ?, stage = COALESCE(?, stage),
                     progress = CASE WHEN ? = 'job' AND progress_scope = 'job'
                        THEN MAX(COALESCE(progress, 0), COALESCE(?, progress, 0))
                        ELSE COALESCE(?, progress) END,
                     progress_scope = COALESCE(?, progress_scope),
                     segment_index = COALESCE(?, segment_index),
                     segment_count = COALESCE(?, segment_count),
                     segment_progress = COALESCE(?, segment_progress),
                     updated_at = ? WHERE public_id = ?`,
                    [
                        nowSeconds() + 60,
                        message.stage === undefined
                            ? null
                            : sanitizeVideoWorkerText(message.stage, 'Generating'),
                        workerProgress.scope,
                        workerProgress.progress,
                        workerProgress.progress,
                        workerProgress.scope,
                        workerProgress.segmentIndex,
                        workerProgress.segmentCount,
                        workerProgress.segmentProgress,
                        nowSeconds(),
                        message.job_id,
                    ],
                );
            }
            if (!this.worker.currentJob && !this.worker.currentImageJob && this.worker.ready
                && schedulerAcceptsReservations(this.worker.scheduler)) {
                await this.dispatchNext();
            }
            return;
        }
        if (message.type === 'ready') {
            if (message.warm_model === null || message.warm_model !== undefined) {
                this.worker.warmModel = generatorModel(message.warm_model);
            }
            const startupReady = this.worker.startupReadyPending;
            this.worker.startupReadyPending = false;
            if (startupReady && (this.worker.currentJob || this.worker.currentImageJob)) {
                // The hello already dispatched a job; that message is still on its way
                // to the worker, so this is idle capacity the broker has already used.
                return;
            }
            if (this.worker.currentImageJob) {
                const dropped = this.worker.currentImageJob;
                this.worker.currentImageJob = null;
                await this.releaseImageJob(dropped.id, dropped.leaseId, 'The desktop worker dropped the image job.', true);
            }
            if (this.worker.currentJob) {
                // The worker dropped a job the broker still counts as leased (for
                // example after a lost lease during planning). Put it back at the
                // front of the queue instead of leaving it stranded in a lease.
                await this.requeueAbandonedLease(this.worker.currentJob, this.worker.leaseId);
            }
            this.worker.ready = true;
            this.worker.currentJob = null;
            const control = await this.control();
            if (control.paused_until) {
                this.sendWorker({ type: 'unload', reason: 'safety-pause' });
                this.sendPendingGpuqControl(control);
                return;
            }
            if (control.gpuq_gaming_requested !== null) {
                this.sendPendingGpuqControl(control);
                return;
            }
            await this.dispatchNext();
            return;
        }
        if (message.type === 'gpuq_gaming_ack') {
            const requestId = Number(message.request_id);
            const enabled = message.enabled;
            if (!Number.isInteger(requestId) || requestId < 1 || typeof enabled !== 'boolean') return;
            const previousScheduler = this.worker.scheduler;
            if (message.scheduler !== undefined) {
                this.worker.scheduler = workerScheduler(message.scheduler);
            }
            await this.run(
                `UPDATE video_control SET gpuq_gaming_requested = NULL, updated_at = ?
                 WHERE id = 1 AND gpuq_request_id = ? AND gpuq_gaming_requested = ?`,
                [nowSeconds(), requestId, enabled ? 1 : 0],
            );
            await this.synchronizeSchedulerGaming(previousScheduler);
            const control = await this.control();
            if (control.gpuq_gaming_requested !== null) {
                this.sendPendingGpuqControl(control);
            } else if (!this.worker.currentJob && this.worker.ready
                && !control.paused_until && !control.dispatch_paused) {
                await this.dispatchNext();
            }
            return;
        }
        if (message.type === 'image_event') {
            await this.handleImageWorkerMessage(message);
            return;
        }
        if (message.type === 'source_video_event') {
            if (message.event === 'failed') {
                this.sourceVideoFetches.get(String(message.request_id))?.settle(new Error(
                    `Could not download that YouTube video: ${sanitizeVideoWorkerText(message.error, 'the download failed.', 300)} Attach the video directly.`));
            }
            return;
        }
        const jobId = String(message.job_id || '');
        if (!jobId) return;
        if (message.type === 'event' && ['cancelled', 'failed', 'complete'].includes(String(message.event || ''))
            && typeof message.event_id === 'string' && message.event_id) {
            const terminal = await this.get<Pick<JobRow, 'status' | 'lease_token' | 'error' | 'stage'>>(
                'SELECT status, lease_token, error, stage FROM video_jobs WHERE public_id = ?',
                [jobId],
            );
            if (terminal && duplicateVideoTerminalEventMatches(message, terminal)) {
                this.sendWorker({ type: 'event_ack', job_id: jobId, event_id: message.event_id });
                return;
            }
        }
        if (jobId !== this.worker.currentJob) return;
        if (this.worker.leaseId && message.lease_id !== undefined
            && message.lease_id !== this.worker.leaseId) return;
        if (message.type === 'event') {
            const event = String(message.event || '');
            if (event === 'gpu_queue') {
                const state = message.state === 'admitted' ? 'admitted' : 'queued';
                const now = nowSeconds();
                const submittedAt = Number.isFinite(Number(message.submitted_at))
                    ? Math.max(1, Math.min(now + 60, Math.round(Number(message.submitted_at))))
                    : now;
                const admittedAt = state === 'admitted'
                    ? Number.isFinite(Number(message.admitted_at))
                        ? Math.max(submittedAt, Math.min(now + 60, Math.round(Number(message.admitted_at))))
                        : now
                    : null;
                const queueWait = admittedAt === null
                    ? null
                    : Math.max(0, Math.round(Number(message.queue_wait_seconds) || admittedAt - submittedAt));
                const queuePosition = state === 'queued' && Number.isFinite(Number(message.queue_position))
                    ? Math.max(1, Math.min(10_000, Math.round(Number(message.queue_position))))
                    : null;
                const jobsAhead = state === 'queued' && Number.isFinite(Number(message.jobs_ahead))
                    ? Math.max(0, Math.min(9_999, Math.round(Number(message.jobs_ahead))))
                    : null;
                const latestEstimate = now + 365 * 24 * 60 * 60;
                const admissionLow = state === 'queued' && Number.isFinite(Number(message.estimated_admission_low_at))
                    ? Math.max(now - 60, Math.min(latestEstimate, Math.round(Number(message.estimated_admission_low_at))))
                    : null;
                const admissionHighCandidate = state === 'queued'
                    && Number.isFinite(Number(message.estimated_admission_high_at))
                    ? Math.max(now - 60, Math.min(latestEstimate, Math.round(Number(message.estimated_admission_high_at))))
                    : null;
                const admissionHigh = admissionHighCandidate === null
                    ? null
                    : Math.max(admissionLow || now - 60, admissionHighCandidate);
                const blockReason = state === 'queued'
                    ? sanitizeVideoWorkerText(message.block_reason, '', 80) || null
                    : null;
                const blockDetail = blockReason
                    ? sanitizeVideoWorkerText(message.block_detail, '', 600) || null
                    : null;
                // Each scene can acquire a fresh reservation. Queue timing describes
                // that reservation; retaining an earlier submission counts rendering
                // time as a stall. Only the first admission anchors the whole-job ETA.
                await this.run(
                    `UPDATE video_jobs SET gpu_queue_state = ?,
                     gpu_queue_submitted_at = ?,
                     gpu_admitted_at = COALESCE(gpu_admitted_at, ?),
                     gpu_queue_wait_seconds = ?,
                     gpu_queue_position = ?, gpu_queue_jobs_ahead = ?,
                     gpu_estimated_admission_low_at = ?, gpu_estimated_admission_high_at = ?,
                     gpu_queue_block_reason = ?, gpu_queue_block_detail = ?,
                     stage = ?, lease_expires_at = ?, updated_at = ? WHERE public_id = ?`,
                    [
                        state,
                        submittedAt,
                        admittedAt,
                        queueWait,
                        queuePosition,
                        jobsAhead,
                        admissionLow,
                        admissionHigh,
                        blockReason,
                        blockDetail,
                        sanitizeVideoWorkerText(
                            message.stage,
                            state === 'admitted' ? 'GPU admitted; starting video render' : 'Waiting for GPU queue admission',
                        ),
                        now + 60,
                        now,
                        jobId,
                    ],
                );
            } else if (event === 'plan') {
                const row = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id=?', [jobId]);
                const context = row && recoveryProgressContext(row);
                // Recovery generator estimates describe only its current scene.
                const estimateScale = context ? context.total / context.weights[context.index] : 1;
                const estimateLow = Number(message.estimate_low_seconds) > 0
                    ? Math.max(1, Math.round(Number(message.estimate_low_seconds) * estimateScale))
                    : null;
                const estimateHigh = Number(message.estimate_high_seconds) > 0
                    ? Math.max(1, Math.round(Number(message.estimate_high_seconds) * estimateScale))
                    : null;
                await this.run(
                    `UPDATE video_jobs SET status = ?, stage = ?,
                     estimate_low_seconds = COALESCE(?, estimate_low_seconds),
                     estimate_high_seconds = COALESCE(?, estimate_high_seconds),
                     estimate_ready = CASE WHEN ? IS NOT NULL AND ? IS NOT NULL
                        THEN 1 ELSE estimate_ready END,
                     initial_estimate_low_seconds = COALESCE(initial_estimate_low_seconds, ?),
                     initial_estimate_high_seconds = COALESCE(initial_estimate_high_seconds, ?),
                     initial_estimate_recorded_at = CASE WHEN ? IS NOT NULL AND ? IS NOT NULL
                        THEN COALESCE(initial_estimate_recorded_at, ?) ELSE initial_estimate_recorded_at END,
                     updated_at = ? WHERE public_id = ?`,
                    [
                        context ? 'running' : 'planning',
                        sanitizeVideoWorkerText(message.stage, 'Planning'),
                        estimateLow,
                        estimateHigh,
                        estimateLow,
                        estimateHigh,
                        estimateLow,
                        estimateHigh,
                        estimateLow,
                        estimateHigh,
                        nowSeconds(),
                        nowSeconds(),
                        jobId,
                    ],
                );
            } else if (event === 'progress') {
                if (await this.updateRecoveryProgress(message)) return;
                const workerProgress = workerProgressFields(message);
                await this.run(
                    `UPDATE video_jobs SET status = 'running', stage = ?,
                     progress = CASE WHEN ? = 'job' AND progress_scope = 'job'
                        THEN MAX(COALESCE(progress, 0), COALESCE(?, progress, 0))
                        ELSE COALESCE(?, progress) END,
                     progress_scope = COALESCE(?, progress_scope),
                     segment_index = COALESCE(?, segment_index),
                     segment_count = COALESCE(?, segment_count),
                     segment_progress = COALESCE(?, segment_progress),
                     lease_expires_at = ?, updated_at = ? WHERE public_id = ?`,
                    [
                        sanitizeVideoWorkerText(message.stage, 'Generating'),
                        workerProgress.scope,
                        workerProgress.progress,
                        workerProgress.progress,
                        workerProgress.scope,
                        workerProgress.segmentIndex,
                        workerProgress.segmentCount,
                        workerProgress.segmentProgress,
                        nowSeconds() + 60,
                        nowSeconds(),
                        jobId,
                    ],
                );
            } else if (event === 'uploading') {
                await this.run(
                    `UPDATE video_jobs SET status = 'uploading', stage = 'Uploading result',
                     progress = CASE WHEN progress_scope = 'job'
                        THEN MAX(COALESCE(progress, 0), 0.99) ELSE progress END,
                     updated_at = ? WHERE public_id = ?`,
                    [nowSeconds(), jobId],
                );
            } else if (event === 'cancelled') {
                const row = await this.get<JobRow>('SELECT status FROM video_jobs WHERE public_id = ?', [jobId]);
                if (message.reason === 'release') {
                    this.worker.currentJob = null;
                    this.worker.ready = false;
                    return;
                }
                const pause = row?.status === 'pausing' || message.reason === 'pause';
                await this.run(
                    pause
                        ? `UPDATE video_jobs SET status = 'queued', stage = 'Paused for desktop use',
                           progress = NULL, progress_scope = NULL, segment_index = NULL,
                           segment_count = NULL, segment_progress = NULL,
                           worker_id = NULL, lease_expires_at = NULL, gpu_queue_state = NULL,
                           gpu_queue_submitted_at = NULL, gpu_admitted_at = NULL, gpu_queue_wait_seconds = NULL,
                           gpu_queue_position = NULL, gpu_queue_jobs_ahead = NULL,
                           gpu_estimated_admission_low_at = NULL, gpu_estimated_admission_high_at = NULL,
                           gpu_queue_block_reason = NULL, gpu_queue_block_detail = NULL,
                           updated_at = ? WHERE public_id = ?`
                        : `UPDATE video_jobs SET status = 'cancelled', stage = NULL, progress = NULL,
                           completed_at = ?, updated_at = ? WHERE public_id = ?`,
                    pause ? [nowSeconds(), jobId] : [nowSeconds(), nowSeconds(), jobId],
                );
                this.worker.currentJob = null;
                this.worker.ready = false;
            } else if (event === 'failed') {
                const row = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [jobId]);
                if (!row || !ACTIVE_VIDEO_STATUSES.includes(row.status)) {
                    this.worker.currentJob = null;
                    this.worker.ready = false;
                    return;
                }
                const publicError = sanitizeVideoWorkerText(message.error, 'Worker failure', 2000);
                if (row.recovery_version) {
                    const prior = row.recovery_json ? JSON.parse(row.recovery_json) : {};
                    const gaming = gamingModePreempted(publicError) && !prior.terminal_error;
                    if (!gaming) prior.waits = (prior.waits || 0) + 1;
                    prior.last_error = prior.terminal_error || publicError;
                    const delay = gaming ? 0 : Math.min(900, 30 * 2 ** Math.min(5, prior.waits - 1));
                    const exhausted = !gaming && (recoveryLimitReached(prior) || message.retryable === false
                        || localPlanningExhausted(publicError) || Boolean(prior.terminal_error));
                    await this.run(`UPDATE video_jobs SET status=?, stage=?,
                        recovery_json=?, recovery_next_at=?, worker_id=NULL, lease_token=NULL,
                        lease_expires_at=NULL, gpu_queue_state=NULL, progress=NULL, progress_scope=NULL,
                        segment_index=NULL, segment_count=NULL, segment_progress=NULL,
                        error=?, completed_at=?, updated_at=? WHERE public_id=?`,
                        [exhausted ? 'failed' : 'queued',
                            exhausted ? 'Video recovery stopped' : gaming ? 'Waiting for Gaming Mode to end' : 'Waiting to resume video recovery',
                            JSON.stringify(prior), exhausted ? null : nowSeconds() + delay,
                            exhausted ? `Video recovery stopped after ${prior.waits} failed recovery ${prior.waits === 1 ? 'pass' : 'passes'} (separate from screenplay attempts). ${prior.last_error}` : null,
                            exhausted ? nowSeconds() : null, nowSeconds(), jobId]);
                    this.worker.currentJob = null;
                    this.worker.ready = false;
                    if (message.event_id) this.sendWorker({type:'event_ack', job_id:jobId, event_id:message.event_id});
                    return;
                }

                const disposition = videoFailureDisposition(
                    publicError,
                    Boolean(message.retryable),
                    row.attempt || 0,
                    row.readiness_retries || 0,
                    row.error,
                );
                const retry = disposition !== 'fail';
                if (message.metrics && typeof message.metrics === 'object') {
                    try {
                        await this.storeWorkerAttemptMetrics(row, message.metrics, publicError);
                    } catch (error) {
                        console.warn(`Could not store failed-attempt telemetry for ${jobId}`, error);
                    }
                }
                const safetyPauseSeconds = message.safety_pause_seconds === undefined
                    ? null
                    : Math.round(boundedNumber(message.safety_pause_seconds, 60, 24 * 60 * 60, false)!);
                if (safetyPauseSeconds !== null) {
                    await this.run(
                        `UPDATE video_control SET paused_until = ?, updated_by = ?, updated_at = ? WHERE id = 1`,
                        [nowSeconds() + safetyPauseSeconds, `worker-safety:${this.worker.id}`, nowSeconds()],
                    );
                }
                await this.run(
                    retry
                        ? `UPDATE video_jobs SET status = 'queued',
                           attempt = attempt + ?, readiness_retries = readiness_retries + ?, stage = ?,
                           progress = NULL, progress_scope = NULL, segment_index = NULL,
                           segment_count = NULL, segment_progress = NULL,
                           worker_id = NULL, lease_expires_at = NULL,
                           gpu_queue_state = NULL, gpu_queue_submitted_at = NULL,
                           gpu_admitted_at = NULL, gpu_queue_wait_seconds = NULL,
                           gpu_queue_position = NULL, gpu_queue_jobs_ahead = NULL,
                           gpu_estimated_admission_low_at = NULL, gpu_estimated_admission_high_at = NULL,
                           gpu_queue_block_reason = NULL, gpu_queue_block_detail = NULL,
                           error = ?, updated_at = ?
                           WHERE public_id = ?`
                        : `UPDATE video_jobs SET status = 'failed', error = ?, completed_at = ?, updated_at = ?
                           WHERE public_id = ?`,
                    retry
                        ? [
                            disposition === 'retry' ? 1 : 0,
                            disposition === 'wait-readiness' ? 1 : 0,
                            safetyPauseSeconds !== null
                                ? 'Paused after GPU driver reset'
                                : disposition === 'wait-readiness'
                                    ? 'Waiting for GPU/Comfy readiness'
                                    : disposition === 'wait-gaming'
                                        ? 'Waiting for Gaming Mode to end'
                                        : 'Retrying',
                            publicError,
                            nowSeconds(),
                            jobId,
                        ]
                        : [publicError, nowSeconds(), nowSeconds(), jobId],
                );
                this.worker.currentJob = null;
                this.worker.ready = false;
            } else if (event === 'complete') {
                const row = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [jobId]);
                if (!row || !ACTIVE_VIDEO_STATUSES.includes(row.status)) {
                    this.worker.currentJob = null;
                    this.worker.ready = false;
                    return;
                }
                if (!row?.result_path) throw new Error('Worker completed before uploading a result.');
                // Source-clip edits use the replacement pipeline, not screenplay
                // recovery. Older leases incorrectly assigned them a recovery version.
                if (row.recovery_version && !row.source_video_path) {
                    const recovery = row.recovery_json ? JSON.parse(row.recovery_json) : {};
                    const quality = recovery.quality;
                    if (!quality?.accepted || quality.format !== 'generated' || quality.result_sha256 !== row.result_sha256
                        || quality.contract_hash !== recovery.prepared?.contract_hash) {
                        throw new Error('Completion requires quality approval for this exact output.');
                    }
                }

                const runtimeSeconds = Number(message.runtime_seconds) > 0
                    ? Number(message.runtime_seconds)
                    : null;
                // runtime_seconds restarts with each lease. Recovery workers carry the
                // job's render and active time across leases; a single-lease job's
                // render spans were uploaded just before this event.
                const renderSeconds = Number(message.render_seconds) > 0
                    ? Number(message.render_seconds)
                    : row.recovery_version ? null : await this.singleLeaseRenderSeconds(jobId);
                const activeSeconds = Number(message.active_seconds) > 0 ? Number(message.active_seconds) : null;
                const deliveryNotice = sanitizeVideoWorkerText(message.generation_notice, '', 1000).trim();
                let plannerJson = row.planner_json;
                if (deliveryNotice) {
                    const plan = plannerJson ? JSON.parse(plannerJson) : {};
                    const priorNotice = String(plan.generation_notice || '').trim();
                    plan.generation_notice = priorNotice && !deliveryNotice.includes(priorNotice)
                        ? `${priorNotice} ${deliveryNotice}` : deliveryNotice;
                    plannerJson = JSON.stringify(plan);
                }
                await this.run(
                    `UPDATE video_jobs SET status = 'ready', error = NULL, stage = 'Ready for Discord delivery', progress = 1,
                     runtime_seconds = ?, render_seconds = ?, planner_json = ?, completed_at = ?, updated_at = ? WHERE public_id = ?`,
                    [runtimeSeconds, renderSeconds, plannerJson, nowSeconds(), nowSeconds(), jobId],
                );
                if (runtimeSeconds !== null) {
                    const processingRuntime = activeSeconds ?? Math.max(
                        0.01,
                        runtimeSeconds - Math.max(0, Number(row.gpu_queue_wait_seconds) || 0),
                    );
                    await this.run(
                        'INSERT INTO video_runtime_samples(model, runtime_seconds, recorded_at, kind) VALUES(?,?,?,?)',
                        [row.model, processingRuntime, nowSeconds(), row.source_video_seconds != null ? 'edit' : 'generate'],
                    );
                    await this.refreshQueuedEstimates(row.model);
                }
                this.worker.currentJob = null;
                this.worker.ready = false;
            }
            if (['cancelled', 'failed', 'complete'].includes(event)
                && typeof message.event_id === 'string' && message.event_id) {
                this.sendWorker({
                    type: 'event_ack',
                    job_id: jobId,
                    event_id: message.event_id,
                });
            }
        }
    }

    private dispatchNext(): Promise<void> {
        // Dispatch runs from socket handlers, the heartbeat timer, and preparation
        // completion. Serialize it so two overlapping calls cannot each lease a job.
        const run = this.dispatchChain.then(() => this.dispatchNextUnlocked());
        this.dispatchChain = run.catch(() => undefined);
        return run;
    }

    private async dispatchNextUnlocked(): Promise<void> {
        if (!this.worker || !this.worker.ready || this.worker.currentJob || this.worker.currentImageJob) return;
        if (this.options.recoveryEnabled && this.worker.recoveryVersion < VIDEO_RECOVERY_VERSION) return;
        if (!schedulerAcceptsReservations(this.worker.scheduler)) return;
        const control = await this.control();
        if (control.paused_until || control.dispatch_paused
            || control.gpuq_gaming_requested !== null) return;
        if (await this.dispatchImageJob()) return;
        const placeholders = this.worker.capabilities.map(() => '?').join(',');
        if (!placeholders) return;
        // Apply the budget to jobs queued by older code before leasing more GPU work.
        const recovering = await this.all<JobRow>(
            "SELECT * FROM video_jobs WHERE status='queued' AND recovery_version>0 AND recovery_json IS NOT NULL",
        );
        for (const job of recovering) {
            const state = JSON.parse(job.recovery_json!);
            if (!recoveryLimitReached(state)) continue;
            await this.run(`UPDATE video_jobs SET status='failed', stage='Video recovery limit reached',
                error=?, completed_at=?, updated_at=?, recovery_next_at=NULL, progress=NULL,
                worker_id=NULL, lease_token=NULL, lease_expires_at=NULL, gpu_queue_state=NULL
                WHERE public_id=? AND status='queued'`,
                [`Video recovery limit reached. ${state.last_error || 'The scene did not pass review.'}`,
                    nowSeconds(), nowSeconds(), job.public_id]);
        }
        const candidates = await this.all<JobRow>(
            `SELECT * FROM video_jobs WHERE status = 'queued' AND model IN (${placeholders})
             AND COALESCE(recovery_next_at, 0) <= CAST(strftime('%s', 'now') AS INTEGER)
             AND (source_audio_path IS NULL OR ${this.worker.sourceAudioVersion >= 1 ? 1 : 0} = 1)
             AND (source_video_path IS NULL OR (source_video_seconds BETWEEN ${VIDEO_EDIT_LEGACY_MIN_SECONDS} AND ${VIDEO_EDIT_SINGLE_PASS_MAX_SECONDS} AND ${this.worker.videoEditVersion >= 1 ? 1 : 0} = 1)
                  OR ${this.worker.videoEditVersion >= 2 ? 1 : 0} = 1)
             AND (source_video_path IS NULL OR source_image_path IS NOT NULL OR ${this.worker.videoEditVersion >= 3 ? 1 : 0} = 1)
             AND (COALESCE(video_edit_mode, 'replace') <> 'add' OR ${this.worker.videoEditVersion >= 4 ? 1 : 0} = 1)
             AND (source_video_path IS NULL OR COALESCE(video_edit_mode, 'replace') = 'add' OR ${this.worker.videoEditVersion >= 8 ? 1 : 0} = 1)
             ORDER BY id ASC LIMIT 2`,
            this.worker.capabilities,
        );
        if (!candidates.length) return;
        const oldest = candidates[0];
        let row = oldest;
        const warmModel = this.worker.warmModel;
        if (candidates.length > 1 && warmModel
            && VIDEO_MODELS[oldest.model].generatorModel !== warmModel
            && oldest.affinity_bypasses < 1
            && VIDEO_MODELS[candidates[1].model].generatorModel === warmModel) {
            row = candidates[1];
            await this.run(
                'UPDATE video_jobs SET affinity_bypasses = affinity_bypasses + 1, updated_at = ? WHERE public_id = ?',
                [nowSeconds(), oldest.public_id],
            );
        }
        if (!row.source_video_path && !this.options.recoveryEnabled && this.options.preplanQueuedJobs
            && !this.preparationComplete(row) && !this.preparationAttempted.has(row.public_id)) {
            this.schedulePreparation(row.public_id, true);
            return;
        }
        const leaseId = randomUUID();
        const recoveryVersion = this.options.recoveryEnabled && !row.source_video_path
            ? VIDEO_RECOVERY_VERSION : 0;
        const result = await this.run(
            `UPDATE video_jobs SET recovery_version = ${recoveryVersion}, status = 'leased', worker_id = ?, lease_expires_at = ?,
             lease_token = ?, gpu_queue_state = 'submitting', gpu_queue_submitted_at = NULL,
             gpu_admitted_at = NULL, gpu_queue_wait_seconds = NULL,
             gpu_queue_position = NULL, gpu_queue_jobs_ahead = NULL,
             gpu_estimated_admission_low_at = NULL, gpu_estimated_admission_high_at = NULL,
             gpu_queue_block_reason = NULL, gpu_queue_block_detail = NULL,
             started_at = COALESCE(started_at, ?), stage = 'Reserving GPU queue position', updated_at = ?
             WHERE public_id = ? AND status = 'queued'`,
            [this.worker.id, nowSeconds() + 60, leaseId, nowSeconds(), nowSeconds(), row.public_id],
        );
        if (result.changes !== 1) return;
        this.worker.ready = false;
        this.preparationAttempted.delete(row.public_id);
        this.worker.currentJob = row.public_id;
        this.worker.leaseId = leaseId;
        this.worker.warmModel = VIDEO_MODELS[row.model].generatorModel;
        this.sendWorker({
            type: 'job',
            protocol: VIDEO_PROTOCOL_VERSION,
            job: {
                id: row.public_id,
                model: row.model,
                prompt: row.prompt,
                requested_duration_seconds: row.requested_duration_seconds,
                delivery_limit_bytes: row.delivery_limit_bytes,
                recovery_version: recoveryVersion,
                recovery_revision: row.delivery_revision || 0,
                profile: 'maximum',
                planner_guidance: row.planner_guidance,
                command_variant: row.command_variant,
                has_source_audio: Boolean(row.source_audio_path),
                source_audio_seconds: row.source_audio_seconds,
                has_source_video: Boolean(row.source_video_path),
                source_video_seconds: row.source_video_seconds,
                video_edit_target: row.video_edit_target,
                video_edit_mode: row.video_edit_mode || 'replace',
                // Jobs grounded before the field existed keep every tracked match.
                video_edit_subjects: row.video_edit_subjects || null,
                video_edit_target_boxes: parseStoredTargetBoxes(row.video_edit_target_boxes),
                video_edit_isolated: this.worker.videoEditVersion >= 8
                    && Boolean(row.source_video_path) && (row.video_edit_mode || 'replace') === 'replace',
                video_edit_describe_reference: this.worker.videoEditVersion >= 7
                    && Boolean(row.source_video_path) && (row.video_edit_mode || 'replace') === 'replace',
                video_replacement_reference_prompt: row.source_video_path && !row.source_image_path && row.video_replacement_prompt
                    ? videoReplacementReferencePrompt(row.video_replacement_prompt, row.video_edit_mode || 'replace') : null,
                // Version 5 uses Viggle first; version 6 retains it as a Character Swap fallback.
                video_edit_repaint: videoEditRepaintEnabled() && this.worker.videoEditVersion >= 5
                    && Boolean(row.source_video_path && row.source_image_path)
                    && (row.video_edit_mode || 'replace') === 'replace',
                has_source_image: Boolean(row.source_image_path),
                source_image_composition: row.source_image_composition || null,
                lease_id: leaseId,
                estimate_low_seconds: row.estimate_low_seconds,
                estimate_high_seconds: row.estimate_high_seconds,
                experiment_id: row.experiment_id,
                variant_id: row.variant_id,
                planner_fingerprint: row.planner_fingerprint,
                keyframe_strategy: row.keyframe_strategy,
            },
        });
        await this.scheduleNextQueuedPreparation();
    }

    private async synchronizeSchedulerGaming(
        previousScheduler: VideoWorkerSchedulerState | null,
    ): Promise<void> {
        if (!this.worker) return;
        if (!schedulerPausesDispatch(this.worker.scheduler)) {
            if (previousScheduler && schedulerPausesDispatch(previousScheduler)) {
                await this.run(
                    `UPDATE video_control SET paused_until = NULL, updated_by = NULL, updated_at = ?
                     WHERE id = 1 AND gpuq_gaming_requested IS NULL`,
                    [nowSeconds()],
                );
            }
            return;
        }
        if (this.worker.currentJob) {
            const result = await this.run(
                `UPDATE video_jobs SET status = 'pausing', updated_at = ?
                 WHERE public_id = ? AND status IN ('leased','planning','running','uploading','running_disconnected')`,
                [nowSeconds(), this.worker.currentJob],
            );
            if (result.changes === 1) {
                this.sendWorker({
                    type: 'cancel',
                    job_id: this.worker.currentJob,
                    reason: 'pause',
                });
            }
            return;
        }
        if (this.worker.ready && this.worker.warmModel) {
            this.sendWorker({ type: 'unload', reason: 'pause' });
            this.worker.warmModel = null;
        }
    }

    private sourceVideoFetches = new Map<string, { destination: string; settle: (error?: Error) => void }>();

    /** Has the desktop download a YouTube video and upload it; YouTube refuses the broker host's address. */
    private async fetchWorkerSourceVideo(url: string, destination: string): Promise<void> {
        const worker = this.worker;
        if (!worker || worker.socket.readyState !== WebSocket.OPEN || worker.sourceVideoDownloadVersion < 1) {
            throw new Error('YouTube links need the GPU online. Try again later or attach the video directly.');
        }
        const requestId = randomUUID();
        let timeout: NodeJS.Timeout | undefined;
        let offline = () => {};
        try {
            await new Promise<void>((resolveFetch, reject) => {
                const settle = (error?: Error) => error ? reject(error) : resolveFetch();
                this.sourceVideoFetches.set(requestId, { destination, settle });
                timeout = setTimeout(() => settle(new Error('Downloading that YouTube video took too long. Attach the video directly.')), 5 * 60 * 1000);
                offline = () => settle(new Error('The GPU went offline while downloading that YouTube video. Try again.'));
                worker.socket.once('close', offline);
                worker.socket.send(JSON.stringify({ type: 'source_video_fetch', request_id: requestId, url }));
            });
        } finally {
            clearTimeout(timeout);
            worker.socket.off('close', offline);
            this.sourceVideoFetches.delete(requestId);
        }
    }

    private async receiveWorkerSourceVideo(req: IncomingMessage, res: ServerResponse, requestId: string): Promise<void> {
        const pending = this.sourceVideoFetches.get(requestId);
        if (!pending) {
            writeJson(res, 404, { error: 'No source video is awaited.' });
            return;
        }
        // A retried upload replaces a partial one.
        rmSync(pending.destination, { force: true });
        let bytes = 0;
        const meter = new Transform({ transform(chunk, _encoding, callback) {
            bytes += chunk.length;
            callback(bytes > VIDEO_EDIT_MAX_BYTES ? new Error('The source video exceeds 100 MiB.') : null, chunk);
        } });
        try {
            await pipeline(req, meter, createWriteStream(pending.destination, { flags: 'wx' }));
        } catch (error) {
            rmSync(pending.destination, { force: true });
            writeJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
            return;
        }
        if (this.sourceVideoFetches.get(requestId) !== pending) {
            rmSync(pending.destination, { force: true });
            writeJson(res, 404, { error: 'No source video is awaited.' });
            return;
        }
        pending.settle();
        writeJson(res, 200, { ok: true, bytes });
    }

    private sendWorker(message: unknown): void {
        if (this.worker?.socket.readyState === WebSocket.OPEN) {
            this.worker.socket.send(JSON.stringify(message));
        }
    }

    private sendPendingGpuqControl(control: VideoControlState): void {
        if (control.gpuq_gaming_requested === null) return;
        this.sendWorker({
            type: 'gpuq_gaming',
            enabled: control.gpuq_gaming_requested,
            request_id: control.gpuq_request_id,
        });
    }

    private async markWorkerOffline(): Promise<void> {
        const worker = this.worker;
        this.worker = null;
        if (worker?.currentImageJob) {
            await this.releaseImageJob(
                worker.currentImageJob.id,
                worker.currentImageJob.leaseId,
                'The desktop worker disconnected during generation.',
                true,
            );
        }
        if (worker?.currentJob) {
            await this.run(
                `UPDATE video_jobs SET
                 status = CASE
                    WHEN status IN ('pausing','cancelling') THEN status
                    ELSE 'running_disconnected'
                 END,
                 stage = CASE
                    WHEN status IN ('pausing','cancelling') THEN stage
                    ELSE 'Desktop connection lost'
                 END,
                 lease_expires_at = NULL, updated_at = ? WHERE public_id = ? AND status IN (${ACTIVE_SQL})`,
                [nowSeconds(), worker.currentJob],
            );
        }
    }

    private async requeueAbandonedLease(publicId: string, leaseToken: string | null): Promise<boolean> {
        const result = await this.run(
            `UPDATE video_jobs SET status = 'queued', stage = 'Resuming after a lost worker lease',
             progress = NULL, progress_scope = NULL, segment_index = NULL,
             segment_count = NULL, segment_progress = NULL,
             worker_id = NULL, lease_expires_at = NULL, lease_token = NULL,
             gpu_queue_state = NULL, gpu_queue_submitted_at = NULL,
             gpu_admitted_at = NULL, gpu_queue_wait_seconds = NULL,
             gpu_queue_position = NULL, gpu_queue_jobs_ahead = NULL,
             gpu_estimated_admission_low_at = NULL, gpu_estimated_admission_high_at = NULL,
             gpu_queue_block_reason = NULL, gpu_queue_block_detail = NULL, updated_at = ?
             WHERE public_id = ? AND status IN (${LEASED_SQL})
             AND (lease_token IS ? OR lease_token = ?)`,
            [nowSeconds(), publicId, leaseToken, leaseToken],
        );
        if (result.changes === 1) {
            console.warn(`Requeued video job ${publicId} after the worker released its lease.`);
        }
        return result.changes === 1;
    }

    private async requeueExpiredLeases(): Promise<void> {
        // A lease that expired while the connected worker is not working on that job
        // belongs to nobody: dispatch only ever selects queued rows, so without this
        // sweep the job would sit at the head of the queue forever.
        if (!this.worker) return;
        const now = nowSeconds();
        const expired = await this.all<Pick<JobRow, 'public_id' | 'status' | 'worker_id' | 'lease_token'>>(
            `SELECT public_id, status, worker_id, lease_token FROM video_jobs
             WHERE status IN (${LEASED_SQL}) AND lease_expires_at IS NOT NULL AND lease_expires_at < ?
             ORDER BY id ASC`,
            [now],
        );
        for (const job of expired) {
            if (job.public_id === this.worker.currentJob) continue;
            const requeued = await this.requeueAbandonedLease(job.public_id, job.lease_token);
            if (requeued) {
                console.warn(
                    `Video job ${job.public_id} was ${job.status} on ${job.worker_id || 'no worker'} `
                    + 'with an expired lease and no active worker; returned it to the queue.',
                );
            }
        }
    }

    private async checkHeartbeat(): Promise<void> {
        if (this.worker && Date.now() - this.worker.lastHeartbeat > (this.options.heartbeatTimeoutMs || 45000)) {
            this.worker.socket.terminate();
            await this.markWorkerOffline();
        }
        await this.requeueExpiredLeases();
        const control = await this.control();
        if (!control.paused_until && !control.dispatch_paused) await this.dispatchNext();
    }

    private recoverySources(job: JobRow): VideoPlanSourceImage[] {
        const set = storedReferences(job);
        if (set?.additional) {
            const hasPortrait = job.source_kind === 'preset_image';
            const files = [
                { path: job.source_image_path, mimeType: job.source_image_mime, bytes: job.source_image_bytes },
                ...(hasPortrait ? [{ path: job.source_image_composite_path, mimeType: job.source_image_composite_mime,
                    bytes: job.source_image_composite_bytes }] : []),
                ...set.additional,
            ];
            if (files.length !== set.count + Number(hasPortrait)) {
                throw new RecoveryStoppedError('The saved reference set is incomplete. Please send the images again.');
            }
            return files.map(({ path, mimeType, bytes }, position) => {
                const imageNumber = position + 1 - Number(hasPortrait);
                if (!path || !mimeType || !VIDEO_SOURCE_IMAGE_MIME_TYPES.includes(mimeType as any)
                    || !bytes || !existsSync(path) || statSync(path).size !== bytes) {
                    throw new RecoveryStoppedError(`Missing ${imageNumber ? `reference image ${imageNumber}` : 'character portrait'}. Please send the request again.`);
                }
                return { data: readFileSync(path), mimeType: mimeType as VideoPlanSourceImage['mimeType'],
                    ...(imageNumber ? { imageNumber } : {}) };
            });
        }
        return [[job.source_image_path, job.source_image_mime],
            [job.source_image_composite_path, job.source_image_composite_mime]]
            .filter(([path, mime]) => path && mime && existsSync(path))
            .map(([path, mime]) => ({ data: readFileSync(path!), mimeType: mime as VideoPlanSourceImage['mimeType'] }));
    }

    /**
     * The song a recovery job's worker must compose before planning, or null. A song request
     * without an uploaded song gets one songwriter call; its decision is kept for the job.
     */
    private async composedSongDirective(job: JobRow, state: any, sources: VideoPlanSourceImage[],
        options: VideoKeyframeOptions, persist: () => Promise<void>): Promise<Pick<VideoSongDecision, 'caption' | 'lyrics' | 'seconds' | 'recording'> | null> {
        // A worker that cannot compose plans the job with per-scene audio, as before.
        if (job.source_audio_path || state.prepared || state.local_plan || (this.worker?.songComposeVersion || 0) < 1) return null;
        if (!state.song) {
            if (!videoComposedSongEnabled() || job.model !== 'minimax' || job.source_video_path
                || !mayWantComposedSong(job.prompt)) return null;
            try {
                state.song = await (this.options.songWriter || writeVideoSong)({ prompt: job.prompt, sources,
                    requestedDurationSeconds: job.requested_duration_seconds }, options);
            } catch (error) {
                throw new RecoveryStoppedError(error instanceof Error ? error.message : 'Could not identify the requested soundtrack. Attach the song and try again.');
            }
            await persist();
            if (['compose', 'score'].includes(state.song.mode)) console.log(`Composing a ${state.song.seconds} s ${state.song.mode === 'score' ? 'score' : 'song'} for ${job.public_id}.`);
        }
        if (state.song.mode === 'recording') {
            if ((this.worker?.songDownloadVersion || 0) < 1) throw new RecoveryStoppedError('The video worker needs named-song support. Attach the recording and try again.');
            if (state.song.failed) throw new RecoveryStoppedError(state.song.failed);
            return { caption: '', lyrics: '', seconds: 0, recording: state.song.recording };
        }
        if (!['compose', 'score'].includes(state.song.mode) || state.song.failed) return null;
        return { caption: state.song.caption, lyrics: state.song.lyrics, seconds: state.song.seconds };
    }

    /** Stores the worker's composed song as the job's soundtrack, exactly as an uploaded song is stored. */
    private async storeComposedSong(job: JobRow, state: any, body: any, persist: () => Promise<void>): Promise<Record<string, unknown> | null> {
        if (!['compose', 'recording', 'score'].includes(state.song?.mode) || state.song.failed || job.source_audio_path || state.prepared) return null;
        const recording = state.song.mode === 'recording';
        const fail = async (reason: string) => {
            // The job still renders, with each scene's own generated audio.
            state.song.failed = sanitizeVideoWorkerText(reason, 'Song composition failed.', 500);
            await persist();
            if (recording) throw new RecoveryStoppedError(`Could not retrieve the requested song: ${state.song.failed} Attach the recording and try again.`);
            console.warn(`Composed song for ${job.public_id} was not used: ${state.song.failed}`);
            return { ok: true, composed: false };
        };
        if (body.failed) return fail(String(body.failed));
        const audio = Buffer.from(String(body.audio || ''), 'base64');
        if (audio.length < 1024 || audio.length > 12 * 1024 * 1024) return fail('The composed song upload was invalid.');
        const directory = resolve(this.options.resultsDir, job.public_id);
        mkdirSync(directory, { recursive: true });
        const upload = join(directory, recording ? 'downloaded-song.mp3' : 'composed-song.flac');
        let song: StoredVideoSourceAudio;
        try {
            writeFileSync(upload, audio);
            song = await normalizeVideoSourceAudio(upload, join(directory, recording ? 'song-full.wav' : 'source-audio.wav'));
        } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
        } finally {
            rmSync(upload, { force: true });
        }
        if (song.duration < 8 || (!recording && song.duration > 75)) {
            rmSync(song.path, { force: true });
            return fail(`The composed song lasted ${song.duration.toFixed(1)} seconds.`);
        }
        // A score has no vocals to transcribe; its beat grid times the cuts instead.
        let lyrics: VideoSourceAudioLyrics | null = state.song.mode === 'score'
            ? { words: [], lines: [], score: await (this.options.scoreTimer || detectVideoScoreTiming)(song,
                Number(/(\d{2,3}(?:\.\d+)?)\s*BPM/i.exec(state.song.caption)?.[1]) || 0).catch(error => {
                console.warn(`Could not find the beat of the composed score for ${job.public_id}; planning without it.`, error);
                return { bpm: 0, beats: [], bars: [] };
            }) }
            : await (this.options.sourceAudioTranscriber || transcribeVideoSourceAudio)(song, this.providerHooks(job))
                .catch(error => {
                    console.warn(`Could not transcribe the composed song for ${job.public_id}; planning without lyric timing.`, error);
                    return null;
                });
        let excerpt: VideoSourceExcerpt | null = null;
        if (recording) {
            if (!lyrics) return fail('Could not identify the requested section of the recording.');
            const range = extractVideoSourceRange(job.prompt).range;
            excerpt = await (this.options.sourceAudioExcerptSelector || selectVideoSourceAudioExcerpt)(
                { prompt: job.prompt, lyrics, seconds: song.duration, range: videoSourceRange(range) }, this.providerHooks(job));
            song = await (this.options.sourceAudioCutter || cutVideoSourceAudio)(song, excerpt, directory);
            lyrics = await resolveVideoSourceExcerptLyrics(lyrics, excerpt, song,
                this.providerHooks(job), this.options.sourceAudioTranscriber || transcribeVideoSourceAudio);
            state.song.source = body.recording || state.song.recording;
        }
        await this.run(`UPDATE video_jobs SET source_audio_path=?, source_audio_seconds=?, source_audio_lyrics_json=?,
            source_audio_origin=?, source_excerpt_json=?, updated_at=? WHERE public_id=?`,
            [song.path, song.duration, lyrics ? JSON.stringify(lyrics) : null, recording ? 'recording' : 'composed',
                excerpt ? JSON.stringify(excerpt) : null, nowSeconds(), job.public_id]);
        state.song.composed_seconds = song.duration;
        await persist();
        return { ok: true, composed: true, seconds: song.duration, lyric_lines: lyrics?.lines.length || 0,
            ...(lyrics?.score ? { beats: lyrics.score.beats.length } : {}) };
    }

    private recoveryPlanning = new Map<string, Promise<any>>();

    private recoveryPersister(id: string, state: any): () => Promise<void> {
        let saved = structuredClone(state);
        return async () => {
            await this.withWriteLock(async () => {
                const row = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id=?', [id]);
                if (!row || ['cancelled', 'failed', 'delivered'].includes(row.status)) return;
                const latest = row.recovery_json ? JSON.parse(row.recovery_json) : {};
                for (const key of Object.keys(state)) {
                    if (JSON.stringify(state[key]) !== JSON.stringify(saved[key])) latest[key] = state[key];
                }
                await this.run('UPDATE video_jobs SET recovery_json=?, updated_at=? WHERE public_id=?',
                    [JSON.stringify(latest), nowSeconds(), id]);
                saved = structuredClone(state);
            });
        };
    }

    private async prepareRecoveryJob(job: JobRow, criticalPath: boolean, originals?: VideoPlanSourceImage[]): Promise<any> {
        const pending = this.recoveryPlanning.get(job.public_id);
        if (pending) return pending;
        const task = this.prepareRecoveryJobUnlocked(job, criticalPath, originals);
        this.recoveryPlanning.set(job.public_id, task);
        try { return await task; }
        finally { this.recoveryPlanning.delete(job.public_id); }
    }

    private async prepareRecoveryJobUnlocked(job: JobRow, criticalPath: boolean, originals?: VideoPlanSourceImage[]): Promise<any> {
        // Re-read after joining queued preparation; the worker uses exactly that saved contract.
        job = (await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id=?', [job.public_id]))!;
        const id = job.public_id;
        const state = job.recovery_json ? JSON.parse(job.recovery_json) : {};
        const persist = this.recoveryPersister(id, state);
        const sources = originals ?? this.recoverySources(job);
        const options = this.frontierOptions(job, criticalPath);
        const character = videoCharacterForCommand(job.command_variant);
        const sourceRequired = Boolean(character);
        const originalFrameRequired = sourceRequired && !job.source_image_composite_path;
        if (character && (!job.source_image_path || !existsSync(job.source_image_path))) {
            throw new RecoveryStoppedError(`The required original ${character.name} reference is missing.`);
        }
        const song = await this.composedSongDirective(job, state, sources, options, persist);
        if (song) return state; // The desktop must compose the soundtrack before planning.
        if (!state.prepared && !state.local_plan) {
            try {
                state.prepared = await (this.options.recoveryPlanner || prepareRecoveryPlanWithMuseFallback)({
                    prompt: job.prompt, model: job.model, requester: job.requester_id,
                    sources, options, planner: this.options.frontierPlanner,
                    sourceAudioSeconds: job.source_audio_seconds || undefined,
                    sourceAudioLyrics: parseVideoSourceAudioLyrics(job.source_audio_lyrics_json),
                    requireSourceIdentity: sourceRequired,
                    requireOriginalFirstFrame: originalFrameRequired,
                    classificationReviews: state.classification_reviews,
                    onClassificationReview: async review => {
                        state.classification_reviews = [...(state.classification_reviews || []), review];
                        await persist();
                    },
                });
            } catch (error) {
                if (!(error instanceof RecoveryLocalPlanRequired)) throw error;
                // Persist the routing decision so a resumed job never asks Sol again.
                state.local_plan = { reason_code: error.reasonCode, prompt_analysis: error.promptAnalysis,
                    detail: sanitizeVideoWorkerText(error.message, '', 1000) };
                await this.run('UPDATE video_jobs SET planner_model=?, frontier_analysis_json=? WHERE public_id=?',
                    [`${FRONTIER_REJECTION_PREFIX}${error.reasonCode}`,
                        error.promptAnalysis ? JSON.stringify(error.promptAnalysis) : null, id]);
                await persist();
                console.log(`Frontier planner routed recovery job ${id} to the local planner (${error.reasonCode}).`);
            }
            if (state.prepared) {
                state.prepared.plan.generation_notice = state.prepared.notice;
                await this.run('UPDATE video_jobs SET planner_json=?, planner_model=?, frontier_analysis_json=? WHERE public_id=?',
                    [JSON.stringify(state.prepared.plan),
                        typeof state.prepared.plan._planner_model === 'string'
                            ? state.prepared.plan._planner_model
                            : options.plannerModel || VIDEO_PLANNER_MODEL,
                        JSON.stringify(state.prepared.contract.analysis), id]);
                await persist();
            }
        }
        return state;
    }

    private async handleRecovery(req: IncomingMessage, res: ServerResponse, id: string, operation: string): Promise<void> {
        const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id=?', [id]);
        if (!job || !job.recovery_version || job.worker_id !== this.worker?.id
            || id !== this.worker.currentJob || !this.workerLeaseMatches(req, job)) {
            writeJson(res, 409, { error: 'Recovery job is not leased to this worker.' });
            return;
        }
        const body = await readJson(req, 18 * 1024 * 1024);
        const state = job.recovery_json ? JSON.parse(job.recovery_json) : {};
        const persist = this.recoveryPersister(id, state);
        let sources: VideoPlanSourceImage[];
        const references = storedReferences(job);
        const options = this.frontierOptions(job, true);
        const character = videoCharacterForCommand(job.command_variant);
        const sourceRequired = Boolean(character);
        const originalFrameRequired = sourceRequired && !job.source_image_composite_path;
        const validateReferences = () => {
            if (state.terminal_error) throw new RecoveryStoppedError(state.terminal_error);
            if (character && (!job.source_image_path || !existsSync(job.source_image_path))) {
                throw new RecoveryStoppedError(`The required original ${character.name} reference is missing.`);
            }
            if (!state.prepared) return;
            if (state.prepared.contract?.planner === 'local') {
                try {
                    approvedLocalRecoveryContract(state.prepared.plan, job.prompt,
                        state.prepared.contract.local_reason || '', state.prepared.notice || '',
                        state.prepared.contract.use_source_images,
                        state.local_plan?.prompt_analysis);
                } catch (error) {
                    if (error instanceof UnapprovedLocalRecoveryPlanError) {
                        throw new RecoveryStoppedError(error.message);
                    }
                    throw error;
                }
            }
            if (state.prepared.prompt !== job.prompt || state.prepared.contract.prompt !== job.prompt) {
                throw new RecoveryStoppedError('The saved plan rewrote the original request. Regenerate to plan the original request without an automatic rewrite.');
            }
            if (references?.additional && !state.prepared.contract.use_source_images) {
                throw new RecoveryStoppedError('The saved plan discarded your images. Regenerate with all references.');
            }
            if (!character) return;
            if (!state.prepared.contract.use_source_images || !sources.length) {
                throw new RecoveryStoppedError(`The saved plan discarded the required ${character.name} reference. Regenerate while retaining the original character.`);
            }
            if (originalFrameRequired && state.prepared.plan.keyframe?.recommended !== false) {
                throw new RecoveryStoppedError('The saved screenplay replaced the required original portrait opening. Regenerate while retaining the source frame.');
            }
        };
        const encodedSources = () => sources.map(source =>
            `data:${source.mimeType};base64,${source.data.toString('base64')}`);
        const writePrepared = () => writeJson(res, 200, { ...state.prepared, checkpoint: state.checkpoint || {},
            sources: state.prepared.contract.use_source_images ? encodedSources() : [] });
        try {
            sources = this.recoverySources(job);
            validateReferences();
            if (operation === 'plan') {
                Object.assign(state, await this.prepareRecoveryJob(job, true, sources));
                const song = await this.composedSongDirective(job, state, sources, options, persist);
                if (song) {
                    writeJson(res, 200, { compose_song: song, checkpoint: state.checkpoint || {} });
                    return;
                }
                validateReferences();
                if (!state.prepared) {
                    const preview = references?.additional ? await localReferencePreview(sources) : null;
                    const guidance = preview && references
                        ? [options.plannerGuidance, 'The input is a reference sheet. Read left to right, then top to bottom. Ignore empty cells. Never reproduce the grid.',
                            videoReferenceGuidance(references.count, Boolean(character))].filter(Boolean).join('\n')
                        : options.plannerGuidance || '';
                    writeJson(res, 200, { local_plan_required: true, reason_code: state.local_plan.reason_code,
                        prompt_analysis: state.local_plan.prompt_analysis || null,
                        planner_guidance: guidance,
                        checkpoint: state.checkpoint || {}, sources: preview ? [preview] : encodedSources() });
                    return;
                }
                writePrepared();
                return;
            }
            if (operation === 'local-plan') {
                if (!state.prepared) {
                    if (!state.local_plan) throw new Error('Local planning was not requested for this job.');
                    const plan = body.plan;
                    for (const warning of validateLocalVideoPlanForKeyframe(
                        plan, job.model, job.prompt, job.requested_duration_seconds)) {
                        console.warn(`Local recovery screenplay for ${id} misses a frontier contract (${warning}).`);
                    }
                    continueUnbrokenLocalSegments(plan);
                    repairVideoTiming(plan, 15, 5);
                    if (job.source_audio_seconds) pinVideoPlanToAudio(plan, job.source_audio_seconds, parseVideoSourceAudioLyrics(job.source_audio_lyrics_json));
                    if (originalFrameRequired) plan.keyframe = { ...(plan.keyframe || {}), recommended: false };
                    const notice = sanitizeVideoWorkerText(String(plan.generation_notice || ''), '', 1000).trim();
                    let contract;
                    try {
                        requireRecoveryPlanningPolicy(plan, job.source_audio_seconds ?? job.requested_duration_seconds);
                        contract = approvedLocalRecoveryContract(plan, job.prompt, state.local_plan.reason_code,
                            notice, true, state.local_plan.prompt_analysis);
                    } catch (error) {
                        if (error instanceof UnapprovedLocalRecoveryPlanError) {
                            throw new RecoveryStoppedError(error.message);
                        }
                        throw error;
                    }
                    if (sourceRequired) contract.source_reference_required = true;
                    if (originalFrameRequired) contract.original_first_frame = true;
                    plan.generation_notice = notice;
                    state.prepared = { plan, contract, contract_hash: recoveryHash(contract), prompt: job.prompt, notice };
                    await this.run('UPDATE video_jobs SET planner_json=?, planner_model=?, planner_fingerprint=?, frontier_analysis_json=? WHERE public_id=?',
                        [JSON.stringify(plan), LOCAL_VIDEO_PLANNER_MODEL, LOCAL_VIDEO_PLANNER_MODEL,
                            JSON.stringify(contract.analysis), id]);
                    await persist();
                }
                validateReferences();
                writePrepared();
                return;
            }
            if (operation === 'soundtrack') {
                const stored = await this.storeComposedSong(job, state, body, persist);
                if (stored) writeJson(res, 200, stored);
                else writeJson(res, 409, { error: 'This job is not waiting for a composed song.' });
                return;
            }
            const prepared = state.prepared;
            if (!prepared || body.contract_hash !== prepared.contract_hash) {
                writeJson(res, 409, { error: 'Approved contract revision does not match.' });
                return;
            }
            if (operation === 'music-brief' || operation === 'music-edit') {
                writeJson(res, 200, await recoveryMusic(operation, job, state, body, persist, options));
                return;
            }
            if (operation === 'checkpoint') {
                // Checkpoints are restart hints only; they never count as quality approval.
                if (!body.checkpoint || JSON.stringify(body.checkpoint).length > 128 * 1024) throw new Error('Invalid checkpoint.');
                // Older connected workers also must stop before starting a third render.
                // Let an already-running attempt finish and submit its review.
                for (const [index, value] of Object.entries(body.checkpoint.scenes || {})) {
                    const scene = value as any;
                    const prior = state.checkpoint?.scenes?.[index];
                    if (!scene.video_accepted && scene.render_interrupted
                        && (Number(scene.cycles || 0) > 0
                            || Number(scene.video_attempts || 0) > VIDEO_RECOVERY_MAX_RENDER_ATTEMPTS)
                        && !(prior?.render_interrupted
                            && prior.video_attempts === scene.video_attempts
                            && (prior.cycles || 0) === (scene.cycles || 0))) {
                        throw new RecoveryStoppedError(`Scene ${Number(index) + 1} reached its limit of ${VIDEO_RECOVERY_MAX_RENDER_ATTEMPTS} render attempts.`);
                    }
                }
                state.checkpoint = body.checkpoint;
                const progress = recoveryCheckpointProgress(job, state);
                await this.run(`UPDATE video_jobs SET recovery_json=?, updated_at=?,
                    progress=COALESCE(?, progress), progress_scope=COALESCE(?, progress_scope),
                    segment_index=COALESCE(?, segment_index), segment_count=COALESCE(?, segment_count),
                    segment_progress=? WHERE public_id=?`, [JSON.stringify(state), nowSeconds(),
                    progress?.progress ?? null, progress?.progress_scope ?? null,
                    progress?.segment_index ?? null, progress?.segment_count ?? null,
                    progress?.segment_progress ?? null, id]);
                writeJson(res, 200, { ok: true });
                return;
            }
            const index = Number(body.segment_index);
            if (operation === 'continuity') {
                if (!Number.isInteger(index) || index < 1 || index >= prepared.plan.segments.length
                    || prepared.plan.segments[index].transition !== 'continue') throw new Error('Invalid continuity segment.');
                const anchors = prepared.contract.use_source_images && sources.length ? sources
                    : [decodeContinuityImage(body.identity_anchor)];
                const frame = decodeContinuityImage(body.frame);
                const key = recoveryHash({ contract: prepared.contract_hash, index,
                    anchors: anchors.map(anchor => createHash('sha256').update(anchor.data).digest('hex')),
                    frame: createHash('sha256').update(frame.data).digest('hex') });
                state.continuity ||= {};
                if (state.continuity[index]?.key !== key) {
                    const decision = validateContinuityDecision(await (this.options.characterContinuityChecker
                        || checkVideoCharacterContinuity)(prepared.plan, index, anchors, frame, options));
                    state.continuity[index] = { key, ...decision };
                    await persist();
                }
                // The frame is redrawn from the original in the same pose, so the next clip copies the
                // person and not the last render's wear. An older worker ignores restored_frame.
                const restoredPath = join(resolve(this.options.resultsDir, id), `continuity-restore-${index}.png`);
                if (continuityRestoreNeeded(state.continuity[index]) && !state.continuity[index].restore_failed
                    && state.continuity[index].restored !== key && process.env.VIDEO_CONTINUITY_RESTORE !== '0') {
                    const started = Date.now();
                    let status: 'ok' | 'error' = 'ok';
                    try {
                        const still = await (this.options.continuityRestoreGenerator || createVideoIdentityRestoreStill)(
                            { bytes: frame.data, mimeType: frame.mimeType },
                            { bytes: anchors[0].data, mimeType: anchors[0].mimeType },
                            state.continuity[index].identity_description,
                            { serviceTier: configuredVideoOpenAIServiceTier(), ...options, attemptOffset: index },
                            references?.additional ? anchors.slice(1).map(anchor => ({ bytes: anchor.data, mimeType: anchor.mimeType })) : []);
                        mkdirSync(dirname(restoredPath), { recursive: true });
                        writeFileSync(restoredPath, still.bytes);
                        state.continuity[index].restored = key;
                    } catch (error) {
                        status = 'error';
                        console.warn(`Continuity restore for scene ${index + 1} of ${id} failed; continuing on the rendered frame.`, error);
                        state.continuity[index].restore_failed = true;
                    }
                    await persist();
                    await this.recordMetricSpan(id, { source: 'broker', name: 'continuity_restore',
                        duration_seconds: (Date.now() - started) / 1000, metadata: { status } });
                }
                writeJson(res, 200, state.continuity[index].restored === key && existsSync(restoredPath)
                    ? { ...state.continuity[index], restored_frame: `data:image/png;base64,${readFileSync(restoredPath).toString('base64')}` }
                    : state.continuity[index]);
                return;
            }
            if (operation === 'image' || operation === 'review') {
                if (!Number.isInteger(index) || index < 0 || index >= prepared.plan.segments.length) throw new Error('Invalid segment.');
                const segment = prepared.plan.segments[index];
                if (operation === 'image') {
                    if (index === 0 && originalFrameRequired) {
                        throw new RecoveryStoppedError(`The original ${character?.name} portrait is required at frame zero; a generated replacement cannot be used.`);
                    }
                    const scenePlan = index === 0 ? prepared.plan : derivedSegmentKeyframePlan({
                        ...prepared.plan,
                        segments: prepared.plan.segments.map((value: any, position: number) => position === index
                            ? { ...value, transition: 'cut' } : value),
                    }, index + 1);
                    const continuity = state.continuity?.[index];
                    const keyframeSegment = openingKeyframeSegment(segment);
                    const keyframe = { ...scenePlan.keyframe, recommended: true,
                        prompt: `${scenePlan.keyframe?.prompt || segment.shots[0].visual} ${openingInstantDirection(segment)} ${Array.isArray(body.correction) ? body.correction.slice(0, 5).map(String).join('; ').slice(0, 1000) : ''}` };
                    if (character) keyframe.prompt += ` ${videoCharacterPhotorealKeyframe(character)}`;
                    if (continuity?.action === 'reanchor') {
                        keyframe.prompt += ` Restore the recurring cast from the permanent original references: ${continuity.identity_description}.`
                            + ' Stage the earliest recognizable instant of their return in this scene, preserving the planned setting and requested transformations.'
                            + ' The original background and pose are not this new scene. Do not invent a replacement face.';
                    }
                    const identitySources = prepared.contract.use_source_images && sources.length ? [...sources]
                        : index > 0 && body.identity_anchor
                            ? [decodeContinuityImage(body.identity_anchor)] : [];
                    const referenceRoles = identitySources.map((_, position) => recoveryReferenceRole(position, sources[position]?.imageNumber));
                    const originalReferenceCount = identitySources.length;
                    // Older workers omit this optional reference. Never treat a generated
                    // scene as a replacement for the permanent original character image.
                    if (index > 0 && body.scene_reference !== undefined) {
                        if (!state.checkpoint?.scenes?.[index - 1]?.video_accepted) {
                            throw new Error('Scene reference requires an accepted preceding video.');
                        }
                        referenceRoles.push(recoverySceneReferenceRole(identitySources.length));
                        identitySources.push(decodeContinuityImage(body.scene_reference));
                    }
                    if (referenceRoles.length) {
                        keyframe.prompt += ` Reference roles: ${referenceRoles.join(' ')} Current cast and permitted changes: `
                            + String(prepared.plan.continuity_bible || '').slice(0, 3000);
                    }
                    const frameReferences: VideoKeyframeReference[] = identitySources.map((source, sourceIndex) => ({
                        label: sourceIndex >= originalReferenceCount ? 'Returning supporting cast from preceding scene'
                            : sources[sourceIndex]?.imageNumber ? `User image ${sources[sourceIndex].imageNumber}`
                            : sourceIndex ? 'Attached scene context' : 'Original identity',
                        kind: sourceIndex >= originalReferenceCount ? 'character'
                            : sourceIndex || sources[sourceIndex]?.imageNumber ? 'object' : 'identity',
                        imageNumber: sources[sourceIndex]?.imageNumber,
                        visualFactsToPreserve: referenceRoles[sourceIndex],
                        bytes: source.data, mimeType: source.mimeType, sourceUrl: 'source:approved', contextUrl: 'source:approved',
                    }));
                    // The frontier providers draw far better frames, and a single scene of a
                    // rejected story is often unobjectionable, so they always go first. Only
                    // when none of them would draw the scene does the desktop compose the
                    // opening with local Qwen Image; an outage still waits and retries.
                    let frame: VideoKeyframeResult;
                    const aspectRatio = await recoveryKeyframeAspect(body.aspect_ratio,
                        index > 0 && body.identity_anchor ? decodeContinuityImage(body.identity_anchor).data
                            : sources[sources.length - 1]?.data);
                    try {
                        frame = await (this.options.keyframeGenerator || createFrontierVideoKeyframe)(
                            { ...scenePlan, keyframe, segments: [keyframeSegment], recovery_request: prepared.contract.prompt }, frameReferences,
                            { ...options, aspectRatio, requireIdentityPreservation: frameReferences.length > 0, reviewPurpose: 'recovery-scene',
                                sourceCompositeProvider: index === 0 ? references?.provider : undefined });
                    } catch (error) {
                        if (!frontierKeyframeDeclined(error)) throw error;
                        console.log(`Image providers declined recovery scene ${index + 1} of ${id}; composing it locally.`);
                        const local = (text: string) => character ? bindLocalPresetIdentity(text, character) : text;
                        const directive = { local_image_required: true,
                            keyframe: { prompt: local(keyframe.prompt), motion_contract: Object.fromEntries(
                                Object.entries(keyframe.motion_contract || {}).map(([key, value]) => [key, local(String(value))])) },
                            use_references: frameReferences.length > 0,
                            opening_identity_required: frameReferences.length > 0 };
                        state.local_openings ||= {};
                        state.local_openings[index] = directive;
                        await persist();
                        writeJson(res, 200, directive);
                        return;
                    }
                    writeJson(res, 200, { image: `data:${frame.mimeType};base64,${frame.bytes.toString('base64')}` });
                    return;
                }
                if (!['image', 'video'].includes(body.kind)
                    || !/^[a-f0-9]{64}$/.test(String(body.artifact_sha256 || ''))) throw new Error('Invalid artifact.');
                if (body.kind === 'image' && body.frame !== undefined) {
                    if (!state.local_openings?.[index]?.opening_identity_required) {
                        throw new Error('No local opening identity check was requested.');
                    }
                    const anchors = prepared.contract.use_source_images && sources.length ? sources
                        : [decodeContinuityImage(body.identity_anchor)];
                    const frame = decodeContinuityImage(body.frame);
                    const key = recoveryHash({ version: 1, contract: prepared.contract_hash, index,
                        artifact: body.artifact_sha256,
                        anchors: anchors.map(anchor => createHash('sha256').update(anchor.data).digest('hex')),
                        frame: createHash('sha256').update(frame.data).digest('hex') });
                    state.opening_identity ||= {};
                    state.opening_identity_calls ||= {};
                    if (!state.opening_identity[key]) {
                        // Reserve before calling: reconnects and outages cannot create an unbounded bill.
                        if ((state.opening_identity_calls[index] || 0) >= 2) {
                            throw new RecoveryStoppedError(`Scene ${index + 1} exhausted its two opening identity checks.`);
                        }
                        state.opening_identity_calls[index] = (state.opening_identity_calls[index] || 0) + 1;
                        await persist();
                        const stage = `opening_identity_${index + 1}`;
                        const attempt = state.opening_identity_calls[index];
                        const decision = validateOpeningIdentityDecision(await (this.options.openingIdentityChecker
                            || checkVideoOpeningIdentity)(prepared.plan, index, anchors, frame, {
                                ...options,
                                onUsage: usage => options.onUsage?.({ ...usage, stage, attempt }),
                                onAttempt: result => options.onAttempt?.({ ...result, stage, attempt }),
                            }));
                        const repairAllowed = !decision.acceptable && !state.opening_identity_repair;
                        // One corrective local image for the entire video, not one retry tree per scene.
                        if (repairAllowed) state.opening_identity_repair = key;
                        state.opening_identity[key] = { acceptable: decision.acceptable, permitted: true,
                            // The correction is appended to the local repair prompt.
                            issues: decision.acceptable ? [] : [character ? bindLocalPresetIdentity(decision.correction, character)
                                : decision.correction], repair_allowed: repairAllowed };
                    }
                    const verdict = state.opening_identity[key];
                    state.reviews ||= {};
                    state.reviews[`image:${index}:${body.artifact_sha256}`] = verdict;
                    await persist();
                    writeJson(res, 200, verdict);
                    return;
                }
                // Scene review was removed: it rejected usable videos over minor issues
                // and added model calls to every scene. Recording the rendered artifact
                // still lets final approval match the uploaded scenes exactly.
                state.reviews ||= {};
                state.reviews[`${body.kind}:${index}:${body.artifact_sha256}`] = { acceptable: true, permitted: true, issues: [] };
                await persist();
                writeJson(res, 200, { acceptable: true, permitted: true, issues: [] });
                return;
            }
            if (operation === 'quality') {
                if (body.format !== 'generated'
                    || !/^[a-f0-9]{64}$/.test(String(body.result_sha256 || ''))
                    || !Array.isArray(body.artifacts) || body.artifacts.length !== prepared.plan.segments.length) {
                    throw new Error('The final output must cover every approved segment.');
                }
                const accepted = body.artifacts.every((artifact: any, segmentIndex: number) => {
                    const kind = 'video';
                    return state.reviews?.[`${kind}:${segmentIndex}:${artifact.sha256}`]?.acceptable === true;
                });
                if (!accepted) throw new Error('Some scene artifacts were not recorded for this output.');
                state.quality = { accepted: true, format: body.format, result_sha256: body.result_sha256,
                    contract_hash: prepared.contract_hash, artifacts: body.artifacts };
                await persist();
                writeJson(res, 200, { ok: true });
                return;
            }
            writeJson(res, 404, { error: 'Unknown recovery operation.' });
        } catch (error) {
            if (error instanceof RecoveryStoppedError) {
                state.terminal_error = error.message;
                await persist();
                writeJson(res, 422, { pending: false, error: error.message });
                return;
            }
            writeJson(res, 503, { pending: true, error: sanitizeVideoWorkerText(String(error), 'Waiting for recovery services.', 1000) });
        }
    }

    /** Caption the actual replacement, including references drawn locally by the worker. */
    private async handleVideoEditReference(req: IncomingMessage, res: ServerResponse, publicId: string): Promise<void> {
        const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [publicId]);
        if (!job || job.worker_id !== this.worker?.id || publicId !== this.worker.currentJob
            || !this.workerLeaseMatches(req, job)) {
            writeJson(res, 409, { error: 'Job is not leased to this worker.' });
            return;
        }
        if (!job.source_video_path || (job.video_edit_mode || 'replace') !== 'replace') {
            writeJson(res, 409, { error: 'This job is not a subject replacement.' });
            return;
        }
        const mimeType = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
            writeJson(res, 400, { error: 'The reference must be a PNG, JPEG, or WebP image.' });
            return;
        }
        let bytes: Buffer;
        try { bytes = await readImageBody(req, VIDEO_KEYFRAME_MAX_BYTES); }
        catch (error) {
            writeJson(res, 413, { error: String(error) });
            return;
        }
        if (!bytes.length) {
            writeJson(res, 400, { error: 'The reference image is empty.' });
            return;
        }
        const path = join(this.options.resultsDir, publicId, 'video-edit-reference.json');
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        try {
            if (!job.source_image_path) {
                mkdirSync(join(this.options.resultsDir, publicId), { recursive: true });
                writeFileSync(join(this.options.resultsDir, publicId, 'video-edit-worker-reference'), bytes);
                writeFileSync(join(this.options.resultsDir, publicId, 'video-edit-worker-reference-mime'), mimeType);
            }
            if (existsSync(path)) {
                const cached = JSON.parse(readFileSync(path, 'utf8'));
                if (cached.sha256 === sha256 && cached.version === VIDEO_EDIT_REFERENCE_VERSION) {
                    writeJson(res, 200, { description: validateVideoEditReference(cached) });
                    return;
                }
            }
            const description = validateVideoEditReference({ description: await (
                this.options.videoEditReferenceDescriber || describeVideoEditReference
            )({ bytes, mimeType }, this.providerHooks(job)) });
            writeFileSync(path, JSON.stringify({ sha256, description, version: VIDEO_EDIT_REFERENCE_VERSION }, null, 2));
            writeJson(res, 200, { description });
        } catch (error) {
            writeJson(res, 502, { error: sanitizeVideoWorkerText(String(error), 'Could not describe the replacement image.', 500) });
        }
    }

    /**
     * Whether the target's headwear goes with it. Grounding adds detail the user never asked to change
     * ("the cat" became "the orange cat flying wearing a propeller helmet", a8aa2d45), so only the
     * user's own target and replacement wording count; a job grounded without a record keeps the old rule.
     */
    private editReplacesHeadwear(job: JobRow): boolean {
        let requested = job.video_edit_target || '';
        try {
            const grounding = JSON.parse(readFileSync(join(this.options.resultsDir, job.public_id, 'video-edit-grounding.json'), 'utf8'));
            if (typeof grounding.requested_target === 'string') requested = grounding.requested_target;
        } catch { /* No grounding record: judge the stored target. */ }
        return videoEditReplacesHeadwear(requested, job.video_replacement_prompt || job.prompt || '');
    }

    private editReference(job: JobRow): { bytes: Buffer; mimeType: string } {
        const directory = join(this.options.resultsDir, job.public_id);
        const path = job.source_image_path || join(directory, 'video-edit-worker-reference');
        const mimeType = job.source_image_mime || readFileSync(join(directory, 'video-edit-worker-reference-mime'), 'utf8');
        return { bytes: readFileSync(path), mimeType };
    }

    private async handleVideoEditReview(req: IncomingMessage, res: ServerResponse, publicId: string): Promise<void> {
        const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [publicId]);
        if (!job || job.worker_id !== this.worker?.id || publicId !== this.worker.currentJob
            || !this.workerLeaseMatches(req, job)) {
            writeJson(res, 409, { error: 'Job is not leased to this worker.' }); return;
        }
        if (!job.source_video_path || (job.video_edit_mode || 'replace') !== 'replace') {
            writeJson(res, 409, { error: 'This job is not a subject replacement.' }); return;
        }
        let body: any;
        let samples: EditReviewSample[];
        try {
            body = await readJson(req, 16 * 1024 * 1024);
            if (!Number.isInteger(body.segment) || body.segment < 1 || body.segment > 128
                || !Array.isArray(body.samples) || !body.samples.length || body.samples.length > 16) throw new Error('Invalid edit samples.');
            const image = (data: unknown) => {
                if (typeof data !== 'string' || !data.length || data.length > 2 * 1024 * 1024
                    || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('Invalid review image.');
                const bytes = Buffer.from(data, 'base64');
                const mimeType = bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
                    : bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' : '';
                if (!mimeType) throw new Error('Review images must be PNG or JPEG.');
                return { bytes, mimeType };
            };
            let previousFrame = -1;
            samples = body.samples.map((sample: any) => {
                if (sample.frame !== undefined) {
                    if (!Number.isInteger(sample.frame) || sample.frame < 0 || sample.frame >= 2880
                        || sample.frame <= previousFrame) throw new Error('Invalid review frame order.');
                    previousFrame = sample.frame;
                }
                return { source: image(sample.source), edited: image(sample.edited), mask: image(sample.mask),
                    ...(sample.frame === undefined ? {} : { frame: sample.frame }) };
            });
        } catch (error) { writeJson(res, 400, { error: String(error) }); return; }
        try {
            const reference = this.editReference(job);
            const sha256 = createHash('sha256').update(JSON.stringify(body)).update(reference.bytes)
                .update(job.video_edit_target || '').digest('hex');
            const path = join(this.options.resultsDir, publicId, `video-edit-review-${body.segment}.json`);
            let result;
            if (existsSync(path)) {
                const cached = JSON.parse(readFileSync(path, 'utf8'));
                if (cached.sha256 === sha256 && cached.version === VIDEO_EDIT_REVIEW_VERSION) result = validateEditReview(cached);
            }
            result ||= validateEditReview(await (this.options.videoEditReviewer || reviewVideoEdit)(
                job.video_edit_target || 'the subject', reference, samples, 'motion', this.providerHooks(job), body.segment,
                job.video_replacement_prompt || job.prompt || ''));
            writeFileSync(path, JSON.stringify({ ...result, sha256, version: VIDEO_EDIT_REVIEW_VERSION }, null, 2));
            writeJson(res, 200, result);
        } catch (error) { writeJson(res, 502, { error: sanitizeVideoWorkerText(String(error), 'Subject-edit review failed.', 500) }); }
    }

    /**
     * Write the timed six-section prompt for one Viggle-Remake window of an isolated replacement.
     * The worker sends the window clip it will render and the still pinned in it; the prompt names
     * every change of the source performance at its time, which Viggle-Animate could not follow.
     */
    private async handleVideoEditRemakePrompt(req: IncomingMessage, res: ServerResponse, publicId: string): Promise<void> {
        const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [publicId]);
        if (!job || job.worker_id !== this.worker?.id || publicId !== this.worker.currentJob
            || !this.workerLeaseMatches(req, job)) {
            writeJson(res, 409, { error: 'Job is not leased to this worker.' }); return;
        }
        if (!job.source_video_path || (job.video_edit_mode || 'replace') !== 'replace') {
            writeJson(res, 409, { error: 'This job is not a subject replacement.' }); return;
        }
        let body: any;
        let clip: Buffer;
        let still: Buffer;
        let extra: { pin: number; still: Buffer }[] = [];
        try {
            body = await readJson(req, 40 * 1024 * 1024);
            const base64 = (data: unknown, limit: number) => {
                if (typeof data !== 'string' || !data.length || data.length > limit || !/^[A-Za-z0-9+/]+={0,2}$/.test(data))
                    throw new Error('Invalid Remake window data.');
                return Buffer.from(data, 'base64');
            };
            if (!Number.isInteger(body.segment) || body.segment < 1 || body.segment > 128
                || !Number.isInteger(body.frames) || !Number.isInteger(body.source_frames)
                || !(body.pin === null || Number.isInteger(body.pin))
                || !(body.padding === undefined || body.padding === 'hold' || body.padding === 'boomerang')) throw new Error('Invalid Remake window.');
            clip = base64(body.clip, 16 * 1024 * 1024);
            still = base64(body.still, 8 * 1024 * 1024);
            if (clip.toString('latin1', 4, 8) !== 'ftyp') throw new Error('The Remake window must be an MP4 clip.');
            if (!still.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('The Remake still must be a PNG.');
            // A keyframed window pins up to three more stills, each at its own frame of the window.
            if (body.extra !== undefined) {
                if (!Array.isArray(body.extra) || body.extra.length > 3 || !Number.isInteger(body.pin)) throw new Error('Invalid Remake keyframes.');
                extra = body.extra.map((item: any) => {
                    if (!Number.isInteger(item?.pin) || item.pin < 0 || item.pin >= body.frames) throw new Error('Invalid Remake keyframe pin.');
                    const image = base64(item.still, 8 * 1024 * 1024);
                    if (!image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('A Remake keyframe must be a PNG.');
                    return { pin: item.pin, still: image };
                });
                if (new Set([body.pin, ...extra.map(item => item.pin)]).size !== extra.length + 1) throw new Error('Remake keyframes need distinct pins.');
            }
        } catch (error) { writeJson(res, 400, { error: String(error) }); return; }
        try {
            const directory = join(this.options.resultsDir, publicId);
            const referencePath = join(directory, 'video-edit-reference.json');
            const description = existsSync(referencePath) ? String(JSON.parse(readFileSync(referencePath, 'utf8')).description || '') : '';
            const keepsHeadwear = !this.editReplacesHeadwear(job);
            const sha256 = createHash('sha256').update(clip).update(still).update(JSON.stringify([body.frames, body.source_frames, body.pin, body.padding]))
                .update(job.video_edit_target || '').update(description).update(job.video_edit_subjects === 'group' ? 'group' : '')
                .update(keepsHeadwear ? 'keeps-headwear' : '')
                .update(JSON.stringify(extra.map(item => [item.pin, createHash('sha256').update(item.still).digest('hex')]))).digest('hex');
            const path = join(directory, `video-edit-remake-prompt-${body.segment}.json`);
            if (existsSync(path)) {
                const cached = JSON.parse(readFileSync(path, 'utf8'));
                if (cached.sha256 === sha256 && cached.version === VIDEO_EDIT_REMAKE_PROMPT_VERSION && typeof cached.prompt === 'string') {
                    writeJson(res, 200, { prompt: cached.prompt }); return;
                }
            }
            const prompt = await (this.options.videoEditRemakePrompter || writeRemakePrompt)({
                clip: { bytes: clip, mimeType: 'video/mp4' }, frames: body.frames, sourceFrames: body.source_frames,
                padding: body.padding, pictures: [{ image: { bytes: still, mimeType: 'image/png' }, frame: body.pin },
                    // <Picture N> is the node's ref_N: the main still first, then the keyframes as sent.
                    ...extra.map(item => ({ image: { bytes: item.still, mimeType: 'image/png' }, frame: item.pin }))],
                target: job.video_edit_target || 'the subject', request: job.prompt || '', replacementDescription: description,
                ...(job.video_edit_subjects === 'group' ? { group: true } : {}),
                ...(keepsHeadwear ? { keepsHeadwear } : {}),
            }, this.providerHooks(job), body.segment);
            mkdirSync(directory, { recursive: true });
            writeFileSync(path, JSON.stringify({ prompt, sha256, version: VIDEO_EDIT_REMAKE_PROMPT_VERSION }, null, 2));
            writeJson(res, 200, { prompt });
        } catch (error) { writeJson(res, 502, { error: sanitizeVideoWorkerText(String(error), 'The Remake prompt could not be written.', 500) }); }
    }

    /** Repaint the worker's chosen source-video frame with the replacement for Viggle-Animate. */
    private async handleVideoEditStill(req: IncomingMessage, res: ServerResponse, publicId: string): Promise<void> {
        const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [publicId]);
        if (!job || job.worker_id !== this.worker?.id || publicId !== this.worker.currentJob
            || !this.workerLeaseMatches(req, job)) {
            writeJson(res, 409, { error: 'Job is not leased to this worker.' });
            return;
        }
        if (!job.source_video_path || (job.video_edit_mode || 'replace') !== 'replace') {
            writeJson(res, 409, { error: 'This job has no replacement image to repaint into its clip.' });
            return;
        }
        const mimeType = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
            writeJson(res, 400, { error: 'The frame must be a PNG, JPEG, or WebP image.' });
            return;
        }
        let frame: Buffer;
        try {
            frame = await readImageBody(req, VIDEO_KEYFRAME_MAX_BYTES);
        } catch (error) {
            writeJson(res, 413, { error: error instanceof Error ? error.message : String(error) });
            return;
        }
        if (!frame.length) {
            writeJson(res, 400, { error: 'The frame is empty.' });
            return;
        }
        // A clip that cuts between shots has each shot repainted; older workers send no shot.
        const shot = Number(req.headers['x-video-edit-shot'] || 1);
        if (!Number.isInteger(shot) || shot < 1 || shot > 64) {
            writeJson(res, 400, { error: 'The shot must be a number from 1 to 64.' });
            return;
        }
        const suffix = shot > 1 ? `-${shot}` : '';
        const directory = resolve(this.options.resultsDir, job.public_id);
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, `video-edit-frame${suffix}.png`), frame);
        const started = Date.now();
        try {
            const isolated = req.headers['x-video-edit-isolated'] === '1';
            const subjectBox = parseSubjectBox(req.headers['x-video-edit-subject-box']);
            const reference = this.editReference(job);
            const target = job.video_edit_target || 'the subject';
            const hooks = this.providerHooks(job);
            // Every member of a group target is replaced; one located head pinned 3c8ba05b's repaint to one bear.
            const group = job.video_edit_subjects === 'group';
            // Which end is the head: at 15 px the editor flipped a thrown man and the review missed it.
            const head = isolated && subjectBox && !group ? await (this.options.videoEditHeadLocator || locateVideoEditHead)(
                { bytes: frame, mimeType }, target, subjectBox, hooks) : null;
            const headWording = head ? videoEditHeadWording(head) : undefined;
            // The worker repaints its clearest shot first and names it here, after that repaint passed,
            // so every other shot dresses the replacement alike; a character's own sheet fixes the outfit.
            const outfitShot = Number(req.headers['x-video-edit-outfit-shot'] || 0);
            const sheet = videoCharacterBodySheet(reference.bytes);
            const shotStill = Number.isInteger(outfitShot) && outfitShot >= 1 && outfitShot <= 64 && outfitShot !== shot
                ? storedVideoEditStill(directory, outfitShot) : null;
            const outfit = sheet || shotStill ? { ...(sheet ? { sheet } : {}), ...(shotStill ? { shot: shotStill } : {}) } : undefined;
            const reviewTarget = headWording ? `${target} (in Image 1, ${headWording})` : target;
            const replacesHeadwear = this.editReplacesHeadwear(job);
            const extension = (still: VideoKeyframeResult) => still.mimeType === 'image/jpeg' ? 'jpg' : still.mimeType.split('/')[1];
            // The isolated worker waits eight minutes for this response.
            const budgetEnd = started + 420_000;
            const draw = async (round: number, alternateOnly = false): Promise<{ still: VideoKeyframeResult; review?: EditReview }> => {
                const still = videoEditStillWithEffects(await (this.options.videoEditStillGenerator || createVideoEditStill)(
                    { bytes: frame, mimeType },
                    reference,
                    target,
                    job.video_replacement_prompt || job.prompt,
                    // Usage events are keyed by attempt, so each shot and round reserves all editor attempts.
                    { serviceTier: configuredVideoOpenAIServiceTier(), ...hooks, isolated, ...(group ? { group } : {}),
                        replacesHeadwear,
                        ...(outfit ? { outfit } : {}),
                        ...(isolated && subjectBox ? { subjectBox, ...(headWording ? { headWording } : {}) } : {}),
                        ...(isolated && req.headers['x-video-edit-close-up'] === '1' ? { closeUp: true } : {}),
                        attemptOffset: (shot - 1) * VIDEO_EDIT_STILL_ATTEMPTS + round * VIDEO_EDIT_STILL_ROUND_ATTEMPTS,
                        ...(round ? { alternateOnly, deadline: budgetEnd - 60_000 } : {}) },
                ), job.video_edit_effects || '');
                let review: EditReview | undefined;
                if (isolated || still.provider !== 'openai') {
                    review = validateEditReview(await (this.options.videoEditReviewer || reviewVideoEdit)(
                        reviewTarget, reference, [{ source: { bytes: frame, mimeType }, edited: still }],
                        'still', hooks, shot + round * 64, job.video_replacement_prompt || job.prompt || ''));
                    writeFileSync(join(directory, `video-edit-still-review${suffix}${round ? `-${round + 1}` : ''}.json`),
                        JSON.stringify(review, null, 2));
                }
                writeFileSync(join(directory, `video-edit-still${suffix}.${extension(still)}`), still.bytes);
                return { still, review };
            };
            let drawn = await draw(0);
            // A rejected still is usually one bad draw: in f2968aee Gemini drew the replacement at half the
            // source subject's height, while four test redraws of that frame kept the source scale. Isolated
            // edits draw once more when time allows, going straight to Gemini when it drew the rejected still.
            if (drawn.review && !drawn.review.accepted && isolated && budgetEnd - Date.now() >= 150_000) {
                writeFileSync(join(directory, `video-edit-still-rejected${suffix}.${extension(drawn.still)}`), drawn.still.bytes);
                console.log(`[Video] Drawing the replacement still again for ${job.public_id} shot ${shot}: ${drawn.review.reason}`);
                try {
                    drawn = await draw(1, drawn.still.provider !== 'openai');
                } catch (error) {
                    // A failed second draw leaves the first rejection as the answer, not a retryable outage.
                    if (error instanceof VideoUsagePersistenceError) throw error;
                    console.warn(`[Video] The second replacement still for ${job.public_id} failed.`, error);
                }
            }
            const { still, review } = drawn;
            if (review && !review.accepted) {
                await this.recordMetricSpan(job.public_id, {
                    source: 'broker', name: 'video_edit_still', duration_seconds: (Date.now() - started) / 1000,
                    metadata: { status: 'error' },
                });
                writeJson(res, 422, { error: `Replacement pose/identity check failed: ${review.reason}`, reason_code: 'edit_quality' });
                return;
            }
            const path = join(directory, `video-edit-still${suffix}.${extension(still)}`);
            await this.recordMetricSpan(job.public_id, {
                source: 'broker', name: 'video_edit_still', duration_seconds: (Date.now() - started) / 1000,
                metadata: { status: 'ok' },
            });
            writeImage(res, path, still.mimeType, { 'x-video-edit-still-model': still.model });
        } catch (error) {
            const moderation = isModerationFailure(error)
                || (error instanceof VideoKeyframeError && error.code === 'moderation');
            console.warn(`[Video] Repainting the edit frame for ${job.public_id} failed; isolated edits stop before animation.`, error);
            await this.recordMetricSpan(job.public_id, {
                source: 'broker', name: 'video_edit_still', duration_seconds: (Date.now() - started) / 1000,
                metadata: { status: 'error' },
            });
            writeJson(res, moderation ? 422 : 502, {
                error: sanitizeVideoWorkerText(String(error instanceof Error ? error.message : error),
                    'The repaint service failed.', 500),
                reason_code: moderation ? 'moderation' : 'provider_error',
            });
        }
    }

    private async handleWorkerHttp(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
        if (await this.handleImageWorkerHttp(req, res, url)) return;
        const fetchedVideo = /^\/v1\/worker\/source-videos\/([0-9a-f-]+)$/.exec(url.pathname);
        if (fetchedVideo && req.method === 'PUT') {
            await this.receiveWorkerSourceVideo(req, res, fetchedVideo[1]);
            return;
        }
        const recovery = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/recovery\/(plan|local-plan|soundtrack|music-brief|music-edit|image|continuity|review|checkpoint|quality)$/.exec(url.pathname);
        if (recovery && req.method === 'POST') {
            await this.handleRecovery(req, res, recovery[1], recovery[2]);
            return;
        }
        const planning = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/plan$/.exec(url.pathname);
        if (planning && req.method === 'POST') {
            const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [planning[1]]);
            if (!job || job.worker_id !== this.worker?.id || planning[1] !== this.worker.currentJob
                || !this.workerLeaseMatches(req, job)) {
                writeJson(res, 409, { error: 'Job is not leased to this worker.' });
                return;
            }
            if (job.planner_json) {
                const plan = JSON.parse(job.planner_json);
                writeJson(res, 200, {
                    plan,
                    plan_identity: segmentKeyframePlanIdentity(plan),
                    planner_model: job.planner_model || VIDEO_PLANNER_MODEL,
                    cached: true,
                });
                return;
            }
            try {
                const prepared = await this.ensurePlan(job, true);
                await this.storePlanEstimate(job, prepared.plan);
                writeJson(res, 200, {
                    plan: prepared.plan,
                    plan_identity: segmentKeyframePlanIdentity(prepared.plan),
                    planner_model: prepared.plannerModel,
                    cached: false,
                });
            } catch (error) {
                if (error instanceof FrontierPlannerRejectedError) {
                    console.log(
                        `Frontier planner routed ${job.public_id} to the local planner (${error.reasonCode}).`,
                    );
                } else {
                    console.warn(`Frontier planning failed for ${job.public_id}`, error);
                }
                writeJson(res, 502, {
                    error: error instanceof Error ? error.message : String(error),
                    fallback: 'local',
                    ...(error instanceof FrontierPlannerRejectedError ? {
                        disposition: 'reject',
                        reason_code: error.reasonCode,
                        // The local planner re-derives speech from the raw prompt alone and
                        // reads a bare assertion as visual direction. Hand it the frontier
                        // dialogue contract so both ends agree on what is spoken.
                        ...(error.promptAnalysis ? { prompt_analysis: error.promptAnalysis } : {}),
                    } : {}),
                });
            }
            return;
        }
        const localPlanning = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/local-plan$/.exec(url.pathname);
        if (localPlanning && req.method === 'POST') {
            let job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [localPlanning[1]]);
            if (!job || job.worker_id !== this.worker?.id || localPlanning[1] !== this.worker.currentJob
                || !this.workerLeaseMatches(req, job)) {
                writeJson(res, 409, { error: 'Job is not leased to this worker.' });
                return;
            }
            if (job.planner_json && !cachedFrontierRejection(job.planner_model)) {
                writeJson(res, 409, { error: 'A completed screenplay is already stored for this job.' });
                return;
            }
            try {
                const body = await readJson(req, 512 * 1024);
                const plan = body?.plan;
                const warnings = validateLocalVideoPlanForKeyframe(
                    plan,
                    job.model,
                    job.prompt,
                    job.requested_duration_seconds,
                );
                for (const warning of warnings) {
                    console.warn(
                        `Local screenplay for ${job.public_id} misses a frontier contract (${warning}); `
                        + 'storing it anyway so identity continuity frames stay available.',
                    );
                }
                if (job.source_audio_seconds) pinVideoPlanToAudio(plan, job.source_audio_seconds, parseVideoSourceAudioLyrics(job.source_audio_lyrics_json));
                const estimate = await this.plannedRuntimeEstimate(job, plan);
                const now = nowSeconds();
                await this.run(
                    `UPDATE video_jobs SET planner_json = ?, planner_model = ?, planner_fingerprint = ?,
                     estimate_low_seconds = ?, estimate_high_seconds = ?, estimate_ready = 1,
                     initial_estimate_low_seconds = COALESCE(initial_estimate_low_seconds, ?),
                     initial_estimate_high_seconds = COALESCE(initial_estimate_high_seconds, ?),
                     initial_estimate_recorded_at = COALESCE(initial_estimate_recorded_at, ?),
                     updated_at = ? WHERE public_id = ? AND status IN (${ACTIVE_SQL})`,
                    [
                        JSON.stringify(plan),
                        LOCAL_VIDEO_PLANNER_MODEL,
                        LOCAL_VIDEO_PLANNER_MODEL,
                        estimate.low,
                        estimate.high,
                        estimate.low,
                        estimate.high,
                        now,
                        now,
                        job.public_id,
                    ],
                );
                job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [localPlanning[1]]) || job;
                writeJson(res, 200, {
                    ok: true,
                    planner_model: LOCAL_VIDEO_PLANNER_MODEL,
                    plan_identity: segmentKeyframePlanIdentity(plan),
                    warnings,
                    job: (await this.views([job]))[0],
                });
            } catch (error) {
                console.warn(`Local screenplay upload failed for ${job.public_id}`, error);
                writeJson(res, 400, {
                    error: error instanceof Error ? error.message : String(error),
                });
            }
            return;
        }
        const sourceVideo = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/source-video$/.exec(url.pathname);
        if (sourceVideo && req.method === 'POST') {
            const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [sourceVideo[1]]);
            if (!job || job.worker_id !== this.worker?.id || sourceVideo[1] !== this.worker.currentJob
                || !this.workerLeaseMatches(req, job)) {
                writeJson(res, 409, { error: 'Job is not leased to this worker.' });
            } else if (!job.source_video_path || !existsSync(job.source_video_path)) {
                writeJson(res, 404, { error: 'The source video is unavailable.' });
            } else {
                writeImage(res, job.source_video_path, 'application/octet-stream', {});
            }
            return;
        }
        const sourceAudio = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/source-audio$/.exec(url.pathname);
        if (sourceAudio && req.method === 'POST') {
            const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [sourceAudio[1]]);
            if (!job || job.worker_id !== this.worker?.id || sourceAudio[1] !== this.worker.currentJob
                || !this.workerLeaseMatches(req, job)) {
                writeJson(res, 409, { error: 'Job is not leased to this worker.' });
            } else if (!job.source_audio_path || !existsSync(job.source_audio_path)) {
                writeJson(res, 404, { error: 'The song is unavailable.' });
            } else {
                writeImage(res, job.source_audio_path, 'audio/wav', {});
            }
            return;
        }
        const editReference = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/video-edit-reference$/.exec(url.pathname);
        if (editReference && req.method === 'POST') {
            await this.handleVideoEditReference(req, res, editReference[1]);
            return;
        }
        const editReview = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/video-edit-review$/.exec(url.pathname);
        if (editReview && req.method === 'POST') {
            await this.handleVideoEditReview(req, res, editReview[1]); return;
        }
        const editRemakePrompt = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/video-edit-remake-prompt$/.exec(url.pathname);
        if (editRemakePrompt && req.method === 'POST') {
            await this.handleVideoEditRemakePrompt(req, res, editRemakePrompt[1]); return;
        }
        const editStill = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/video-edit-still$/.exec(url.pathname);
        if (editStill && req.method === 'POST') {
            await this.handleVideoEditStill(req, res, editStill[1]);
            return;
        }
        const sourceImage = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/source-image$/.exec(url.pathname);
        if (sourceImage && req.method === 'POST') {
            const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [sourceImage[1]]);
            if (!job || job.worker_id !== this.worker?.id || sourceImage[1] !== this.worker.currentJob
                || !this.workerLeaseMatches(req, job)) {
                writeJson(res, 409, { error: 'Job is not leased to this worker.' });
                return;
            }
            if (job.source_image_composition !== 'local_qwen' && !job.source_video_path) {
                writeJson(res, 409, { error: 'This job does not require local Qwen source-image composition.' });
                return;
            }
            const role = url.searchParams.get('role');
            const path = role === 'attached' ? job.source_image_composite_path : job.source_image_path;
            const mimeType = role === 'attached' ? job.source_image_composite_mime : job.source_image_mime;
            if (role !== 'base' && role !== 'attached') {
                writeJson(res, 400, { error: 'Source-image role must be base or attached.' });
                return;
            }
            if (!path || !mimeType || !existsSync(path) || !statSync(path).isFile()) {
                writeJson(res, 404, { error: `The ${role} source image is unavailable.` });
                return;
            }
            writeImage(res, path, mimeType, {
                'x-video-source-image-role': role,
                'x-video-source-image-provider': 'local-qwen',
            });
            return;
        }
        const keyframe = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/keyframe$/.exec(url.pathname);
        if (keyframe && req.method === 'POST') {
            let job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [keyframe[1]]);
            if (!job || job.worker_id !== this.worker?.id || keyframe[1] !== this.worker.currentJob
                || !this.workerLeaseMatches(req, job)) {
                writeJson(res, 409, { error: 'Job is not leased to this worker.' });
                return;
            }
            const segmentValue = url.searchParams.get('segment');
            const segmentIndex = segmentValue === null ? 1 : Number(segmentValue);
            if (!Number.isInteger(segmentIndex) || segmentIndex < 1 || segmentIndex > 64) {
                writeJson(res, 400, { error: 'Segment must be an integer from 1 through 64.' });
                return;
            }
            if (segmentIndex > 1) {
                if (!job.planner_json) {
                    writeJson(res, 409, { error: 'A screenplay is required before generating segment frames.' });
                    return;
                }
                const aspectValue = url.searchParams.get('aspect') || '16:9';
                if (!VIDEO_KEYFRAME_ASPECT_RATIOS.includes(aspectValue as VideoKeyframeAspectRatio)) {
                    writeJson(res, 400, { error: 'Unsupported segment-frame aspect ratio.' });
                    return;
                }
                const plan = JSON.parse(job.planner_json);
                const suppliedPlanIdentity = req.headers['x-video-plan-identity'];
                if (suppliedPlanIdentity !== segmentKeyframePlanIdentity(plan)) {
                    writeJson(res, 409, {
                        error: 'Worker screenplay does not match the broker-approved screenplay.',
                        reason_code: 'plan_mismatch',
                    });
                    return;
                }
                if (!derivedSegmentKeyframePlan(plan, segmentIndex)) {
                    res.writeHead(204, { 'cache-control': 'no-store' });
                    res.end();
                    return;
                }
                try {
                    const deliveryStarted = Date.now();
                    let stored = await this.get<SegmentKeyframeRow>(
                        'SELECT * FROM video_segment_keyframes WHERE job_public_id = ? AND segment_index = ?',
                        [job.public_id, segmentIndex],
                    );
                    const cached = Boolean(stored?.path && existsSync(stored.path));
                    const joined = !cached && this.segmentKeyframeInFlight.has(`${job.public_id}:${segmentIndex}`);
                    let deliveryStatus: 'ok' | 'error' | 'skipped' = 'skipped';
                    if (!cached) {
                        await this.ensureSegmentKeyframe(
                            job,
                            plan,
                            segmentIndex,
                            aspectValue as VideoKeyframeAspectRatio,
                            true,
                            'on_demand',
                        );
                        stored = await this.get<SegmentKeyframeRow>(
                            'SELECT * FROM video_segment_keyframes WHERE job_public_id = ? AND segment_index = ?',
                            [job.public_id, segmentIndex],
                        );
                    }
                    if (!stored?.path || !stored.mime_type || !existsSync(stored.path)) {
                        await this.recordMetricSpan(keyframe[1], {
                            source: 'broker',
                            name: 'segment_keyframe_delivery_wait',
                            segment_index: segmentIndex,
                            duration_seconds: (Date.now() - deliveryStarted) / 1000,
                            metadata: { cached, joined, status: deliveryStatus },
                        }).catch(error => console.warn(
                            `Could not store segment-frame delivery timing for ${keyframe[1]}`,
                            error,
                        ));
                        res.writeHead(204, { 'cache-control': 'no-store' });
                        res.end();
                        return;
                    }
                    deliveryStatus = 'ok';
                    await this.recordMetricSpan(keyframe[1], {
                        source: 'broker',
                        name: 'segment_keyframe_delivery_wait',
                        segment_index: segmentIndex,
                        duration_seconds: (Date.now() - deliveryStarted) / 1000,
                        metadata: { cached, joined, status: deliveryStatus },
                    }).catch(error => console.warn(
                        `Could not store segment-frame delivery timing for ${keyframe[1]}`,
                        error,
                    ));
                    writeImage(res, stored.path, stored.mime_type, {
                        'x-video-keyframe-provider': stored.provider || 'frontier-image',
                        'x-video-keyframe-model': stored.model || 'unknown',
                        'x-video-keyframe-cached': cached ? 'true' : 'false',
                        'x-video-keyframe-segment': String(segmentIndex),
                    });
                } catch (error) {
                    console.warn(`Derived frame generation failed for ${keyframe[1]} segment ${segmentIndex}`, error);
                    writeJson(res, 502, {
                        error: error instanceof Error ? error.message : String(error),
                        fallback: 't2v',
                    });
                }
                return;
            }
            if (job.source_image_composition === 'local_qwen') {
                writeJson(res, 409, {
                    error: 'This starting image requires local Qwen composition.',
                    fallback: 'local_qwen',
                });
                return;
            }
            if (job.source_image_path && job.source_image_mime && existsSync(job.source_image_path)) {
                writeImage(res, job.source_image_path, job.source_image_mime, {
                    'x-video-keyframe-provider': 'user-attachment',
                    'x-video-keyframe-model': 'none',
                    'x-video-keyframe-cached': 'true',
                });
                return;
            }
            if (!job.planner_json) {
                writeJson(res, 409, { error: 'A screenplay is required before generating a first frame.', fallback: 'local' });
                return;
            }
            const plan = JSON.parse(job.planner_json);
            if (plan?.keyframe?.recommended !== true) {
                res.writeHead(204, { 'cache-control': 'no-store' });
                res.end();
                return;
            }
            try {
                const cached = Boolean(job.keyframe_path && job.keyframe_mime);
                if (!job.keyframe_path || !job.keyframe_mime) {
                    await this.ensureKeyframe(job, plan, true);
                    job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [keyframe[1]]);
                }
                if (!job?.keyframe_path || !job.keyframe_mime) {
                    throw new Error('First-frame generation completed without an image.');
                }
                writeImage(res, job.keyframe_path, job.keyframe_mime, {
                    'x-video-keyframe-provider': job.keyframe_provider || 'frontier-image',
                    'x-video-keyframe-model': job.keyframe_model || 'unknown',
                    'x-video-keyframe-cached': cached ? 'true' : 'false',
                });
            } catch (error) {
                console.warn(`Frontier first-frame generation failed for ${keyframe[1]}`, error);
                writeJson(res, 502, {
                    error: error instanceof Error ? error.message : String(error),
                    fallback: 'local',
                });
            }
            return;
        }
        const metricsUpload = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/metrics$/.exec(url.pathname);
        if (metricsUpload && req.method === 'PUT') {
            const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [metricsUpload[1]]);
            if (!job || job.worker_id !== this.worker?.id || metricsUpload[1] !== this.worker.currentJob
                || !this.workerLeaseMatches(req, job)
                || !ACTIVE_VIDEO_STATUSES.includes(job.status)) {
                writeJson(res, 409, { error: 'Job is not leased to this worker.' });
                return;
            }
            try {
                await this.storeWorkerMetrics(job, await readJson(req, 2 * 1024 * 1024));
                writeJson(res, 200, { ok: true });
            } catch (error) {
                writeJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
            }
            return;
        }
        const upload = /^\/v1\/worker\/jobs\/([0-9a-f-]+)\/result$/.exec(url.pathname);
        if (!upload || req.method !== 'PUT') {
            writeJson(res, 404, { error: 'Not found.' });
            return;
        }
        const job = await this.get<JobRow>('SELECT * FROM video_jobs WHERE public_id = ?', [upload[1]]);
        if (!job || job.worker_id !== this.worker?.id || upload[1] !== this.worker.currentJob
            || !this.workerLeaseMatches(req, job)) {
            writeJson(res, 409, { error: 'Job is not leased to this worker.' });
            return;
        }
        const expectedLength = Number(req.headers['content-length'] || 0);
        if (!expectedLength || expectedLength > VIDEO_RESULT_MAX_BYTES) {
            writeJson(res, 413, { error: 'Result exceeds the delivery upload limit.' });
            return;
        }
        const expectedHash = String(req.headers['x-content-sha256'] || '').toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(expectedHash)) {
            writeJson(res, 400, { error: 'Missing or invalid SHA-256.' });
            return;
        }
        const directory = resolve(this.options.resultsDir, upload[1]);
        mkdirSync(directory, { recursive: true });
        const temporary = join(directory, 'result.mp4.part');
        const destination = join(directory, 'result.mp4');
        rmSync(temporary, { force: true });
        const hash = createHash('sha256');
        let bytes = 0;
        const meter = new Transform({
            transform(chunk, _encoding, callback) {
                bytes += chunk.length;
                hash.update(chunk);
                callback(null, chunk);
            },
        });
        try {
            await pipeline(req, meter, createWriteStream(temporary, { flags: 'wx' }));
            const actualHash = hash.digest('hex');
            if (bytes !== expectedLength || bytes > VIDEO_RESULT_MAX_BYTES || actualHash !== expectedHash) {
                unlinkSync(temporary);
                writeJson(res, 400, { error: 'Result length or checksum mismatch.' });
                return;
            }
            rmSync(destination, { force: true });
            renameSync(temporary, destination);
            await this.run(
                `UPDATE video_jobs SET result_path = ?, result_sha256 = ?, result_bytes = ?,
                 status = 'uploading', stage = 'Upload received', updated_at = ? WHERE public_id = ?`,
                [destination, actualHash, bytes, nowSeconds(), upload[1]],
            );
            writeJson(res, 200, { ok: true, bytes, sha256: actualHash });
        } catch (error) {
            rmSync(temporary, { force: true });
            throw error;
        }
    }

    private workerLeaseMatches(req: IncomingMessage, job: JobRow): boolean {
        if (!job.lease_token) return true;
        const supplied = req.headers['x-video-lease'];
        return supplied === undefined || supplied === job.lease_token;
    }

    /**
     * Delivered videos for one server, newest first. Media is not served here: the
     * broker deletes results after a day, so bots play the Discord delivery instead.
     */
    private async gallery(params: URLSearchParams): Promise<{ videos: VideoGalleryEntry[] }> {
        const guildId = params.get('guild_id');
        const variants = (params.get('variants') || '').split(',').map(value => value.trim()).filter(Boolean).slice(0, 20);
        if (!guildId || !variants.length) return { videos: [] };
        const rows = await this.all<JobRow>(
            `SELECT * FROM video_jobs
             WHERE guild_id = ? AND status = 'delivered'
             AND command_variant IN (${variants.map(() => '?').join(',')})
             ORDER BY id DESC LIMIT 5000`,
            [guildId, ...variants],
        );
        return { videos: rows.map(row => ({
            id: row.public_id,
            model: row.model,
            command_variant: row.command_variant,
            prompt: row.prompt,
            planned_intent: plannedIntent(row),
            prompt_tease: row.prompt_tease,
            requester_id: row.requester_id,
            channel_id: row.channel_id,
            status_message_id: row.status_message_id,
            delivery_message_id: row.delivery_message_id || null,
            delivered_at: row.delivered_at ?? null,
        })) };
    }

    private async cleanupFiles(): Promise<void> {
        const cutoff = nowSeconds() - 24 * 60 * 60;
        const images = await this.all<ImageJobRow>(
            `SELECT * FROM image_jobs WHERE status IN ('delivered','failed')
             AND COALESCE(notified_at, completed_at, updated_at) < ?
             AND (result_path IS NOT NULL OR reference_json != '[]')`,
            [cutoff],
        );
        for (const row of images) {
            rmSync(resolve(this.options.resultsDir, 'images', row.public_id), { recursive: true, force: true });
            await this.run(
                `UPDATE image_jobs SET result_path = NULL, reference_json = '[]', updated_at = ? WHERE public_id = ?`,
                [nowSeconds(), row.public_id],
            );
        }
        const rows = await this.all<JobRow>(
            `SELECT * FROM video_jobs
             WHERE status IN ('ready','delivered','failed','cancelled')
             AND COALESCE(delivered_at, completed_at, updated_at) < ?
             AND (result_path IS NOT NULL OR source_image_path IS NOT NULL OR source_audio_path IS NOT NULL OR source_video_path IS NOT NULL OR keyframe_path IS NOT NULL)`,
            [cutoff],
        );
        for (const row of rows) {
            try {
                // Originals can be nested several levels below the job, including failed jobs with no result.
                rmSync(resolve(this.options.resultsDir, row.public_id), { recursive: true, force: true });
            } catch (error) {
                console.warn(`Could not clean video result ${row.public_id}`, error);
                continue;
            }
            await this.run('DELETE FROM video_segment_keyframes WHERE job_public_id = ?', [row.public_id]);
            await this.run(
                `UPDATE video_jobs SET result_path = NULL, source_image_path = NULL, source_image_composite_path = NULL,
                 source_references_json = NULL, source_audio_path = NULL, source_video_path = NULL, keyframe_path = NULL,
                 updated_at = ? WHERE public_id = ?`,
                [nowSeconds(), row.public_id],
            );
        }
    }
}

export function videoBrokerOptionsFromEnvironment(): BrokerOptions {
    const settings = loadVideoSettings();
    const botToken = settings.botToken;
    const workerToken = settings.workerToken;
    if (!botToken || !workerToken) {
        throw new Error('VIDEO_BROKER_BOT_TOKEN and VIDEO_BROKER_WORKER_TOKEN are required.');
    }
    return {
        host: settings.brokerHost,
        port: settings.brokerPort,
        dbPath: settings.brokerDb,
        resultsDir: settings.resultsDir,
        botToken,
        workerToken,
        preplanQueuedJobs: process.env.VIDEO_PREPLAN_QUEUED !== '0',
        recoveryEnabled: true,
    };
}

async function main(): Promise<void> {
    const broker = new VideoBroker(videoBrokerOptionsFromEnvironment());
    await broker.start();
    const stop = async () => {
        await broker.stop();
        process.exit(0);
    };
    process.once('SIGINT', () => void stop());
    process.once('SIGTERM', () => void stop());
}

// PM2's fork container remains argv[1], so pm_id is the reliable entrypoint signal there.
if (process.env.pm_id !== undefined
    || (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)) {
    main().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}
