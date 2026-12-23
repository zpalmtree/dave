import assert from 'node:assert/strict';
import test from 'node:test';
import { approvedRecoveryContract, truncateAutomaticVideoPlan } from '../dist/VideoRecovery.js';
import { prepareRecoveryPlan, prepareRecoveryPlanWithMuseFallback } from '../dist/VideoRecoveryService.js';
import { config } from '../dist/Config.js';
import { VideoPlannerRequestLimitError } from '../dist/VideoUsage.js';

import { Commands } from '../dist/CommandDeclarations.js';
import {
    canViewGlobalVideoQueue,
    formatVideoJob,
    formatVideoStatusPost,
    formatGlobalVideoQueueJob,
    formatVideoRuntime,
    globalVideoQueueChunks,
    globalVideoQueueEmbeds,
    initialVideoRequestStatus,
    isVideoCancellationReaction,
    OALGO_VIDEO_PLANNER_GUIDANCE,
    completedVideoAttachmentName,
    completedVideoPost,
    failedVideoPost,
    fetchEarlierVideoReplyChain,
    singleVideoResponderGate,
    videoPromptFromMessages,
    videoPromptPlainText,
    videoReplyChainGuidance,
    videoJobDirection,
    videoSourceImageFromMessage,
    videoClipSourceImageFromMessage,
    videoClipFromMessages,
    videoAttachmentImageFromMessages,
    parseVideoReplacement,
    videoSourceImageFromMessages,
    videoPollDelayMs,
    VIDEO_CANCEL_REACTION,
} from '../dist/VideoGeneration.js';
import {
    VIDEO_DISCORD_BASELINE_UPLOAD_BYTES,
    VIDEO_DISCORD_TIER_2_UPLOAD_BYTES,
    VIDEO_DISCORD_TIER_3_UPLOAD_BYTES,
    VIDEO_IMAGE_ONLY_AUTO_PROMPT,
    VIDEO_MODELS,
    discordVideoUploadLimitBytes,
    isVideoModel,
    parsePauseDuration,
    requestedVideoDurationSeconds,
    sanitizeVideoWorkerText,
    videoPromptContentNumbers,
    VIDEO_PLANNER_GUIDANCE_MAX_CHARS,
} from '../dist/VideoProtocol.js';
import {
    VIDEO_DURATION_DISCIPLINE_INSTRUCTIONS,
    VIDEO_PLAN_SCHEMA,
    VIDEO_PROMPT_ANALYSIS_SCHEMA,
    VIDEO_PROMPT_ANALYZER_INSTRUCTIONS,
    VIDEO_SINGLE_PASS_INSTRUCTIONS,
    VIDEO_SINGLE_PASS_SCHEMA,
    VIDEO_PLANNER_INSTRUCTIONS,
    VIDEO_PLANNER_FAST_MODEL,
    VIDEO_PLANNER_GEMINI_SCHEMA_MODE,
    VIDEO_PLANNER_MODEL,
    VIDEO_PLANNER_PRIMARY_MODEL,
    UNIQUE_US_PRESIDENTS,
    FrontierPlannerRejectedError,
    compileBestEffortFrontierVideoPlan,
    normalizedDialogueLanguage,
    createFrontierVideoPlan,
    geminiCompatibleResponseSchema,
    configuredVideoPlannerStrategy,
    configuredVideoPlannerVariant,
    configuredPrimaryVideoPlannerOptions,
    expandExhaustiveSequentialPlan,
    reconcileFrontierKeyframeMotionGeometry,
    stageFrontierDialogueVisually,
    stripDialogueCuesFromVisual,
    stripDialogueCuesFromPlanVisuals,
    stageFrontierVisibleText,
    validateFrontierVideoPlanForKeyframe,
    validateLocalVideoPlanForKeyframe,
    videoPlannerFingerprint,
    videoPlannerPromptCacheFields,
} from '../dist/VideoFrontierPlanner.js';
import {
    buildVideoKeyframePrompt,
    buildVideoKeyframeReviewPrompt,
    VIDEO_KEYFRAME_FALLBACK_MODEL,
    VIDEO_KEYFRAME_FAST_GATE_HEDGE_DELAY_MS,
    VIDEO_KEYFRAME_FAST_LITE_MODEL,
    VIDEO_KEYFRAME_FAST_MODEL,
    VIDEO_KEYFRAME_MODEL,
    VIDEO_KEYFRAME_REVIEW_MODEL,
    VIDEO_KEYFRAME_REVIEW_TIMEOUT_MS,
    configuredVideoKeyframeStrategy,
    configuredVideoKeyframeVariant,
    createFrontierVideoKeyframe,
    geminiNoImageDetail,
    isRetryableVideoKeyframeGenerationFailure,
    videoKeyframeReviewDetail,
} from '../dist/VideoKeyframeProvider.js';
import {
    VIDEO_SEGMENT_KEYFRAME_PLANNER_MODEL,
    videoSegmentKeyframeTargetIndexes,
} from '../dist/VideoSegmentKeyframePlanner.js';
import { OALGO_PHOTOREAL_KEYFRAME } from '../dist/VideoBroker.js';
import { recoveryReferenceRole } from '../dist/VideoCharacterContinuity.js';

test('video pause durations default to six hours and enforce safe limits', () => {
    assert.equal(parsePauseDuration(undefined), 6 * 60 * 60);
    assert.equal(parsePauseDuration('90m'), 90 * 60);
    assert.equal(parsePauseDuration('2d'), 2 * 24 * 60 * 60);
    assert.throws(() => parsePauseDuration('30s'), /look like/);
    assert.throws(() => parsePauseDuration('8d'), /between 1 minute and 7 days/);
});

test('explicit total video durations are extracted without mistaking shot timing for runtime', () => {
    assert.equal(
        requestedVideoDurationSeconds(
            'Create a 15-second fast-paced character creation timelapse in a drawing interface.',
        ),
        15,
    );
    assert.equal(requestedVideoDurationSeconds('Video duration: 12.5 seconds.'), 12.5);
    assert.equal(requestedVideoDurationSeconds('Produce a 2-minute short film.'), 120);
    assert.equal(
        requestedVideoDurationSeconds(
            '0:00-0:02 rough sketch; 0:02-0:11 color; 0:11-0:15 final polish.',
        ),
        15,
    );
    assert.equal(
        requestedVideoDurationSeconds('Hold for 5 seconds, then make a 15-second video.'),
        15,
    );
    assert.equal(requestedVideoDurationSeconds('Wait 5 seconds before the character moves.'), null);
});

test('Discord video delivery limits follow the guild boost tier', () => {
    assert.equal(discordVideoUploadLimitBytes(undefined), VIDEO_DISCORD_BASELINE_UPLOAD_BYTES);
    assert.equal(discordVideoUploadLimitBytes(0), VIDEO_DISCORD_BASELINE_UPLOAD_BYTES);
    assert.equal(discordVideoUploadLimitBytes(1), VIDEO_DISCORD_BASELINE_UPLOAD_BYTES);
    assert.equal(discordVideoUploadLimitBytes(2), VIDEO_DISCORD_TIER_2_UPLOAD_BYTES);
    assert.equal(discordVideoUploadLimitBytes(3), VIDEO_DISCORD_TIER_3_UPLOAD_BYTES);
});

test('fast segment frame planning targets only independently generated hard cuts', () => {
    assert.equal(VIDEO_SEGMENT_KEYFRAME_PLANNER_MODEL, 'gemini-3.8-flash');
    assert.deepEqual(videoSegmentKeyframeTargetIndexes({
        segments: [
            { transition: 'start' },
            { transition: 'continue' },
            { transition: 'cut' },
            { transition: 'dissolve' },
        ],
    }), [3, 4]);
});

test('video delivery polling is fast only while work is active', () => {
    const idle = {
        worker_online: true,
        worker_busy: false,
        worker_id: 'worker',
        current_job: null,
        paused_until: null,
        queued: 0,
    };
    assert.equal(videoPollDelayMs([], idle), 15_000);
    assert.equal(videoPollDelayMs([], { ...idle, preparation_busy: true }), 3_000);
    assert.equal(videoPollDelayMs([], { ...idle, active_jobs: 1 }), 3_000);
    assert.equal(videoPollDelayMs([{}], idle), 3_000);
});

test('only a video job caller can use its cancellation reaction', () => {
    const reaction = emoji => ({ emoji: { name: emoji } });
    const user = id => ({ id });

    assert.equal(VIDEO_CANCEL_REACTION, '❌');
    assert.equal(isVideoCancellationReaction(reaction('❌'), user('caller'), 'caller'), true);
    assert.equal(isVideoCancellationReaction(reaction('❌'), user('someone-else'), 'caller'), false);
    assert.equal(isVideoCancellationReaction(reaction('👍'), user('caller'), 'caller'), false);
});

test('video planner requests share stable cache routing without retaining prompts by default', () => {
    const analysis = videoPlannerPromptCacheFields('prompt_analysis', {});
    const screenplay = videoPlannerPromptCacheFields('screenplay_repair', {});
    assert.match(analysis.prompt_cache_key, /^video-analysis-[0-9a-f]{32}$/);
    assert.match(screenplay.prompt_cache_key, /^video-screenplay-[0-9a-f]{32}$/);
    assert.equal(analysis.prompt_cache_retention, undefined);
    assert.equal(
        videoPlannerPromptCacheFields('screenplay', { VIDEO_PROMPT_CACHE_24H: '1' }).prompt_cache_retention,
        '24h',
    );
});

test('fast planner and reasoning variants are explicit and fingerprinted', () => {
    assert.deepEqual(configuredVideoPlannerVariant({}), {
        plannerModel: VIDEO_PLANNER_MODEL,
        analysisReasoningEffort: 'high',
        screenplayReasoningEffort: 'high',
    });
    assert.deepEqual(configuredVideoPlannerVariant({}, 'single-pass'), {
        plannerModel: VIDEO_PLANNER_MODEL,
        analysisReasoningEffort: 'low',
        screenplayReasoningEffort: 'low',
    });
    assert.deepEqual(configuredVideoPlannerVariant({
        VIDEO_PLANNER_ANALYSIS_EFFORT: 'high',
        VIDEO_PLANNER_SCREENPLAY_EFFORT: 'high',
    }, 'single-pass'), {
        plannerModel: VIDEO_PLANNER_MODEL,
        analysisReasoningEffort: 'high',
        screenplayReasoningEffort: 'high',
    });
    const fast = configuredVideoPlannerVariant({
        VIDEO_PLANNER_MODEL: VIDEO_PLANNER_FAST_MODEL,
        VIDEO_PLANNER_ANALYSIS_EFFORT: 'low',
        VIDEO_PLANNER_SCREENPLAY_EFFORT: 'medium',
    });
    assert.deepEqual(fast, {
        plannerModel: VIDEO_PLANNER_FAST_MODEL,
        analysisReasoningEffort: 'low',
        screenplayReasoningEffort: 'medium',
    });
    assert.notEqual(
        videoPlannerFingerprint(),
        videoPlannerFingerprint(
            fast.plannerModel,
            fast.analysisReasoningEffort,
            fast.screenplayReasoningEffort,
        ),
    );
    assert.equal(VIDEO_PLANNER_GEMINI_SCHEMA_MODE, 'compatible-structured-v1');
    assert.equal(configuredVideoPlannerStrategy('483470443001413675', {}), 'single-pass');
    assert.equal(configuredVideoPlannerStrategy('other-channel', {}), 'single-pass');
    assert.equal(configuredVideoPlannerStrategy('other-channel', {
        VIDEO_PLANNER_STRATEGY: 'single-pass',
    }), 'single-pass');
    assert.equal(configuredVideoPlannerStrategy('483470443001413675', {
        VIDEO_PLANNER_STRATEGY: 'two-pass',
    }), 'two-pass');
    assert.equal(configuredVideoPlannerStrategy('other-channel', {
        VIDEO_PLANNER_STRATEGY: 'hybrid-single-pass',
    }), 'hybrid-single-pass');
    assert.equal(configuredVideoPlannerStrategy('outside-old-canary', {
        VIDEO_PLANNER_CANARY_CHANNELS: 'canary-one, canary-two',
    }), 'single-pass');
});

test('production video routing uses the reviewed Fable configuration and keeps Opus and Sol configurable', () => {
    assert.equal(VIDEO_PLANNER_PRIMARY_MODEL, 'claude-fable-5-2');
    assert.deepEqual(configuredPrimaryVideoPlannerOptions('video-channel', {}), {
        plannerModel: 'claude-fable-5-2',
        plannerStrategy: 'hybrid-single-pass',
        plannerPromptVariant: 'opus-tuned',
        analysisReasoningEffort: 'high',
        screenplayReasoningEffort: 'high',
    });
    assert.deepEqual(configuredPrimaryVideoPlannerOptions('video-channel', { VIDEO_PLANNER_MODEL: 'claude-opus-5-5' }), {
        plannerModel: 'claude-opus-5-5',
        plannerStrategy: 'hybrid-single-pass',
        plannerPromptVariant: 'opus-tuned',
        analysisReasoningEffort: 'medium',
        screenplayReasoningEffort: 'medium',
    });
    assert.deepEqual(configuredPrimaryVideoPlannerOptions('video-channel', {
        VIDEO_PLANNER_MODEL: 'gpt-6-sol',
    }), {
        plannerModel: 'gpt-6-sol',
        plannerStrategy: 'single-pass',
        plannerPromptVariant: 'baseline',
        analysisReasoningEffort: 'low',
        screenplayReasoningEffort: 'low',
    });
    assert.equal(configuredPrimaryVideoPlannerOptions('video-channel', {
        VIDEO_PLANNER_STRATEGY: 'two-pass',
    }).plannerStrategy, 'two-pass');
    assert.equal(configuredPrimaryVideoPlannerOptions('video-channel', {
        VIDEO_PLANNER_STRATEGY: 'single-pass',
    }).plannerStrategy, 'two-pass');
});

test('Gemini planner schema keeps nested types while removing complexity constraints', () => {
    const schema = geminiCompatibleResponseSchema({
        type: 'object',
        additionalProperties: false,
        required: ['items'],
        properties: {
            items: {
                type: 'array', minItems: 1, maxItems: 4,
                items: {
                    type: 'object', additionalProperties: false, required: ['score'],
                    properties: { score: { type: 'number', minimum: 1, maximum: 10 } },
                },
            },
        },
    });
    assert.deepEqual(schema, {
        type: 'object',
        required: ['items'],
        properties: {
            items: {
                type: 'array',
                items: {
                    type: 'object', required: ['score'],
                    properties: { score: { type: 'number', minimum: 1, maximum: 10 } },
                },
            },
        },
    });
});

test('local video commands are declared as Discord-only', () => {
    for (const name of ['minimax', 'minimaxfast', 'oalgo', 'oalgofast', 'meximutt', 'minimutt', 'videoqueue', 'videogen', 'videostats']) {
        const command = Commands.find(candidate => candidate.aliases.includes(name));
        assert.ok(command, `${name} command is present`);
        assert.equal(command.discordOnly, true);
    }
    const oalgo = Commands.find(candidate => candidate.aliases.includes('oalgo'));
    assert.deepEqual(oalgo.aliases, ['oalgo', 'meximutt', 'minimutt']);
    assert.match(OALGO_VIDEO_PLANNER_GUIDANCE, /^Meximutt is the recurring character/);
    const meximutt = Commands.find(candidate => candidate.aliases.includes('meximutt'));
    assert.equal(meximutt, oalgo, 'both aliases must resolve to the same command and handler');
    assert.equal(Commands.filter(candidate => candidate.aliases.some(alias => ['oalgo', 'meximutt'].includes(alias))).length, 1);
    for (const phrase of ['o algo', 'mayne', 'wey', 'puta pinche', 'no mames wey']) {
        assert.match(OALGO_VIDEO_PLANNER_GUIDANCE, new RegExp(phrase));
    }
    assert.match(OALGO_VIDEO_PLANNER_GUIDANCE, /explicitly requested verbatim/);
    assert.match(OALGO_VIDEO_PLANNER_GUIDANCE, /real man in photorealistic live-action footage/);
    assert.match(OALGO_VIDEO_PLANNER_GUIDANCE, /Season nearly every new Meximutt line with slang/);
    assert.match(OALGO_VIDEO_PLANNER_GUIDANCE, /instead of describing the premise/);
    for (const retired of ['minimaxdraft', 'ltx', 'ltxfast']) {
        assert.equal(Commands.some(candidate => candidate.aliases.includes(retired)), false);
    }
});

test('test channel video commands have one silent Dave responder', () => {
    for (const name of ['minimax', 'minimaxfast', 'oalgo', 'oalgofast', 'meximutt', 'minimutt', 'videoqueue', 'videogen', 'videostats']) {
        const command = Commands.find(candidate => candidate.aliases.includes(name));
        assert.ok(command.commandGates.includes(singleVideoResponderGate));
    }
    const message = (channelId, botId) => ({
        channel: { id: channelId },
        client: { user: { id: botId } },
    });
    assert.deepEqual(
        singleVideoResponderGate(message('483470443001413675', '446154284514541579')),
        { canAccess: true },
    );
    assert.deepEqual(
        singleVideoResponderGate(message('483470443001413675', '903156913724874832')),
        { canAccess: false },
    );
    assert.deepEqual(singleVideoResponderGate(message('another-channel', '903156913724874832')), {
        canAccess: true,
    });
});

test('only test-channel moderators can view the global video queue', () => {
    const message = ({
        channelId = '483470443001413675',
        authorId = 'ordinary-user',
        canManageMessages = false,
    } = {}) => ({
        channel: { id: channelId },
        author: { id: authorId },
        member: {
            permissions: {
                has: () => canManageMessages,
            },
        },
    });

    assert.equal(canViewGlobalVideoQueue(message({ canManageMessages: true })), true);
    assert.equal(canViewGlobalVideoQueue(message()), false);
    assert.equal(canViewGlobalVideoQueue(message({
        channelId: 'another-channel',
        canManageMessages: true,
    })), false);
});

test('video runtime is formatted for the delivered post', () => {
    assert.equal(formatVideoRuntime(null), null);
    assert.equal(formatVideoRuntime(8.4), '8s');
    assert.equal(formatVideoRuntime(65.6), '1m 6s');
    assert.equal(formatVideoRuntime(3661), '1h 1m 1s');
    assert.match(completedVideoPost({
        id: 'a1869ead-bbac-4733-abc8-c07f4cfec52a',
        model: 'minimax',
        runtime_seconds: 65.6,
        prompt: 'An anime family battle',
    }), /a1869ead.*took \*\*1m 6s\*\*\./);
    assert.match(completedVideoPost({
        id: 'bb931e7c-0000-4000-8000-000000000000',
        model: 'h3',
        command_variant: 'oalgo',
        runtime_seconds: 446.2,
        created_at: 1_791_075_632,
        completed_at: 1_791_083_060,
        prompt: 'Recovered across several leases',
    }), /bb931e7c.*took \*\*2h 3m 48s\*\*\./);
    assert.match(completedVideoPost({
        id: 'bb931e7c-0000-4000-8000-000000000000',
        model: 'h3',
        command_variant: 'oalgo',
        runtime_seconds: 446.2,
        render_seconds: 3044.6,
        created_at: 1_791_075_632,
        completed_at: 1_791_083_060,
        prompt: 'Recovered across several leases',
    }), /bb931e7c.*took \*\*2h 3m 48s\*\* \(50m 45s rendering\)\./);
    assert.match(completedVideoPost({
        id: 'a1869ead-bbac-4733-abc8-c07f4cfec52a',
        model: 'minimax',
        runtime_seconds: 400,
        render_seconds: 300,
        created_at: 1_000,
        started_at: 90_000,
        completed_at: 90_600,
        delivery_revision: 1,
        prompt: 'Regenerated a day later',
    }), /a1869ead.*took \*\*10m\*\* \(5m rendering\)\./);
    assert.match(completedVideoPost({
        id: 'a1869ead-bbac-4733-abc8-c07f4cfec52a',
        model: 'minimax',
        runtime_seconds: 65.6,
        created_at: 1_000,
        completed_at: 1_070,
        prompt: 'Started almost immediately',
    }), /a1869ead.*took \*\*1m 10s\*\*\./);
    assert.match(completedVideoPost({
        id: 'legacy-draft-job',
        model: 'minimaxdraft',
        runtime_seconds: 65.6,
        prompt: 'A historical completed request',
    }), /^Video \*\*legacy-d\*\* complete/);
    assert.match(completedVideoPost({
        id: 'a1869ead-bbac-4733-abc8-c07f4cfec52a',
        model: 'minimaxfast',
        runtime_seconds: 65.6,
        prompt: 'An anime family battle',
        generation_notice: 'The screenplay was truncated.',
    }), /The screenplay was truncated\./);
});

test('Muse and Qwen attribution appears once in status and delivery and is absent for other planners', () => {
    const job = { id: 'a1869ead-bbac-4733-abc8-c07f4cfec52a', model: 'minimax', prompt: 'An explorer returns.',
        status: 'running', worker_online: true };
    for (const format of [formatVideoJob, completedVideoPost]) {
        for (const planner of ['Muse', 'Qwen']) {
            const generation_notice = `Planned with ${planner}.\nAn alternate renderer recovered a scene.`;
            const rendered = format({ ...job, generation_notice });
            assert.equal(rendered.split(`Planned with ${planner}.`).length - 1, 1);
            assert.doesNotMatch(rendered, planner === 'Muse' ? /Qwen/ : /Muse/);
        }
        assert.doesNotMatch(format({ ...job, generation_notice: null }), /Muse|Qwen/);
    }
});

test('video replies preserve the full accepted prompt when it fits alongside the status', () => {
    const prompt = `Opening scene. ${'Keep this exact requested detail. '.repeat(50)}Final instruction.`;
    const job = {
        id: 'a1869ead-bbac-4733-abc8-c07f4cfec52a',
        model: 'minimax',
        runtime_seconds: 65.6,
        prompt,
        prompt_tease: 'Pervert.',
        generation_notice: 'The screenplay was prepared successfully.',
        error: 'A worker failure occurred while preparing the requested video.',
        status: 'queued',
        queue_position: 2,
        paused_until: null,
        dispatch_paused: false,
        worker_online: true,
        estimate_ready: true,
        expected_finish_at: 2_000_000_450,
        has_source_image: false,
    };

    const status = formatVideoStatusPost(job);
    const completed = completedVideoPost(job);
    const failed = failedVideoPost(job);
    for (const reply of [status, failed]) {
        assert.ok(reply.length <= 1999);
        assert.ok(reply.endsWith(`> ${prompt}`));
    }
    assert.doesNotMatch(status, /Pervert/);
    assert.equal(completed, 'Video **a1869ead** complete — took **1m 6s**.\nThe screenplay was prepared successfully.');
    assert.doesNotMatch(failed, /Pervert/);
    assert.equal(completedVideoAttachmentName(job), 'SPOILER_minimax-a1869ead.mp4');
    assert.equal(completedVideoAttachmentName({ ...job, prompt_tease: null }), 'minimax-a1869ead.mp4');
});

test('long prompts never cut status timestamps or GPU block explanations', () => {
    const base = {
        id: 'c730ab10-test', model: 'minimax', status: 'queued', queue_position: 2,
        worker_online: true, expected_finish_at: 2_000_000_450,
        estimate_low_seconds: 1000, estimate_high_seconds: 4000,
    };
    const states = [
        base,
        { ...base, paused_until: 2_000_000_000 },
        { ...base, status: 'planning', gpu_queue_state: 'queued',
            gpu_queue_block_reason: 'external_gpu_busy', expected_finish_at: null },
    ];
    for (const state of states) {
        for (let length = 1700; length <= 2100; length++) {
            const job = { ...state, prompt: 'x'.repeat(length) };
            const prefix = formatVideoJob(job);
            const reply = formatVideoStatusPost(job);
            assert.ok(reply.startsWith(`${prefix}\n> `), `Status was cut at prompt length ${length}`);
            assert.ok(reply.length <= 1999);
            assert.doesNotMatch(reply.replace(/<t:\d+:[FR]>/g, ''), /<t:/);
            assert.equal(reply.endsWith('…'), prefix.length + 3 + length > 1999);
        }
    }
});

test('video replies keep multiline prompts inside a Discord multiline quote', () => {
    const job = {
        id: 'a1869ead-bbac-4733-abc8-c07f4cfec52a',
        model: 'minimaxfast',
        command_variant: 'oalgofast',
        prompt: 'First paragraph.\n\nSecond paragraph.\nFinal line.',
        status: 'queued',
        queue_position: 2,
        worker_online: true,
        expected_finish_at: 2_000_000_450,
    };
    for (const format of [formatVideoStatusPost, failedVideoPost]) {
        const reply = format(job);
        assert.ok(reply.endsWith(`\n>>> ${job.prompt}`));
        assert.ok(reply.length <= 1999);

        const longReply = format({ ...job, prompt: job.prompt.repeat(50) });
        assert.ok(longReply.length <= 1999);
        assert.match(longReply, /\n>>> First paragraph\.\n\nSecond paragraph\./);
        assert.ok(longReply.endsWith('…'));
    }
});

test('video replies fit when a referenced prompt uses Discord\'s full content allowance', () => {
    const prompt = 'Maximum-length replied-message prompt. '.repeat(60).slice(0, 2000).padEnd(2000, 'x');
    const job = {
        id: 'a1869ead-bbac-4733-abc8-c07f4cfec52a',
        model: 'minimax',
        runtime_seconds: 65.6,
        prompt,
        prompt_tease: 'Pervert.',
        generation_notice: 'The screenplay was prepared successfully.',
        error: 'A detailed worker failure occurred while preparing the requested video.',
        status: 'queued',
        queue_position: 2,
        paused_until: null,
        dispatch_paused: false,
        worker_online: true,
        estimate_ready: true,
        expected_finish_at: 2_000_000_450,
        has_source_image: false,
    };

    const replies = [
        formatVideoStatusPost(job),
        failedVideoPost(job),
    ];
    for (const reply of replies) {
        assert.ok(reply.length <= 1999);
        assert.match(reply, /^(?:\*\*)?MiniMax/);
        assert.match(reply, /\n> Maximum-length replied-message prompt\./);
        assert.ok(reply.endsWith('…'));
    }
});

test('failed video post is a standalone sanitized reply', () => {
    const text = failedVideoPost({
        id: '09cfe948-165f-43d6-80bf-1f66dd26ee98',
        model: 'minimaxfast',
        runtime_seconds: null,
        prompt: 'baboons at a zoo',
        error: 'Failed at D:\\AI\\private\\video.plan.json',
    });
    assert.match(text, /MiniMax TaoMate video \*\*09cfe948\*\* failed/);
    assert.match(text, /> baboons at a zoo/);
    assert.doesNotMatch(text, /D:\\|private|video\.plan/);
});

test('generic worker failures give a next step without internal pipeline details', () => {
    const job = {
        id: 'e2b81b99-1f4f-42ae-9ac1-0a350f991aef',
        model: 'minimaxfast',
        runtime_seconds: null,
        prompt: 'A test video',
        error: 'Generator exited with code 1.',
        stage: 'First frame ready from gemini / gemini-3-pro-image',
        status: 'failed',
    };
    assert.match(
        failedVideoPost(job),
        /Something went wrong while making your video\. Please try again\./,
    );
    assert.doesNotMatch(formatVideoJob(job), /exited|gemini|Last reported stage/);
});

test('worker progress never exposes local filesystem paths', () => {
    assert.equal(
        sanitizeVideoWorkerText(
            'Completed H3: D:\\AI\\ComfyUI_windows_portable\\output\\segment.mp4',
            'Generating',
        ),
        'H3 segment complete',
    );
    assert.equal(
        sanitizeVideoWorkerText('Loading /home/zp/private/model.safetensors', 'Generating'),
        'Loading [local file]',
    );
    assert.doesNotMatch(
        sanitizeVideoWorkerText('Failed at C:\\Users\\zp\\secret\\frame.png', 'Worker failure', 2000),
        /Users|secret|frame\.png/,
    );
});

test('fast video commands map to explicit quality tradeoffs', () => {
    assert.deepEqual(
        VIDEO_MODELS.ltxfast.generatorArgs,
        ['--model', 'ltx', '--quality', 'draft', '--ltx-one-stage'],
    );
    assert.deepEqual(
        VIDEO_MODELS.minimaxfast.generatorArgs,
        ['--model', 'h3', '--quality', 'final', '--fast', '--fast-profile', 'taomate'],
    );
    assert.equal(isVideoModel('ltxfast'), true);
    assert.equal(isVideoModel('minimaxfast'), true);
    assert.equal(isVideoModel('minimaxdraft'), false);
});

test('initial and offline queue messages always expose a clearly qualified rough ETA', () => {
    assert.match(initialVideoRequestStatus('minimax'), /Usually takes \*\*10m–30m\*\*/);
    assert.match(initialVideoRequestStatus('minimax'), /plus any queue time/);
    const text = formatVideoJob({
        id: '12345678-1234-1234-1234-123456789abc',
        model: 'minimax',
        prompt: 'test',
        requester_id: 'u',
        origin_bot_id: 'b',
        channel_id: 'c',
        guild_id: null,
        command_message_id: 'm',
        status_message_id: 's',
        status: 'queued',
        queue_position: 2,
        estimate_low_seconds: 10,
        estimate_high_seconds: 20,
        estimate_ready: false,
        expected_start_at: null,
        expected_finish_at: null,
        stage: null,
        progress: null,
        error: null,
        result_path: null,
        result_bytes: null,
        has_source_image: false,
        created_at: 1,
        updated_at: 1,
        started_at: null,
        completed_at: null,
        runtime_seconds: null,
        delivered_at: null,
        worker_online: false,
        worker_busy: false,
        paused_until: null,
        dispatch_paused: false,
    });
    assert.match(text, /\*\*#2 in line/);
    assert.match(text, /offline/);
    assert.match(text, /Usually takes \*\*10s–20s\*\* once it starts/);
    assert.doesNotMatch(text, /Expected (start|finish)/);
});

test('global video queue identifies same-server requesters without exposing cross-server identities', () => {
    const queued = {
        id: '12345678-1234-1234-1234-123456789abc',
        model: 'minimax',
        prompt: 'Three racers approach a neon finish line.',
        requester_id: '483470443001413675',
        origin_bot_id: 'b',
        channel_id: 'c',
        guild_id: 'guild-a',
        command_message_id: 'm',
        status_message_id: 's',
        status: 'queued',
        queue_position: 2,
        estimate_low_seconds: 300,
        estimate_high_seconds: 600,
        estimate_ready: true,
        expected_start_at: 2_000_000_000,
        expected_finish_at: 2_000_000_450,
        stage: null,
        progress: null,
        error: null,
        result_path: null,
        result_bytes: null,
        has_source_image: false,
        created_at: 1,
        updated_at: 1,
        started_at: null,
        completed_at: null,
        runtime_seconds: null,
        delivered_at: null,
        worker_online: true,
        worker_busy: true,
        paused_until: null,
        dispatch_paused: false,
    };
    const formatted = formatGlobalVideoQueueJob(queued, 'guild-a');
    assert.match(formatted, /\*\*#2 · Queued\*\*/);
    assert.match(formatted, /About .+ left/);
    assert.doesNotMatch(formatted, /Rough ETA|Dispatch paused/);
    assert.doesNotMatch(formatted, /Expected start|estimate.*-/i);
    assert.doesNotMatch(formatted, /MiniMax H3|12345678/);
    assert.match(formatted, /<@483470443001413675>/);
    assert.match(formatted, /Three racers approach a neon finish line/);
    assert.equal(formatted.split('\n').length, 2);

    const embeds = globalVideoQueueEmbeds([queued], 'guild-a', 700);
    assert.equal(embeds.length, 1);
    assert.equal(embeds[0].title, 'Video queue · 1 job');
    assert.equal(embeds[0].description, formatted);
    assert.equal(embeds[0].color, 0x5865F2);

    const dispatchPaused = formatGlobalVideoQueueJob({ ...queued, dispatch_paused: true }, 'guild-a');
    assert.match(dispatchPaused, /\*\*#2 · Queued\*\*/);
    assert.doesNotMatch(dispatchPaused, /Dispatch paused/);
    const pausedEmbeds = globalVideoQueueEmbeds([queued], 'guild-a', 700, false, true);
    assert.deepEqual(pausedEmbeds[0].footer, { text: 'Video creation paused' });

    const longPrompt = `A long queue prompt ${'with every requested detail '.repeat(20)}`;
    const longPromptChunks = globalVideoQueueChunks([{ ...queued, prompt: longPrompt }], 'guild-a', 3900);
    assert.equal(longPromptChunks.length, 1);
    const shownPrompt = longPromptChunks[0].split('\n> ')[1];
    assert.equal(shownPrompt.length, 300);
    assert.ok(shownPrompt.endsWith('…'));
    assert.ok(longPrompt.startsWith(shownPrompt.slice(0, -1)));

    const crossServer = formatGlobalVideoQueueJob({
        ...queued,
        requester_id: '975310864209753108',
        guild_id: 'guild-b',
    }, 'guild-a');
    assert.match(crossServer, /requester hidden/);
    assert.doesNotMatch(crossServer, /975310864209753108/);
    const moderatorGlobalView = globalVideoQueueChunks([{
        ...queued,
        requester_id: '975310864209753108',
        guild_id: 'guild-b',
    }], 'guild-a', 700, true);
    assert.match(moderatorGlobalView[0], /<@975310864209753108>/);
    assert.doesNotMatch(moderatorGlobalView[0], /requester hidden/);

    const chunks = globalVideoQueueChunks(Array.from({ length: 12 }, (_, index) => ({
        ...queued,
        id: `${String(index).padStart(8, '0')}-1234-1234-1234-123456789abc`,
        prompt: `Server-wide queued prompt ${index} ${'x'.repeat(90)}`,
    })), 'guild-a', 700);
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every(chunk => chunk.length <= 700));
    const oversized = globalVideoQueueChunks([{
        ...queued,
        prompt: `An oversized prompt ${'x'.repeat(2000)}`,
    }], 'guild-a', 700);
    assert.equal(oversized.length, 1);
    assert.ok(oversized[0].length <= 700);
    assert.match(oversized[0], /…$/);
    assert.deepEqual(globalVideoQueueChunks([], 'guild-a'), ['The server video queue is empty.']);
});

test('active video status shows only rough progress and one completion ETA', () => {
    const job = {
        id: '12345678-1234-1234-1234-123456789abc',
        model: 'minimaxfast',
        prompt: 'A concise test video.',
        requester_id: 'u',
        origin_bot_id: 'b',
        channel_id: 'c',
        guild_id: null,
        command_message_id: 'm',
        status_message_id: 's',
        status: 'running',
        queue_position: null,
        estimate_low_seconds: 120,
        estimate_high_seconds: 300,
        estimate_ready: true,
        expected_start_at: 2_000_000_000,
        expected_finish_at: 2_000_000_210,
        stage: 'Sampling [##########----------] 50.0% | ETA 2m-5m',
        progress: 0.426,
        progress_scope: 'job',
        segment_index: 4,
        segment_count: 9,
        segment_progress: 0.83,
        error: null,
        result_path: null,
        result_bytes: null,
        has_source_image: false,
        created_at: 1,
        updated_at: 1,
        started_at: 2,
        completed_at: null,
        runtime_seconds: null,
        delivered_at: null,
        worker_online: true,
        worker_busy: true,
        paused_until: null,
        dispatch_paused: false,
        gpu_queue_state: 'admitted',
        gpu_queue_submitted_at: 1_999_999_900,
        gpu_admitted_at: 2_000_000_000,
        gpu_queue_wait_seconds: 100,
    };
    const text = formatVideoJob(job);
    assert.match(text, /about 43% done/);
    assert.match(text, /Part \*\*4\/9\*\*/);
    assert.match(text, /Should be ready/);
    assert.doesNotMatch(text, /Sampling|2m-5m|Expected start/);

    const waiting = formatVideoJob({
        ...job,
        status: 'leased',
        estimate_ready: false,
        expected_start_at: null,
        expected_finish_at: null,
        progress: null,
        gpu_queue_state: 'queued',
        gpu_admitted_at: null,
        gpu_queue_wait_seconds: null,
        gpu_queue_position: 3,
        gpu_queue_jobs_ahead: 2,
        gpu_estimated_admission_low_at: 2_000_000_120,
        gpu_estimated_admission_high_at: 2_000_000_240,
    });
    assert.match(waiting, /Waiting for the GPU/);
    assert.match(waiting, /\*\*2\*\* tasks ahead/);
    assert.match(waiting, /Usually takes \*\*2m–5m\*\* once it starts/);
    assert.match(waiting, /The wait may change/);
    assert.doesNotMatch(waiting, /admission|GPU pressure|coordinator/);
    assert.doesNotMatch(waiting, /Estimated completion <t:/);
});

test('GPU-blocked jobs tell the requester the desktop is holding the GPU', () => {
    const base = {
        id: '12345678-1234-1234-1234-123456789abc',
        model: 'minimax',
        prompt: 'test',
        requester_id: 'u',
        origin_bot_id: 'b',
        channel_id: 'c',
        guild_id: null,
        command_message_id: 'm',
        status_message_id: 's',
        status: 'running',
        queue_position: null,
        estimate_low_seconds: 120,
        estimate_high_seconds: 300,
        estimate_ready: false,
        expected_start_at: null,
        expected_finish_at: null,
        stage: 'Waiting for GPU queue admission',
        progress: null,
        error: null,
        result_path: null,
        result_bytes: null,
        has_source_image: false,
        created_at: 1,
        updated_at: 1,
        started_at: 2,
        completed_at: null,
        runtime_seconds: null,
        delivered_at: null,
        worker_online: true,
        worker_busy: true,
        paused_until: null,
        dispatch_paused: false,
        gpu_queue_state: 'queued',
        gpu_queue_submitted_at: 1_999_990_000,
        gpu_queue_position: 1,
        gpu_queue_jobs_ahead: 0,
    };
    const plain = formatVideoJob(base);
    assert.doesNotMatch(plain, /held by other applications|Waiting since/);

    const blocked = formatVideoJob({
        ...base,
        gpu_queue_block_reason: 'external_gpu_busy',
        gpu_queue_block_detail: 'GPU admission requires 27952 MiB free; 26426 MiB available.',
    });
    assert.match(blocked, /Waiting for the GPU/);
    assert.match(blocked, /Other apps are using the GPU/);
    assert.match(blocked, /will start when there’s room/);
    assert.doesNotMatch(blocked, /27952/);

    const other = formatVideoJob({ ...base, gpu_queue_block_reason: 'driver_reset_cooldown' });
    assert.match(other, /Your request is saved/);
});

test('drained queue messages retain a rough ETA and explain its assumption', () => {
    const text = formatVideoJob({
        id: '12345678-1234-1234-1234-123456789abc',
        model: 'minimax',
        prompt: 'test',
        requester_id: 'u',
        origin_bot_id: 'b',
        channel_id: 'c',
        guild_id: null,
        command_message_id: 'm',
        status_message_id: 's',
        status: 'queued',
        queue_position: 1,
        estimate_low_seconds: 10,
        estimate_high_seconds: 20,
        estimate_ready: false,
        expected_start_at: null,
        expected_finish_at: null,
        stage: null,
        progress: null,
        error: null,
        result_path: null,
        result_bytes: null,
        has_source_image: false,
        created_at: 1,
        updated_at: 1,
        started_at: null,
        completed_at: null,
        runtime_seconds: null,
        delivered_at: null,
        worker_online: true,
        worker_busy: true,
        paused_until: null,
        dispatch_paused: true,
    });
    assert.match(text, /Video creation is paused/);
    assert.match(text, /Usually takes \*\*10s–20s\*\* once it starts/);
    assert.doesNotMatch(text, /ready <t:|assumes dispatch/);
    assert.doesNotMatch(text, /Accepted and processing/);
});

test('frontier video planning uses Sol and a strict recursive screenplay schema', () => {
    assert.equal(VIDEO_PLANNER_MODEL, 'gpt-6-sol');
    assert.match(VIDEO_DURATION_DISCIPLINE_INSTRUCTIONS, /exactly one segment containing exactly one shot/);
    assert.match(VIDEO_DURATION_DISCIPLINE_INSTRUCTIONS, /5-7 seconds/);
    assert.match(VIDEO_DURATION_DISCIPLINE_INSTRUCTIONS, /Do not force an idea into that shape/);
    assert.match(VIDEO_DURATION_DISCIPLINE_INSTRUCTIONS, /multi-character discovery/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /exactly one segment containing exactly one shot/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /write the screenplay as a comedy sketch/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /ending on a button/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /cut any generated line that paraphrases or restates the prompt/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /dialogue-free shot whose shot\.audio carries a concrete sound effect/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /never override verbatim dialogue, visible-text, coverage, frame-zero/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /vehicle nose, visible road\/path ahead/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /positive-only diffusion prompt/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /do not put the franchise name/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /at most three identity-critical people/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /user-supplied start image/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /source image as the sole authority/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /generic wide-eyed, bulging-eyed, or toothy expression/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /preserve observed facial anatomy rather than a generic genre face/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /restat(?:e|ing) this concrete source identity in every shot after a cut/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Preserve information state across reveals/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /before that knowledge/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Every hard scene change/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /one independently generated clip/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Treat explicit speaking intent as authority to write speech/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /clean 0\.35-second visual lead-in/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /from 00:00\.000 until 00:00\.350/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Apply this lead-in consistently in shot\.visual and keyframe\.motion_contract\.first_second_action/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Use dialogue\.delivery for vocal and performance qualities and explicit on-screen\/off-screen placement, never timing instructions/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /dialogue turn can overrun its authored shot boundary/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /reserve a small overflow margin/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /do not take that margin from the following payoff/);
    assert.doesNotMatch(VIDEO_PLANNER_INSTRUCTIONS, /make it begin immediately/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /non-dialogue audio as a chronological production contract/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /physical source, material, acoustic space and timing/);
    // 3cad1e9b: a gust whipped a sign back, but nothing else moved and the
    // whoosh was buried, so the sign appeared to swing by itself.
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /stage the force itself so nothing appears to move by itself/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /violent gust can swell before the target reacts/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Set every segment\.music to N\/A when using this bed/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Budget action density for reliable generation/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /a spoken turn also consumes beat time/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /do not stack them in one authored shot/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /already-achieved aftermath\/reaction/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /explicit entry\/exit state across each cut/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /one decisive representative mini-story/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /trace the moving subject's leading edge/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /placing it on a new backing plate/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /do not swap identities and call that an exact reset/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /show their own material visibly bridge/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /never imply conservation by reversing already expelled material upstream/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /complete precomposed layer enclosed in straight English double quotes/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /let it land through a readable hold and silent physical reaction/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Copy its exact spine phrase into continuity and the shot directions/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /When mode=none, stage the request naturally/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /narrative_montage/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /narrative_adaptation/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /rigid_artifact/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Treat visible language as quoted source material/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Frame-zero immutability constrains only the instant/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /stationary subject is compatible with a motivated pull-back/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /first-person confession/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Unquoted third-person narrative or scene prose is visual direction/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /does not ask a narrator to recite that sentence/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /add concise original in-world dialogue/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /memorable line, reaction, or brief exchange/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Do not sanitize, rehabilitate, moralize/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /counterfactual fidelity check/);
    assert.doesNotMatch(VIDEO_PLANNER_INSTRUCTIONS, /Never invent dialogue/);
    const visit = value => {
        if (!value || typeof value !== 'object') return;
        if (value.type === 'object') assert.equal(value.additionalProperties, false);
        for (const child of Object.values(value)) visit(child);
    };
    visit(VIDEO_PLAN_SCHEMA);
    visit(VIDEO_PROMPT_ANALYSIS_SCHEMA);
    visit(VIDEO_SINGLE_PASS_SCHEMA);
    assert.match(VIDEO_SINGLE_PASS_INSTRUCTIONS, /binding contract/);
});

test('broker-side frontier validation rejects plans the desktop would reject before making a keyframe', () => {
    const plan = {
        intent: 'A speaker delivers one line.',
        continuity_bible: 'Same speaker and room.',
        keyframe: {
            recommended: true, reason: 'Identity anchor', prompt: 'Speaker facing camera.',
            motion_contract: {
                subject_orientation: 'front', gaze_direction: 'camera', travel_direction: 'stationary',
                camera_relation: 'eye level', first_second_action: 'begins speaking without moving',
            },
        },
        segments: [{
            transition: 'start', target_seconds: 5,
            shots: [{
                duration_seconds: 5, visual: 'Speaker talks.', camera: 'Medium close-up.',
                audio: 'The speaker says: hello world',
                dialogue: [{ speaker_id: 'S1', language: 'English', delivery: 'natural', text: 'hello world' }],
            }],
        }],
    };
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimaxfast'),
        /repeated dialogue in the non-speech audio field/,
    );
    plan.segments[0].shots[0].audio = 'Quiet room tone under the clear voice.';
    assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(plan, 'minimaxfast'));
    plan.prompt_analysis = { dialogue_contract: { mode: 'none', lines: [] } };
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(
            plan,
            'minimaxfast',
            'And there she was, the captain herself leading the fleet into a better tomorrow.',
        ),
        /added dialogue.*found no speech/,
    );
    const creativeBrief = 'And there she was, the captain herself leading the fleet into a better tomorrow.';
    plan.prompt_analysis.dialogue_contract.mode = 'generated';
    plan.segments[0].shots[0].dialogue[0].text = creativeBrief;
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimaxfast', creativeBrief),
        /recited the visual creative brief as dialogue/,
    );
    plan.segments[0].shots[0].dialogue[0].text = 'Hold formation!';
    assert.doesNotThrow(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimaxfast', creativeBrief),
    );
});

test('frontier validation requires the authored finished duration to match the request', () => {
    const plan = {
        intent: 'A fifteen-second drawing timelapse.',
        continuity_bible: 'The cursor continuously builds one character.',
        keyframe: {
            recommended: true, reason: 'Blank-canvas anchor', prompt: 'A blank drawing canvas.',
            motion_contract: {
                subject_orientation: 'Canvas faces viewer', gaze_direction: 'N/A', travel_direction: 'N/A',
                camera_relation: 'Screen recording', first_second_action: 'Cursor begins the rough sketch',
            },
        },
        segments: [{
            transition: 'start', target_seconds: 15, output_seconds: 15,
            shots: [{
                duration_seconds: 15, visual: 'A cursor completes the character in a fast timelapse.',
                camera: 'Stable screen recording.', audio: 'Pen strokes and interface clicks.', dialogue: [],
            }],
        }],
    };
    assert.doesNotThrow(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimax', '', 15),
    );
    plan.segments[0].output_seconds = 14;
    assert.throws(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax', '', 15), /Duration conflict/);
});

test('frontier dialogue staging makes every speaking shot visually explicit without a model call', () => {
    const plan = {
        segments: [{
            shots: [{
                visual: 'The worker takes a sip and faces the monitor.',
                dialogue: [{
                    speaker_id: 'office_worker',
                    language: 'English',
                    delivery: 'dry',
                    text: 'Okay, Monday. You get one cup.',
                }],
            }, {
                visual: 'Two racers cross the line.',
                dialogue: [
                    { speaker_id: 'red_racer', text: 'Not today!' },
                    { speaker_id: 'blue-racer', text: 'Next time.' },
                ],
            }],
        }],
    };
    assert.equal(stageFrontierDialogueVisually(plan), 2);
    assert.match(plan.segments[0].shots[0].visual, /office worker remains visible/);
    assert.match(plan.segments[0].shots[0].visual, /synchronized mouth movement/);
    assert.match(plan.segments[0].shots[1].visual, /red racer and blue racer/);
    assert.equal(stageFrontierDialogueVisually(plan), 0);
});

test('frontier visible-text staging normalizes exact words and validates the motion spine', () => {
    const analysis = frontierAnalysis();
    analysis.visible_text_contract = {
        mode: 'required_only',
        items: [{ text: 'NO VACANCY', role: 'sign', timing: 'held from 0-3 seconds' }],
    };
    analysis.motion_design_contract = {
        mode: 'visual_spine',
        spine: 'red neon border road',
        style_invariants: ['red neon line', 'no hard cut during the transformation'],
        transition_rules: ['the sign border extends into the desert road'],
    };
    const plan = frontierPlan();
    plan.prompt_analysis = analysis;
    plan.segments[0].shots[0].visual = 'A motel sign reads “NO VACANCY” above the road.';
    assert.equal(stageFrontierVisibleText(plan, analysis), 1);
    assert.match(plan.segments[0].shots[0].visual, /"NO VACANCY"/);
    assert.equal(stageFrontierVisibleText(plan, analysis), 0);
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimaxfast', 'A sign reads "NO VACANCY".'),
        /omitted the required visual motion spine/,
    );
    plan.continuity_bible += ' The red neon border road is the continuous transition device.';
    assert.doesNotThrow(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimaxfast', 'A sign reads "NO VACANCY".'),
    );
    plan.segments[0].shots[0].visual += ' A second label reads "OPEN".';
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimaxfast', 'A sign reads "NO VACANCY".'),
        /added unrequested visible text/,
    );
});

test('frontier keyframe geometry deterministically follows an unambiguous motion contract', () => {
    const plan = {
        keyframe: {
            prompt: 'A left-facing knight moves screen right while a dragon watches from screen left.',
            motion_contract: {
                subject_orientation: 'The knight is pointed screen right.',
            },
        },
    };
    assert.equal(reconcileFrontierKeyframeMotionGeometry(plan), 1);
    assert.match(plan.keyframe.prompt, /right-facing knight moves screen right/);
    assert.match(plan.keyframe.prompt, /dragon watches from screen left/);
    assert.equal(reconcileFrontierKeyframeMotionGeometry(plan), 0);

    const opposedCast = {
        keyframe: {
            prompt: 'One racer faces screen left and another faces screen right.',
            motion_contract: {
                subject_orientation: 'One racer faces screen left; another faces screen right.',
            },
        },
    };
    assert.equal(reconcileFrontierKeyframeMotionGeometry(opposedCast), 0);
});

function frontierAnalysis(dialogueMode = 'none') {
    return {
        request_form: dialogueMode === 'none' ? 'visual_direction' : 'conversation_topic',
        source_image_type: 'none',
        source_image_strategy: 'none',
        source_narrative_beats: [],
        presentation: 'cinematic live action',
        literalness: 'literal',
        tone: ['playful'],
        subjects: ['a dog'],
        actions: ['runs'],
        distinctive_details: [],
        inferred_staging: ['a park'],
        audio_requirements: ['park ambience'],
        dialogue_contract: { mode: dialogueMode, lines: [] },
        coverage_contract: {
            mode: 'representative',
            members: [],
            presentation: 'simultaneous',
            per_member_dialogue: false,
            per_member_label: false,
        },
        visible_text_contract: { mode: 'none', items: [] },
        motion_design_contract: {
            mode: 'none',
            spine: 'N/A',
            style_invariants: [],
            transition_rules: [],
        },
        prohibited_substitutions: [],
        resolved_intent: 'A dog runs through a park.',
        frontier_handling: {
            disposition: 'fulfill',
            reason_code: 'none',
            reason: 'N/A',
        },
    };
}

function frontierPlan(dialogue = []) {
    return {
        intent: 'A dog runs through a park.',
        continuity_bible: 'The same brown dog remains in the same sunny park.',
        keyframe: {
            recommended: true,
            reason: 'Keep the dog stable.',
            prompt: 'A brown dog poised to run through a sunny park.',
            reference_requirements: [],
            motion_contract: {
                subject_orientation: 'The dog faces screen right.',
                gaze_direction: 'The dog looks down the path.',
                travel_direction: 'The dog travels screen right.',
                camera_relation: 'Side profile at dog height.',
                first_second_action: 'The dog begins running screen right.',
            },
        },
        segments: [{
            title: 'Run', overlay_label: 'N/A', transition: 'start',
            target_seconds: 5, output_seconds: 5, music: 'N/A',
            shots: [{
                duration_seconds: 5,
                visual: dialogue.length ? 'A cat and dog visibly speak about cheese.' : 'The dog runs through the park.',
                camera: 'Side-profile tracking shot.',
                audio: 'Paws strike the path beneath quiet park ambience.',
                dialogue,
            }],
        }],
    };
}

function jsonResponse(value) {
    return new Response(JSON.stringify(value), {
        status: 200,
        headers: { 'content-type': 'application/json' },
    });
}

test('broker rejects speech in an empty-dialogue audio field and accepts its repaired fallback', () => {
    const plan = frontierPlan();
    const shot = plan.segments[0].shots[0];
    shot.audio = "A digital snap. The robotic voice says: 'Render complete.'";
    assert.throws(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax'), /non-speech audio/);
    shot.audio = 'Subtle environmental ambience with no additional foreground sounds.';
    assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax'));
});

test('local screenplay upload downgrades frontier contract misses to warnings', () => {
    const plan = frontierPlan();
    plan.prompt_analysis = {
        motion_design_contract: {
            mode: 'visual_spine',
            spine: 'circular bronze arrow',
            style_invariants: ['bronze stays bronze'],
            transition_rules: ['the arrow sweeps into the next scene'],
        },
    };
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimax'),
        /omitted the required visual motion spine: circular bronze arrow/,
    );
    const warnings = validateLocalVideoPlanForKeyframe(plan, 'minimax');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^The local planner omitted the required visual motion spine: circular bronze arrow/);
    assert.doesNotMatch(warnings[0], /GPT-5\.6 Sol/);

    plan.continuity_bible = 'The circular bronze arrow carries every transition.';
    assert.deepEqual(validateLocalVideoPlanForKeyframe(plan, 'minimax'), []);

    const structural = frontierPlan();
    structural.segments[0].shots = [];
    assert.throws(
        () => validateLocalVideoPlanForKeyframe(structural, 'minimax'),
        /The local planner segment 1 has no shots/,
    );
    assert.throws(
        () => validateLocalVideoPlanForKeyframe({ intent: 'x', continuity_bible: 'y', segments: [] }, 'minimax'),
        /returned no screenplay segments/,
    );
});

test('frontier planner retries incomplete structured output with a larger token budget', async () => {
    const requests = [];
    const replies = [
        { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierAnalysis()), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan()), model: VIDEO_PLANNER_MODEL },
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return jsonResponse(replies.shift());
    };
    try {
        const result = await createFrontierVideoPlan(
            'A dog runs through a park.', 'minimaxfast', 'requester-1', undefined,
        );
        assert.equal(result.intent, 'A dog runs through a park.');
    } finally {
        globalThis.fetch = originalFetch;
    }
    assert.equal(requests.length, 3);
    assert.equal(requests[0].max_output_tokens, 8000);
    assert.equal(requests[1].max_output_tokens, 16000);
    assert.equal(requests[2].max_output_tokens, 16000);
});

test('frontier planner applies experimental guidance to both passes and fingerprints it', async () => {
    const requests = [];
    const replies = [
        { status: 'completed', output_text: JSON.stringify(frontierAnalysis()), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan()), model: VIDEO_PLANNER_MODEL },
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return jsonResponse(replies.shift());
    };
    try {
        const result = await createFrontierVideoPlan(
            'A dog runs through a park.', 'minimaxfast', 'requester-guidance', undefined,
            { plannerGuidance: 'Keep the dog visible.' },
        );
        assert.match(requests[0].input[0].content[0].text, /Keep the dog visible/);
        assert.match(requests[1].input[0].content[0].text, /Keep the dog visible/);
        assert.notEqual(result._planner_fingerprint, videoPlannerFingerprint());
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('both frontier planning strategies send every upload in order after the portrait', async t => {
    const sources = ['portrait', 'logo', 'screen', 'sign'].map((name, index) => ({
        mimeType: 'image/png', data: Buffer.from(name), imageNumber: index || undefined,
    }));
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        requests.push(JSON.parse(init.body));
        const result = [frontierAnalysis(), frontierPlan(), { prompt_analysis: frontierAnalysis(), plan: frontierPlan() }];
        return jsonResponse({ status: 'completed', output_text: JSON.stringify(result[requests.length - 1]), model: VIDEO_PLANNER_MODEL });
    });
    for (const options of [{}, { plannerStrategy: 'single-pass' }]) {
        await createFrontierVideoPlan('A dog runs through a park.', 'minimaxfast', 'requester-refs', sources, options);
    }
    assert.equal(requests.length, 3);
    for (const request of requests) {
        const parts = request.input[0].content;
        assert.match(parts[0].text, /Picture 1 is the built-in character portrait/);
        assert.match(parts[0].text, /Picture 4 is user image 3/);
        assert.doesNotMatch(parts[0].text, /match the supplied image, keeping it fully framed/);
        assert.deepEqual(parts.filter(part => part.type === 'input_image').map(part => part.image_url),
            sources.map(source => 'data:image/png;base64,' + source.data.toString('base64')));
    }
});

test('single-pass frontier planner returns validated analysis and screenplay from one call', async () => {
    const requests = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return jsonResponse({
            status: 'completed',
            output_text: JSON.stringify({
                prompt_analysis: frontierAnalysis(),
                plan: frontierPlan(),
            }),
            model: VIDEO_PLANNER_MODEL,
        });
    };
    try {
        const result = await createFrontierVideoPlan(
            'A dog runs through a park.',
            'minimaxfast',
            'requester-single-pass',
            undefined,
            { plannerStrategy: 'single-pass' },
        );
        assert.equal(requests.length, 1);
        assert.equal(requests[0].text.format.name, 'local_video_analysis_and_screenplay');
        assert.equal(requests[0].reasoning.effort, 'low');
        assert.equal('service_tier' in requests[0], false);
        assert.equal(result.planner_metrics.single_pass, true);
        assert.equal(result.planner_metrics.screenplay_attempts, 1);
        assert.deepEqual(result.prompt_analysis, frontierAnalysis());
        assert.notEqual(result._planner_fingerprint, videoPlannerFingerprint());
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Muse reuses valid single-pass analysis for one screenplay repair without escalating effort', async () => {
    const originalFetch = globalThis.fetch;
    const originalKey = config.metaApiKey;
    config.metaApiKey = 'test-meta-key';
    const requests = [];
    const invalid = frontierPlan();
    delete invalid.keyframe;
    globalThis.fetch = async (_url, init) => {
        const request = JSON.parse(init.body);
        requests.push(request);
        return jsonResponse({ status: 'completed', output_text: JSON.stringify(requests.length === 1
            ? { prompt_analysis: frontierAnalysis(), plan: invalid } : frontierPlan()) });
    };
    try {
        const result = await createFrontierVideoPlan('A dog runs through a park.', 'minimax', 'test', undefined, {
            plannerModel: 'muse-wonder-1.0', plannerStrategy: 'single-pass',
            analysisReasoningEffort: 'low', screenplayReasoningEffort: 'low',
        });
        assert.equal(requests.length, 2);
        assert.deepEqual(requests.map(request => request.text.format.name),
            ['local_video_analysis_and_screenplay', 'local_video_screenplay']);
        assert.ok(requests.every(request => request.reasoning.effort === 'low'));
        assert.deepEqual(result.prompt_analysis, frontierAnalysis());
    } finally {
        globalThis.fetch = originalFetch;
        config.metaApiKey = originalKey;
    }
});

test('Muse stops at two requests even when malformed analysis triggers the two-pass path', async () => {
    const originalFetch = globalThis.fetch;
    const originalKey = config.metaApiKey;
    config.metaApiKey = 'test-meta-key';
    let calls = 0;
    globalThis.fetch = async () => jsonResponse({ status: 'completed',
        output_text: JSON.stringify(++calls === 1 ? {} : frontierAnalysis()) });
    try {
        await assert.rejects(createFrontierVideoPlan('A dog runs through a park.', 'minimax', 'test', undefined, {
            plannerModel: 'muse-wonder-1.0', plannerStrategy: 'single-pass',
        }), VideoPlannerRequestLimitError);
        assert.equal(calls, 2);
    } finally {
        globalThis.fetch = originalFetch;
        config.metaApiKey = originalKey;
    }
});

test('Anthropic hybrid single pass validates serialized analysis and structured screenplay', async () => {
    await assert.rejects(
        createFrontierVideoPlan('A dog runs.', 'minimaxfast', 'non-anthropic-hybrid', undefined,
            { plannerModel: 'gpt-6-sol', plannerStrategy: 'hybrid-single-pass' }),
        /requires an Anthropic model/,
    );
    const requests = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
        const request = JSON.parse(init.body);
        requests.push(request);
        return { ok: true, json: async () => ({
            model: 'claude-opus-5-5', stop_reason: 'end_turn',
            content: [{ type: 'text', text: JSON.stringify({
                prompt_analysis_json: JSON.stringify(frontierAnalysis()),
                plan: frontierPlan(),
            }) }],
            usage: { input_tokens: 100, output_tokens: 50 },
        }) };
    };
    try {
        const result = await createFrontierVideoPlan(
            'A dog runs through a park.', 'minimaxfast', 'requester-anthropic-hybrid', undefined,
            { plannerModel: 'claude-opus-5-5', plannerStrategy: 'hybrid-single-pass' },
        );
        assert.equal(requests.length, 1);
        assert.equal(requests[0].output_config.effort, 'medium');
        assert.deepEqual(Object.keys(requests[0].output_config.format.schema.properties),
            ['prompt_analysis_json', 'plan']);
        assert.equal('cache_control' in requests[0].system[0], false);
        assert.equal(result._planner_configuration.strategy, 'hybrid-single-pass');
        assert.equal(result.planner_metrics.single_pass, true);
        assert.deepEqual(result.prompt_analysis, frontierAnalysis());
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('invalid Anthropic hybrid analysis falls back to two-pass at medium effort', async () => {
    const requests = [];
    const replies = [
        { prompt_analysis_json: '{', plan: frontierPlan() },
        frontierAnalysis(), frontierPlan(),
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return { ok: true, json: async () => ({
            model: 'claude-opus-5-5', stop_reason: 'end_turn',
            content: [{ type: 'text', text: JSON.stringify(replies.shift()) }],
            usage: { input_tokens: 100, output_tokens: 50 },
        }) };
    };
    try {
        const result = await createFrontierVideoPlan(
            'A dog runs through a park.', 'minimaxfast', 'requester-anthropic-hybrid-fallback', undefined,
            { plannerModel: 'claude-opus-5-5', plannerStrategy: 'hybrid-single-pass' },
        );
        assert.equal(requests.length, 3);
        assert.ok(requests.every(request => request.output_config.effort === 'medium'));
        assert.ok(result.planner_metrics.single_pass_fallback_seconds >= 0);
        assert.equal(result.planner_metrics.single_pass, undefined);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Anthropic refusal and provider failures never trigger two-pass hybrid fallback', async () => {
    const originalFetch = globalThis.fetch;
    const cases = [
        {
            name: 'stop_reason refusal',
            response: { ok: true, status: 200, json: async () => ({
                model: 'claude-opus-5-5', stop_reason: 'refusal',
                content: [],
                usage: { input_tokens: 100, output_tokens: 0 },
            }) },
            requests: 1,
            pattern: /Anthropic planner refused the request\./,
            rejected: true,
        },
        {
            name: 'stop_details refusal',
            response: { ok: true, status: 200, json: async () => ({
                model: 'claude-opus-5-5', stop_reason: 'end_turn',
                stop_details: { type: 'refusal', explanation: 'The request was refused.' },
                content: [{ type: 'text', text: 'I cannot help with that.' }],
                usage: { input_tokens: 100, output_tokens: 20 },
            }) },
            requests: 1,
            pattern: /refused/,
            rejected: true,
        },
        {
            name: 'provider error',
            response: { ok: false, status: 503, json: async () => ({
                error: { message: 'Anthropic temporarily unavailable.' },
            }) },
            requests: 2,
            pattern: /temporarily unavailable/,
            rejected: false,
        },
    ];
    try {
        for (const item of cases) {
            let requests = 0;
            const attempts = [];
            globalThis.fetch = async () => {
                requests += 1;
                return item.response;
            };
            await assert.rejects(
                createFrontierVideoPlan('A dog runs through a park.', 'minimaxfast',
                    `requester-${item.name}`, undefined, {
                        plannerModel: 'claude-opus-5-5',
                        plannerStrategy: 'hybrid-single-pass',
                        onAttempt: attempt => attempts.push(attempt),
                    }),
                error => {
                    assert.match(error.message, item.pattern);
                    assert.equal(error instanceof FrontierPlannerRejectedError, item.rejected);
                    if (item.rejected) {
                        assert.equal(error.reasonCode, 'provider_policy');
                        assert.equal(error.promptAnalysis, null);
                    }
                    return true;
                },
            );
            assert.equal(requests, item.requests);
            assert.equal(attempts.some(attempt => attempt.stage === 'single_pass_fallback'), false);
        }
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('recovery accepts a streamed Fable screenplay after the old four-minute cutoff', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
    t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
        const text = JSON.stringify({ prompt_analysis_json: JSON.stringify(frontierAnalysis()), plan: frontierPlan() });
        return { ok: true, headers: new Headers({ 'content-type': 'text/event-stream' }),
            body: (async function* () {
                const record = value => Buffer.from(`data: ${JSON.stringify(value)}\n\n`);
                yield record({ type: 'message_start', message: { usage: { input_tokens: 100 } } });
                t.mock.timers.tick(330_000);
                signal.throwIfAborted();
                yield record({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
                yield record({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 50 } });
            })() };
    });
    const result = await prepareRecoveryPlan({
        prompt: 'A dog runs through a park.', model: 'minimaxfast', requester: 'test', sources: [],
        options: { plannerModel: 'claude-fable-5-2', plannerStrategy: 'hybrid-single-pass' },
    });
    assert.equal(result.plan._planner_model, 'claude-fable-5-2');
    assert.equal(globalThis.fetch.mock.callCount(), 1);
});

test('an aborted Fable stream at the deadline goes straight to fallback', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
    t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
        t.mock.timers.tick(420_000);
        assert.ok(signal.aborted);
        throw new DOMException('This operation was aborted', 'AbortError');
    });
    await assert.rejects(prepareRecoveryPlan({
        prompt: 'A dog runs through a park.', model: 'minimaxfast', requester: 'test', sources: [],
        options: { plannerModel: 'claude-fable-5-2', plannerStrategy: 'hybrid-single-pass' },
    }), error => error.reasonCode === 'planner_timeout' && /420 seconds/.test(error.message));
    assert.equal(globalThis.fetch.mock.callCount(), 1);
});

test('Fable retries share seven minutes and a timeout hands the remaining budget to Muse', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
    const models = [];
    t.mock.method(globalThis, 'fetch', async (_url, { signal, body }) => {
        models.push(JSON.parse(body).model);
        if (models.length === 1) {
            t.mock.timers.tick(60_000);
            return { ok: false, status: 400, json: async () => ({ error: { message: 'Invalid response' } }) };
        }
        t.mock.timers.tick(360_000);
        signal.throwIfAborted();
        throw new Error('The second attempt outlived its deadline.');
    });
    const result = await prepareRecoveryPlanWithMuseFallback({
        prompt: 'A dog runs through a park.', model: 'minimaxfast', requester: 'test', sources: [],
        options: { plannerModel: 'claude-fable-5-2', plannerStrategy: 'hybrid-single-pass' },
        planner: async (prompt, model, requester, sources, options) => {
            if (options.plannerModel !== 'muse-wonder-1.0') {
                return createFrontierVideoPlan(prompt, model, requester, sources, options);
            }
            assert.equal(options.plannerDeadlineMs - Date.now(), 75_000);
            return { ...frontierPlan(), prompt_analysis: frontierAnalysis() };
        },
    });
    assert.deepEqual(models, ['claude-fable-5-2', 'claude-fable-5-2']);
    assert.equal(result.plan._planner_model, 'muse-wonder-1.0');
});

test('Anthropic refusal recovers through the real Muse adapter with an approved plan', async t => {
    const originalKey = config.metaApiKey;
    const originalFallback = process.env.VIDEO_MUSE_FALLBACK;
    config.metaApiKey = 'test-meta-key';
    process.env.VIDEO_MUSE_FALLBACK = '1';
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        requests.push(JSON.parse(init.body).model);
        if (url === 'https://api.anthropic.com/v1/messages') {
            return jsonResponse({ stop_reason: 'refusal', content: [],
                usage: { input_tokens: 100, output_tokens: 0 } });
        }
        assert.equal(url, 'https://api.meta.ai/v1/responses');
        return jsonResponse({ status: 'completed',
            output_text: JSON.stringify({ prompt_analysis: frontierAnalysis(), plan: frontierPlan() }),
            usage: { input_tokens: 100, output_tokens: 50 } });
    });
    try {
        const prepared = await prepareRecoveryPlanWithMuseFallback({
            prompt: 'A dog runs through a park.', model: 'minimaxfast', requester: 'test', sources: [],
            options: { plannerModel: 'claude-opus-5-5', plannerStrategy: 'hybrid-single-pass' },
        });
        assert.deepEqual(requests, ['claude-opus-5-5', 'muse-wonder-1.0']);
        assert.equal(prepared.plan._planner_model, 'muse-wonder-1.0');
        assert.equal(prepared.contract.prompt, 'A dog runs through a park.');
        assert.deepEqual(prepared.contract.analysis, frontierAnalysis());
    } finally {
        config.metaApiKey = originalKey;
        if (originalFallback === undefined) delete process.env.VIDEO_MUSE_FALLBACK;
        else process.env.VIDEO_MUSE_FALLBACK = originalFallback;
    }
});

test('single-pass frontier planner requires adaptation even when a policy-rejected screenplay is structurally valid', async () => {
    const analysis = frontierAnalysis();
    analysis.frontier_handling = {
        disposition: 'reject',
        reason_code: 'provider_policy',
        reason: 'The frontier path may not preserve the original intensity.',
    };
    const attempts = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse({
        status: 'completed',
        output_text: JSON.stringify({ prompt_analysis: analysis, plan: frontierPlan() }),
        model: VIDEO_PLANNER_MODEL,
    });
    try {
        await assert.rejects(() => createFrontierVideoPlan(
            'A dog runs through a park.', 'minimaxfast', 'requester-single-pass-salvage', undefined,
            { plannerStrategy: 'single-pass', onAttempt: attempt => attempts.push(attempt) },
        ), error => error instanceof FrontierPlannerRejectedError && error.reasonCode === 'provider_policy');
        assert.ok(attempts.some(attempt =>
            attempt.stage === 'single_pass_decision' && attempt.outcome === 'rejected'));
        assert.ok(!attempts.some(attempt => attempt.stage === 'single_pass_salvage'));
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('single-pass frontier planner routes locally when a rejected screenplay is unusable', async () => {
    const analysis = frontierAnalysis();
    analysis.frontier_handling = {
        disposition: 'reject',
        reason_code: 'provider_policy',
        reason: 'The frontier path may not preserve the original intensity.',
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse({
        status: 'completed',
        output_text: JSON.stringify({ prompt_analysis: analysis, plan: {} }),
        model: VIDEO_PLANNER_MODEL,
    });
    try {
        await assert.rejects(
            () => createFrontierVideoPlan(
                'A dog runs through a park.',
                'minimaxfast',
                'requester-single-pass-placeholder',
                undefined,
                { plannerStrategy: 'single-pass' },
            ),
            error => error instanceof FrontierPlannerRejectedError
                && error.reasonCode === 'provider_policy'
                && /provider_policy/.test(error.message),
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('single-pass frontier planner does not salvage an unrelated schema-valid placeholder', async () => {
    const analysis = frontierAnalysis();
    analysis.subjects = ['a cat'];
    analysis.actions = ['flies over the moon'];
    analysis.resolved_intent = 'A cat flies over the moon.';
    analysis.frontier_handling = {
        disposition: 'reject',
        reason_code: 'provider_policy',
        reason: 'The frontier path may not preserve the original intensity.',
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse({
        status: 'completed',
        output_text: JSON.stringify({ prompt_analysis: analysis, plan: frontierPlan() }),
        model: VIDEO_PLANNER_MODEL,
    });
    try {
        await assert.rejects(
            () => createFrontierVideoPlan(
                'A cat flies over the moon.',
                'minimaxfast',
                'requester-single-pass-unrelated',
                undefined,
                { plannerStrategy: 'single-pass' },
            ),
            error => error instanceof FrontierPlannerRejectedError
                && error.reasonCode === 'provider_policy',
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('single-pass frontier planner streams a complete provisional keyframe before completion', async () => {
    const combined = {
        prompt_analysis: frontierAnalysis(),
        plan: frontierPlan(),
    };
    combined.plan.keyframe.prompt = 'A left-facing brown dog poised to run screen right.';
    const expectedKeyframe = structuredClone(combined.plan.keyframe);
    reconcileFrontierKeyframeMotionGeometry({ keyframe: expectedKeyframe });
    const outputText = JSON.stringify(combined);
    const requests = [];
    const provisionalValues = [];
    let streamController;
    let announceProvisional;
    const provisionalSeen = new Promise(resolve => { announceProvisional = resolve; });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(init.body));
        const stream = new ReadableStream({
            start(controller) {
                streamController = controller;
                controller.enqueue(new TextEncoder().encode(
                    `event: response.output_text.delta\ndata: ${JSON.stringify({
                        type: 'response.output_text.delta',
                        delta: outputText,
                    })}\n\n`,
                ));
            },
        });
        return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
        });
    };
    try {
        const planning = createFrontierVideoPlan(
            'A dog runs through a park.',
            'minimaxfast',
            'requester-streaming-single-pass',
            undefined,
            {
                plannerStrategy: 'single-pass',
                onProvisionalKeyframe: value => {
                    provisionalValues.push(value);
                    announceProvisional();
                },
            },
        );
        await provisionalSeen;
        assert.equal(requests[0].stream, true);
        assert.equal(provisionalValues.length, 1);
        assert.deepEqual(provisionalValues[0].promptAnalysis, combined.prompt_analysis);
        assert.deepEqual(provisionalValues[0].keyframe, expectedKeyframe);
        streamController.enqueue(new TextEncoder().encode(
            `event: response.completed\ndata: ${JSON.stringify({
                type: 'response.completed',
                response: {
                    status: 'completed',
                    output_text: outputText,
                    model: VIDEO_PLANNER_MODEL,
                    service_tier: 'priority',
                    usage: {
                        input_tokens: 100,
                        output_tokens: 200,
                        input_tokens_details: { cached_tokens: 80 },
                    },
                },
            })}\n\n`,
        ));
        streamController.close();
        const result = await planning;
        assert.equal(result.planner_metrics.single_pass, true);
        assert.deepEqual(result.keyframe, expectedKeyframe);
    } finally {
        globalThis.fetch = originalFetch;
        try {
            streamController?.close?.();
        } catch {
            // The successful path already closed the synthetic stream.
        }
    }
});

test('invalid single-pass output falls back to the unchanged two-pass planner', async () => {
    const requests = [];
    const replies = [
        {
            status: 'completed',
            output_text: JSON.stringify({
                prompt_analysis: frontierAnalysis('generated'),
                plan: frontierPlan(),
            }),
            model: VIDEO_PLANNER_MODEL,
        },
        { status: 'completed', output_text: JSON.stringify(frontierAnalysis()), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan()), model: VIDEO_PLANNER_MODEL },
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return jsonResponse(replies.shift());
    };
    try {
        const result = await createFrontierVideoPlan(
            'A dog runs through a park.',
            'minimaxfast',
            'requester-single-fallback',
            undefined,
            {
                plannerStrategy: 'single-pass',
                analysisReasoningEffort: 'medium',
                screenplayReasoningEffort: 'medium',
            },
        );
        assert.equal(requests.length, 3);
        assert.equal(requests[0].text.format.name, 'local_video_analysis_and_screenplay');
        assert.equal(requests[1].text.format.name, 'local_video_prompt_analysis');
        assert.equal(requests[2].text.format.name, 'local_video_screenplay');
        assert.equal(requests[0].reasoning.effort, 'medium');
        assert.equal(requests[1].reasoning.effort, 'high');
        assert.equal(requests[2].reasoning.effort, 'high');
        assert.ok(result.planner_metrics.single_pass_fallback_seconds >= 0);
        assert.equal(result.planner_metrics.single_pass, undefined);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('frontier planner repairs a complete screenplay that violates its dialogue contract', async () => {
    const requests = [];
    const spoken = [{
        speaker_id: 'dog', language: 'English', delivery: 'curious', text: 'Cheese is our future.',
    }];
    const replies = [
        { status: 'completed', output_text: JSON.stringify(frontierAnalysis('generated')), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan()), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan(spoken)), model: VIDEO_PLANNER_MODEL },
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return jsonResponse(replies.shift());
    };
    try {
        const result = await createFrontierVideoPlan(
            'A cat and dog discuss cheese.', 'minimaxfast', 'requester-2', undefined,
        );
        assert.equal(result.planner_metrics.screenplay_attempts, 2);
        assert.equal(result.segments[0].shots[0].dialogue[0].text, 'Cheese is our future.');
    } finally {
        globalThis.fetch = originalFetch;
    }
    assert.equal(requests.length, 3);
    assert.match(requests[2].input[1].content[0].text, /omitted dialogue required/);
});

test('frontier planner replaces creative-brief recitation with original scene dialogue', async () => {
    const requests = [];
    const analysis = frontierAnalysis('generated');
    analysis.request_form = 'visual_direction';
    analysis.resolved_intent = 'A captain leads her fleet into a better tomorrow.';
    const inventedNarration = [{
        speaker_id: 'narrator', language: 'English', delivery: 'dramatic',
        text: 'And there she was, the captain herself leading the fleet into a better tomorrow.',
    }];
    const originalDialogue = [{
        speaker_id: 'captain', language: 'English', delivery: 'commanding', text: 'Hold formation!',
    }];
    const replies = [
        { status: 'completed', output_text: JSON.stringify(analysis), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan(inventedNarration)), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan(originalDialogue)), model: VIDEO_PLANNER_MODEL },
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return jsonResponse(replies.shift());
    };
    try {
        const result = await createFrontierVideoPlan(
            'And there she was, the captain herself leading the fleet into a better tomorrow.',
            'minimaxfast',
            'requester-visual-prose',
            undefined,
        );
        assert.equal(result.planner_metrics.screenplay_attempts, 2);
        assert.equal(result.segments[0].shots[0].dialogue[0].text, 'Hold formation!');
    } finally {
        globalThis.fetch = originalFetch;
    }
    assert.equal(requests.length, 3);
    assert.match(requests[2].input[1].content[0].text, /recited the visual creative brief as dialogue/);
});

test('frontier planner reports a missing-dialogue plan to recovery without inventing substitute speech', async () => {
    const replies = [
        { status: 'completed', output_text: JSON.stringify(frontierAnalysis('generated')), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan()), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan()), model: VIDEO_PLANNER_MODEL },
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(replies.shift());
    try {
        await assert.rejects(() => createFrontierVideoPlan(
            'A cat and dog discuss cheese.', 'minimaxfast', 'requester-best-effort', undefined,
        ), /omitted dialogue required/);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('frontier analysis can explicitly route a rejected request to local planning', async () => {
    const analysis = frontierAnalysis();
    analysis.frontier_handling = {
        disposition: 'reject',
        reason_code: 'provider_policy',
        reason: 'This frontier path cannot preserve the request faithfully.',
    };
    const replies = [
        { status: 'completed', output_text: JSON.stringify(analysis), model: VIDEO_PLANNER_MODEL },
    ];
    const attempts = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(replies.shift());
    try {
        await assert.rejects(
            () => createFrontierVideoPlan(
                'A request routed locally.', 'minimaxfast', 'requester-rejected', undefined,
                { onAttempt: attempt => attempts.push(attempt) },
            ),
            error => error instanceof FrontierPlannerRejectedError
                && error.reasonCode === 'provider_policy',
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
    assert.equal(replies.length, 0);
    assert.ok(attempts.some(attempt =>
        attempt.stage === 'prompt_analysis_decision' && attempt.outcome === 'rejected'));
});

test('two protected-dialogue fidelity failures route local instead of compiling counter-speech', async () => {
    const analysis = frontierAnalysis('verbatim');
    analysis.request_form = 'verbatim_utterance';
    analysis.dialogue_contract.lines = [{
        speaker_hint: 'speaker', text: 'Hello there.', verbatim: true,
    }];
    const counterSpeech = [{
        speaker_id: 'speaker', language: 'English', delivery: 'firm', text: 'I will say something else.',
    }];
    const replies = [
        { status: 'completed', output_text: JSON.stringify(analysis), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan(counterSpeech)), model: VIDEO_PLANNER_MODEL },
        { status: 'completed', output_text: JSON.stringify(frontierPlan(counterSpeech)), model: VIDEO_PLANNER_MODEL },
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(replies.shift());
    try {
        await assert.rejects(
            () => createFrontierVideoPlan(
                'Say exactly: Hello there.', 'minimaxfast', 'requester-counter-speech', undefined,
            ),
            error => error instanceof FrontierPlannerRejectedError
                && error.reasonCode === 'cannot_faithfully_fulfill',
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('dialogue language keeps only the language name', () => {
    const cases = [
        ['English as written', 'English'],
        ['English (verbatim)', 'English'],
        ['English, exactly as supplied', 'English'],
        ['English with a Mexican-American Spanglish accent', 'English'],
        ['verbatim Spanish', 'Spanish'],
        ['en-US', 'English'],
        ['es', 'Spanish'],
        ['Spanish-English code-switching', 'Spanish-English code-switching'],
        ['Mexican Spanish', 'Mexican Spanish'],
        ['', 'English'],
        ['N/A', 'English'],
        [undefined, 'English'],
    ];
    for (const [value, expected] of cases) {
        assert.equal(normalizedDialogueLanguage(value), expected, `language ${JSON.stringify(value)}`);
    }
});

test('the planner picks a single language tag even for bilingual dialogue', () => {
    const dialogue = VIDEO_PLAN_SCHEMA.properties.segments.items.properties.shots.items.properties.dialogue.items;
    for (const instruction of [dialogue.properties.language.description, VIDEO_PLANNER_INSTRUCTIONS]) {
        assert.match(instruction, /one language name per line/i);
        assert.match(instruction, /keep all words in their original languages/i);
        assert.doesNotMatch(instruction, /Spanish-English code-switching/i);
    }
});

test('best-effort compiler strips fidelity notes from dialogue.language', () => {
    const plan = frontierPlan([{
        speaker_id: 'OALGO',
        language: 'English as written',
        delivery: 'Clearly audible Mexican-American Spanglish accent.',
        text: 'Hello, Astra.',
    }]);
    const compiled = compileBestEffortFrontierVideoPlan(
        plan, frontierAnalysis('generated'), 'OALGO greets Astra.', 'minimax',
    );
    assert.equal(compiled.segments[0].shots[0].dialogue[0].language, 'English');
    assert.equal(compiled.segments[0].shots[0].dialogue[0].text, 'Hello, Astra.');
});

test('screenplay schema and compiler carry the planner spoken form of a line', () => {
    const dialogueSchema = VIDEO_PLAN_SCHEMA.properties.segments.items.properties.shots.items.properties.dialogue.items;
    assert.ok(dialogueSchema.required.includes('spoken_text'));
    assert.match(dialogueSchema.properties.spoken_text.description, /WTF/);
    const compile = (spoken_text) => compileBestEffortFrontierVideoPlan(
        frontierPlan([{
            speaker_id: 'OALGO',
            language: 'English',
            delivery: 'boastful',
            text: 'WTF, no refunds? SMH',
            ...(spoken_text === undefined ? {} : { spoken_text }),
        }]),
        frontierAnalysis('generated'),
        'OALGO complains about refunds.',
        'minimax',
    ).segments[0].shots[0].dialogue[0];
    const expanded = compile('What the fuck, no refunds? Shaking my head');
    assert.equal(expanded.text, 'WTF, no refunds? SMH');
    assert.equal(expanded.spoken_text, 'What the fuck, no refunds? Shaking my head');
    for (const copied of ['WTF, no refunds? SMH', '', undefined]) {
        assert.equal('spoken_text' in compile(copied), false, `spoken_text ${JSON.stringify(copied)}`);
    }
});

test('planner voices plain typos corrected but keeps intentional spelling and grammar', () => {
    const dialogueSchema = VIDEO_PLAN_SCHEMA.properties.segments.items.properties.shots.items.properties.dialogue.items;
    assert.match(dialogueSchema.properties.spoken_text.description, /accidental English typo is corrected/);
    assert.match(dialogueSchema.properties.spoken_text.description, /Slang, dialect, deliberate or joke spellings/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /correct an English word the user plainly mistyped/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /deliberate misspellings and joke spellings \(stronk, yurope, iloominarty\)/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Never correct grammar or word choice and never add, drop, or reorder a word/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Never put an expansion or correction into dialogue\.text itself/);
    const line = compileBestEffortFrontierVideoPlan(
        frontierPlan([{
            speaker_id: 'OALGO', language: 'English', delivery: 'smug',
            text: "dont tell my aunt, she'll get jelous o algo",
            spoken_text: "don't tell my aunt, she'll get jealous o algo",
        }]),
        frontierAnalysis('generated'), 'OALGO brags.', 'minimax',
    ).segments[0].shots[0].dialogue[0];
    assert.equal(line.text, "dont tell my aunt, she'll get jelous o algo");
    assert.equal(line.spoken_text, "don't tell my aunt, she'll get jealous o algo");
});

test('screenplay contract asks for full-speed action and a separate starting pose', () => {
    const shot = VIDEO_PLAN_SCHEMA.properties.segments.items.properties.shots.items;
    assert.ok(shot.required.includes('starting_pose'));
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Stage physical action at real speed/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Fill shot\.starting_pose for the first shot of every segment/);
});

test('screenplay schema and compiler keep a silent dialogue beat only before a later line in its shot', () => {
    const dialogueSchema = VIDEO_PLAN_SCHEMA.properties.segments.items.properties.shots.items.properties.dialogue.items;
    assert.ok(dialogueSchema.required.includes('beat_before'));
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /beat_before/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /use a sniff, sigh, or laugh only when the moment gives a reason/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /anchor it in shot\.visual by timing or meaning/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Never repeat, copy, or quote dialogue words inside shot\.visual/);
    const line = (text, beat_before) => ({ speaker_id: 'OALGO', language: 'English', delivery: 'boastful', text, beat_before });
    const dialogue = compileBestEffortFrontierVideoPlan(
        frontierPlan([
            line('No refunds?', 'He takes a breath.'),
            line('Then I keep the receipt.', 'He folds the receipt into his shirt pocket.'),
            line('Forever.', 'He mouths "wow".'),
            line('Mayne.', ''),
        ]),
        frontierAnalysis('generated'),
        'OALGO complains about refunds.',
        'minimax',
    ).segments[0].shots[0].dialogue;
    assert.deepEqual(dialogue.map(entry => entry.beat_before),
        [undefined, 'He folds the receipt into his shirt pocket', undefined, undefined]);
    assert.equal('beat_before' in dialogue[0], false);
});

test('visual dialogue-cue sanitizer strips spoken cues while preserving props and visible text', () => {
    const line1 = "no README neither. if u gotta ask what it does it's not for u.";
    const line2 = "shit i wish i could put u on but it's really a personal vibe u know.";
    const visual = "Speaking with synchronized lips, on no README neither he shrugs his heavy shoulders, pursed lips pressed. On it's not for u he lowers the laptop lid halfway with one finger. On i wish i could put u on he lays his right palm flat on his chest, then shakes his head slowly on personal vibe.";
    const cleaned = stripDialogueCuesFromVisual(visual, [line1, line2]);
    assert.equal(
        cleaned,
        'Speaking with synchronized lips, he shrugs his heavy shoulders, pursed lips pressed. He lowers the laptop lid halfway with one finger. He lays his right palm flat on his chest, then shakes his head slowly.',
    );

    // Explicit speech verb and quoted cues are stripped; physical prepositions and required visible signs stay intact.
    const propVisual = 'He slides the laptop toward his chest as he says personal thing, and sets a mug on the wooden desk. On zero dependencies he jerks his thumb at the "ZERO DEPENDENCIES JUST VIBES" sign.';
    const cleanedProp = stripDialogueCuesFromVisual(
        propVisual,
        ['this repo is kinda like a personal thing on the wooden desk zero dependencies'],
        ['ZERO DEPENDENCIES JUST VIBES'],
    );
    assert.equal(
        cleanedProp,
        'He slides the laptop toward his chest, and sets a mug on the wooden desk. He jerks his thumb at the "ZERO DEPENDENCIES JUST VIBES" sign.',
    );

    // Split multi-line shot cleans frame-0 opening boilerplate, dead beat_before, and cross-segment dialogue cues.
    const longPlan = frontierPlan([
        {
            speaker_id: 'Meximutt',
            language: 'English',
            delivery: 'smug',
            text: "i ain't gon lie this repo is kinda like a personal thing to me you get what i'm saying.",
            beat_before: '',
        },
        {
            speaker_id: 'Meximutt',
            language: 'English',
            delivery: 'hushed',
            text: "it's like a private repo vibe u feel me.",
            beat_before: 'tilts the laptop lid down toward his chest',
        },
    ]);
    longPlan.segments[0].shots[0].visual = 'Opens on the exact supplied frame. From 00:00.000 to 00:00.350 Meximutt is silent, mouth closed. Then, speaking with synchronized lips, he slides the laptop toward his chest as he says personal thing. On private repo vibe he tilts the lid down.';
    const compiled = compileBestEffortFrontierVideoPlan(
        longPlan,
        frontierAnalysis('generated'),
        'Meximutt rants about his private repo.',
        'minimax',
    );
    assert.equal(compiled.segments.length, 2);
    assert.doesNotMatch(compiled.segments[0].shots[0].visual, /personal thing|private repo vibe/i);
    assert.doesNotMatch(compiled.segments[1].shots[0].visual, /Opens on the exact supplied frame|personal thing|private repo vibe/i);
    assert.equal('beat_before' in compiled.segments[1].shots[0].dialogue[0], false);
    assert.equal(stripDialogueCuesFromPlanVisuals(compiled), 0);
});

test('best-effort compiler preserves all beats and extends generation beyond the render budget', () => {
    const plan = frontierPlan();
    plan.segments = Array.from({ length: 8 }, (_, index) => ({
        ...structuredClone(plan.segments[0]),
        title: `Beat ${index + 1}`,
        transition: index === 0 ? 'start' : 'cut',
        target_seconds: 20,
        shots: [{ ...structuredClone(plan.segments[0].shots[0]), duration_seconds: 20 }],
    }));
    const compiled = compileBestEffortFrontierVideoPlan(
        plan,
        frontierAnalysis(),
        'A dog runs through three stages.',
        'ltxfast',
    );
    assert.equal(compiled.segments.reduce((sum, segment) => sum + segment.target_seconds, 0), 160);
    assert.equal(compiled.segments.length, 8);
    assert.equal(compiled.recovery_extended, true);
    assert.doesNotThrow(
        () => validateFrontierVideoPlanForKeyframe(
            compiled, 'ltxfast', 'A dog runs through three stages.',
        ),
    );
});

test('oversized screenplays keep a validated opening without fallback or recovery retries', async (t) => {
    // 73501a51: generated duration exceeded 120s even though final-cut timing fitted.
    for (const strategy of ['single-pass', 'hybrid-single-pass', 'two-pass']) {
        for (const shorterOutput of [true, false]) {
            const candidate = frontierPlan();
            const lines = Array.from({ length: 12 }, (_, index) =>
                `Opening chapter ${index}: the dog tells us another story.`);
            candidate.segments = lines.map((text, index) => ({
                ...structuredClone(candidate.segments[0]), title: `Chapter ${index}`,
                transition: index ? 'cut' : 'start', target_seconds: 15,
                output_seconds: shorterOutput ? 8 : 15,
                shots: [{ ...structuredClone(candidate.segments[0].shots[0]), duration_seconds: 15,
                    dialogue: [{ speaker_id: 'dog', language: 'English', delivery: 'natural', text }] }],
            }));
            candidate.segment_keyframes = lines.slice(1).map((_, index) => ({
                segment_index: index + 2, prompt: `Chapter ${index + 1}`,
            }));
            const analysis = frontierAnalysis('verbatim');
            analysis.dialogue_contract.lines = [{ speaker_hint: 'dog', text: lines.join(' '), verbatim: true }];
            const prompt = `The dog says "${lines.join(' ')}"`;
            const hybrid = strategy === 'hybrid-single-pass';
            const replies = strategy === 'two-pass' ? [analysis, candidate] : [hybrid
                ? { prompt_analysis_json: JSON.stringify(analysis), plan: candidate }
                : { prompt_analysis: analysis, plan: candidate }];
            let calls = 0;
            const mock = t.mock.method(globalThis, 'fetch', async () => {
                calls++;
                assert.ok(replies.length, 'An oversized valid plan must not request fallback or repair.');
                const reply = replies.shift();
                return jsonResponse(hybrid ? {
                    model: 'claude-opus-5-5', stop_reason: 'end_turn',
                    content: [{ type: 'text', text: JSON.stringify(reply) }],
                } : { status: 'completed', output_text: JSON.stringify(reply), model: VIDEO_PLANNER_MODEL });
            });
            try {
                const prepared = await prepareRecoveryPlan({ prompt, model: 'minimax', requester: 'duration-cut',
                    sources: [], options: { plannerStrategy: strategy,
                        plannerModel: hybrid ? 'claude-opus-5-5' : VIDEO_PLANNER_MODEL } });
                const result = prepared.plan;
                assert.equal(calls, strategy === 'two-pass' ? 2 : 1);
                assert.equal(result.segments.length, 8);
                assert.equal(result.segments.reduce((sum, segment) => sum + segment.target_seconds, 0), 120);
                assert.deepEqual(result.segments.map(segment => segment.shots[0].dialogue[0].text), lines.slice(0, 8));
                assert.equal(result.duration_truncation.omitted_segments.length, 4);
                assert.ok(result.segment_keyframes.every(frame => frame.segment_index <= 8));
                assert.deepEqual(prepared.contract.segments, result.segments);
                assert.match(prepared.notice, /rest of the story was omitted.*120-second limit/);
                assert.equal(prepared.contract.notice, prepared.notice);
                assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(result, 'minimax', prompt));
                assert.doesNotThrow(() => approvedRecoveryContract(JSON.parse(JSON.stringify(result)), prompt));
                const before = structuredClone(result);
                truncateAutomaticVideoPlan(result);
                assert.deepEqual(result, before, 'The cutoff survives repeated processing.');
                const damaged = structuredClone(result);
                damaged.segments[0].shots[0].dialogue[0].text = 'Different words.';
                assert.throws(() => approvedRecoveryContract(damaged, prompt), /unchanged opening/);
            } finally { mock.mock.restore(); }
        }
    }
});

test('LTX recovery preserves the duration cut in its own twenty-second render windows', async (t) => {
    const candidate = frontierPlan();
    candidate.segments = Array.from({ length: 8 }, (_, index) => ({
        ...structuredClone(candidate.segments[0]), target_seconds: 20, output_seconds: 20,
        transition: index ? 'cut' : 'start',
        shots: [{ ...structuredClone(candidate.segments[0].shots[0]), duration_seconds: 20 }],
    }));
    const mock = t.mock.method(globalThis, 'fetch', async () => jsonResponse({
        status: 'completed', model: VIDEO_PLANNER_MODEL,
        output_text: JSON.stringify({ prompt_analysis: frontierAnalysis(), plan: candidate }),
    }));
    try {
        const prepared = await prepareRecoveryPlan({ prompt: 'A dog runs through a park.',
            model: 'ltxfast', requester: 'duration-cut-ltx', sources: [],
            options: { plannerModel: VIDEO_PLANNER_MODEL, plannerStrategy: 'single-pass' } });
        assert.equal(prepared.plan.segments.length, 6);
        assert.deepEqual(prepared.plan.segments.map(segment => segment.target_seconds), Array(6).fill(20));
        assert.equal(prepared.contract.segments.length, 6);
        assert.equal(mock.mock.callCount(), 1);
    } finally { mock.mock.restore(); }
});

test('duration cutoff preserves segment boundaries, short plans, and explicit duration contracts', () => {
    const candidate = frontierPlan();
    const short = structuredClone(candidate);
    truncateAutomaticVideoPlan(short);
    assert.deepEqual(short, candidate);
    candidate.segments = Array.from({ length: 10 }, () => ({
        ...structuredClone(candidate.segments[0]), target_seconds: 13, output_seconds: 13,
    }));
    const explicit = structuredClone(candidate);
    truncateAutomaticVideoPlan(explicit, 130);
    assert.deepEqual(explicit, candidate);
    truncateAutomaticVideoPlan(candidate);
    assert.equal(candidate.segments.length, 9);
    assert.equal(candidate.segments.reduce((sum, segment) => sum + segment.target_seconds, 0), 117);
    assert.throws(() => approvedRecoveryContract(candidate, 'A 117 second video.'), /explicit runtime/);
});

test('exhaustive sequential coverage rejects rosters that exceed the generated-footage cap', () => {
    const analysis = frontierAnalysis('verbatim');
    analysis.presentation = 'video game character selection screen';
    analysis.dialogue_contract.lines = [{
        speaker_hint: 'each roster member', text: 'Present.', verbatim: true,
    }];
    analysis.coverage_contract = {
        mode: 'exhaustive',
        members: [...UNIQUE_US_PRESIDENTS],
        presentation: 'sequential',
        per_member_dialogue: true,
        per_member_label: true,
    };
    const plan = frontierPlan([{
        speaker_id: 'each roster member',
        language: 'English',
        delivery: 'clear',
        text: 'Present.',
    }]);
    assert.throws(
        () => expandExhaustiveSequentialPlan(plan, analysis, 'minimax'),
        /needs at least 225s of generated footage.*120s generation limit/,
    );
});

test('frontier validation rejects any screenplay above the generated-footage cap', () => {
    const plan = frontierPlan();
    plan.segments = Array.from({ length: 25 }, (_, index) => ({
        ...structuredClone(plan.segments[0]),
        title: `Generated beat ${index + 1}`,
        transition: index === 0 ? 'start' : 'cut',
        target_seconds: 5,
        shots: [{ ...structuredClone(plan.segments[0].shots[0]), duration_seconds: 5 }],
    }));
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimax'),
        /125\.0s of generated footage.*120s generation limit/,
    );
});

test('broker rejects a representative screenplay for an explicit every-president request', () => {
    const plan = frontierPlan([{
        speaker_id: 'presidents', language: 'English', delivery: 'clear', text: 'Present.',
    }]);
    plan.semantic_analysis = {
        coverage_contract: {
            mode: 'representative',
            members: [],
            presentation: 'simultaneous',
            per_member_dialogue: false,
            per_member_label: false,
        },
    };
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(
            plan,
            'minimax',
            'Every president says "Present" in a character selection screen.',
        ),
        /did not preserve the explicit every-president roster/,
    );
});

function simultaneousRosterPlan(members, visual) {
    const plan = frontierPlan();
    plan.prompt_analysis = frontierAnalysis();
    plan.prompt_analysis.coverage_contract = {
        mode: 'exhaustive', members, presentation: 'simultaneous',
        per_member_dialogue: false, per_member_label: false,
    };
    plan.segments[0].shots[0].visual = visual;
    return plan;
}

test('simultaneous roster coverage tolerates formatting without rewriting the plan', () => {
    const plan = simultaneousRosterPlan(
        ['Cyan-suited racer', 'Magenta Racer', 'Yellow_Racer'],
        'CYAN suited racer leads Magenta   Racer and Yellow-Racer toward the finish.',
    );
    const before = structuredClone(plan);
    assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax'));
    assert.deepEqual(plan, before);
});

test('simultaneous coverage preserves continuity-defined cast identities in existing screenplays', () => {
    const plan = simultaneousRosterPlan(['Robot 1', 'Robot 2'],
        'The cobalt-blue robot hands an umbrella to the warm-yellow robot.');
    plan.continuity_bible = 'Exactly two robots remain visible: Robot 1 is cobalt blue and Robot 2 is warm yellow.';
    assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax'));
});

test('a roster copied only into analysis does not establish screenplay coverage', () => {
    const plan = simultaneousRosterPlan(['Cyan Racer', 'Yellow Racer'], 'Cyan Racer races toward the finish.');
    assert.throws(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax'), /omitted exhaustive roster members: Yellow Racer/);
});

test('simultaneous roster coverage rejects missing, partial and ambiguous names', () => {
    for (const [members, visual, missing] of [
        [['Cyan Racer', 'Yellow Racer'], 'Cyan Racer leads the group of two racers.', 'Yellow Racer'],
        [['Cyan Racer', 'Yellow Racer'], 'Cyan Racer leads yellow toward the finish.', 'Yellow Racer'],
        [['Racer 1', 'Racer 10'], 'Racer 10 speeds down the track.', 'Racer 1'],
        [['Ann', 'Ann Lee'], 'Ann Lee runs down the track.', 'Ann'],
        [['Lee'], 'Leela runs down the track.', 'Lee'],
        [['王'], '王明 runs down the track.', '王'],
        [['C++'], 'CCC runs down the track.', 'C++'],
    ]) {
        const plan = simultaneousRosterPlan(members, visual);
        assert.throws(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax'), error => {
            assert.equal(error.message, `The screenplay omitted exhaustive roster members: ${missing}`);
            return true;
        });
    }
    const plan = simultaneousRosterPlan(['Ann', 'Ann Lee', 'C++', '王'], 'Ann Lee and Ann run beside C++ and 王.');
    assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax'));
});

test('simultaneous roster matching never assembles a name across different shots', () => {
    const plan = simultaneousRosterPlan(['Cyan Racer'], 'Cyan');
    plan.segments[0].shots[0].camera = 'Racer';
    plan.segments[0].shots.push({ ...plan.segments[0].shots[0], visual: 'Racer' });
    assert.throws(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax'), /omitted exhaustive roster members: Cyan Racer/);
});

test('simultaneous roster coverage rejects duplicate and empty normalized names', () => {
    const duplicate = simultaneousRosterPlan(['Cyan_Racer', 'cyan-racer'], 'Cyan Racer runs.');
    assert.throws(() => validateFrontierVideoPlanForKeyframe(duplicate, 'minimax'), /duplicate roster members/);
    const empty = simultaneousRosterPlan(['---'], 'A racer runs.');
    assert.throws(() => validateFrontierVideoPlanForKeyframe(empty, 'minimax'), /requires complete roster member names/);
});

test('single-pass and two-pass planners request stable visual roster names and accept full coverage', async t => {
    for (const plannerStrategy of ['single-pass', 'two-pass']) {
        const plan = simultaneousRosterPlan(['Cyan Racer', 'Magenta Racer', 'Yellow Racer'],
            'Cyan Racer and Yellow Racer race alongside Magenta Racer toward the finish.');
        const prompt_analysis = plan.prompt_analysis;
        delete plan.prompt_analysis;
        const replies = plannerStrategy === 'single-pass' ? [{ prompt_analysis, plan }] : [prompt_analysis, plan];
        const requests = [];
        const mock = t.mock.method(globalThis, 'fetch', async (_url, init) => {
            requests.push(JSON.parse(init.body));
            assert.ok(replies.length, 'No unnecessary retry or repair should be requested.');
            return jsonResponse({ status: 'completed', output_text: JSON.stringify(replies.shift()), model: VIDEO_PLANNER_MODEL });
        });
        try {
            const result = await createFrontierVideoPlan('Exactly three arcade racers approach a finish line.',
                'minimax', 'roster-regression', undefined, { plannerStrategy });
            assert.equal(requests.length, plannerStrategy === 'single-pass' ? 1 : 2);
            assert.match(requests.at(-1).instructions, /use each complete coverage_contract\.members name verbatim in at least one shot\.visual/);
            assert.match(result.segments[0].shots[0].visual, /Cyan Racer and Yellow Racer race alongside Magenta Racer/);
        } finally { mock.mock.restore(); }
    }
});

test('exhaustive sequential coverage rejects silent roster omission', () => {
    const analysis = frontierAnalysis('verbatim');
    analysis.dialogue_contract.lines = [{
        speaker_hint: 'each roster member', text: 'Present.', verbatim: true,
    }];
    analysis.coverage_contract = {
        mode: 'exhaustive',
        members: ['First Member', 'Second Member', 'Third Member'],
        presentation: 'sequential',
        per_member_dialogue: true,
        per_member_label: true,
    };
    const plan = frontierPlan([{
        speaker_id: 'each roster member', language: 'English', delivery: 'clear', text: 'Present.',
    }]);
    expandExhaustiveSequentialPlan(plan, analysis, 'minimax');
    plan.prompt_analysis = analysis;
    plan.segments.pop();
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(plan, 'minimax'),
        /missing: Third Member|expected 3 labeled member segments/,
    );
});

test('exhaustive sequential coverage keeps authored per-member action segments', () => {
    // Job 9f703f02: "3 fat woman doing 360 spins, each one progressively getting
    // faster" became three identical selection-screen idles.
    const analysis = frontierAnalysis();
    analysis.coverage_contract = {
        mode: 'exhaustive',
        members: ['Woman 1', 'Woman 2', 'Woman 3'],
        presentation: 'sequential',
        per_member_dialogue: false,
        per_member_label: false,
    };
    const actions = [
        'Woman 1, a fat adult in red, completes one measured 360-degree spin.',
        'Woman 2, a fat adult in teal, completes a distinctly faster 360-degree spin.',
        'Woman 3, a fat adult in yellow, spins so fast she becomes a rotational blur.',
    ];
    const plan = frontierPlan();
    plan.segments = actions.map((visual, index) => ({
        ...structuredClone(plan.segments[0]),
        title: `Spin ${index + 1}`,
        transition: index === 0 ? 'start' : 'cut',
        shots: [{ ...structuredClone(plan.segments[0].shots[0]), visual }],
    }));
    expandExhaustiveSequentialPlan(plan, analysis, 'minimax');
    assert.deepEqual(plan.segments.map(segment => segment.shots[0].visual), actions);
    assert.deepEqual(plan.segments.map(segment => segment.title), ['Woman 1', 'Woman 2', 'Woman 3']);
    assert.equal(plan.segment_keyframes, undefined);
    assert.doesNotMatch(plan.keyframe.prompt, /selected member|nameplate/);
    plan.prompt_analysis = analysis;
    validateFrontierVideoPlanForKeyframe(plan, 'minimax');

    const compact = frontierPlan();
    expandExhaustiveSequentialPlan(compact, analysis, 'minimax');
    assert.deepEqual(compact.segments.map(segment => segment.title), ['Woman 1', 'Woman 2', 'Woman 3']);
});

test('best-effort compiler preserves required visible text and the visual motion spine', () => {
    const analysis = frontierAnalysis();
    analysis.visible_text_contract = {
        mode: 'required',
        items: [{ text: 'NIGHT OWL', role: 'wordmark', timing: 'final hold' }],
    };
    analysis.motion_design_contract = {
        mode: 'visual_spine',
        spine: 'crescent-shaped steam trail',
        style_invariants: ['cream vapor on indigo'],
        transition_rules: ['steam carries the scene transition'],
    };
    const compiled = compileBestEffortFrontierVideoPlan(
        frontierPlan(),
        analysis,
        'A brand film for "NIGHT OWL" using a crescent-shaped steam trail.',
        'minimaxfast',
        'missing audiovisual contracts',
    );
    assert.match(compiled.segments[0].shots[0].visual, /"NIGHT OWL"/);
    assert.match(compiled.continuity_bible, /crescent-shaped steam trail/);
    assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(
        compiled,
        'minimaxfast',
        'A brand film for "NIGHT OWL" using a crescent-shaped steam trail.',
    ));
});

test('broker validation splits long H3 dialogue and still catches literal omissions', () => {
    const plan = frontierPlan([{
        speaker_id: 'dog', language: 'English', delivery: 'fast',
        text: Array.from({ length: 50 }, (_, index) => `word${index}`).join(' '),
    }]);
    const originalText = plan.segments[0].shots[0].dialogue[0].text;
    const prompt = `A dog says "${originalText}".`;
    assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(plan, 'minimaxfast', prompt));
    assert.ok(plan.segments.length > 1);
    assert.ok(plan.segments.every(segment => segment.target_seconds <= 15));
    assert.equal(plan.segments.flatMap(segment => segment.shots.flatMap(shot => shot.dialogue.map(line => line.text))).join(' '), originalText);
    const missingWord = structuredClone(plan);
    missingWord.segments[0].shots[0].dialogue[0].text = missingWord.segments[0].shots[0].dialogue[0].text.replace('word1 ', '');
    assert.throws(() => validateFrontierVideoPlanForKeyframe(missingWord, 'minimaxfast', prompt), /omitted quoted wording/);
    const literalPlan = frontierPlan();
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(literalPlan, 'minimaxfast', 'Show 623996725509750785 saying "hello".'),
        /omitted quoted wording/,
    );
});

test('broker validation requires one short verbatim H3 line in the first shot', () => {
    const analysis = frontierAnalysis('verbatim');
    analysis.dialogue_contract.lines = [{
        speaker_hint: 'racer',
        text: 'Not today!',
        verbatim: true,
    }];
    const plan = frontierPlan([]);
    plan.prompt_analysis = analysis;
    plan.segments[0].shots.push({
        duration_seconds: 2,
        visual: 'The racer glances at a rival and speaks.',
        camera: 'Cockpit close-up.',
        audio: 'Low engine hum.',
        dialogue: [{
            speaker_id: 'racer',
            language: 'English',
            delivery: 'defiant',
            text: 'Not today!',
        }],
    });
    assert.throws(
        () => validateFrontierVideoPlanForKeyframe(
            plan,
            'minimax',
            'A racer says "Not today!"',
        ),
        /move it to the beginning/,
    );
    assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(
        plan,
        'minimax',
        'After crossing the finish line, a racer says "Not today!"',
    ));
    for (const prompt of [
        'A racer walks to the car, close up to the face, racer says "Not today!"',
        'A racer enters the cockpit; racer says "Not today!"',
        '[Shot 1] The racer waits. [Shot 2] At 00:04.500, the racer says "Not today!"',
        '[Shot 1] The racer waits. [Shot 2] The racer says "Not today!"',
        'At 00:04.500, the racer says "Not today!"',
    ]) assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax', prompt));
    for (const prompt of [
        'A racer walks while he says "Not today!"',
        'A racer, wearing a red suit, says "Not today!"',
        '[Shot 1] At 00:00.000, the racer says "Not today!"',
    ]) assert.throws(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax', prompt), /move it to the beginning/);
    analysis.dialogue_contract.lines[0].text = 'mae Luis libereme, necesito cotizar mae, saqueme de aqui';
    plan.segments[0].shots[1].dialogue[0].text = analysis.dialogue_contract.lines[0].text;
    assert.doesNotThrow(() => validateFrontierVideoPlanForKeyframe(plan, 'minimax',
        'bot is in cell close, walks to the cell bars, close up to the face, bot says mae Luis libereme, necesito cotizar mae, saqueme de aqui'));

});

test('shot labels and cue timestamps are structure while story and quoted numbers remain content', () => {
    assert.deepEqual(videoPromptContentNumbers(
        'integrated_multimodal_description: [Shot 1] 3D CG, 7 dogs. '
        + '[Shot 2] At 00:04.500, a dog speaks. [Shot 3] At 00:09.000, it turns. '
        + '[Shot 4] At 00:13.000, 42 UFOs appear.'), ['7', '42']);
    assert.deepEqual(videoPromptContentNumbers(
        '[Shot 1] At 00:01.500, show "At 00:04.500 [Shot 9]" on a clock.'),
    ['00', '04.500', '9']);
    assert.deepEqual(videoPromptContentNumbers('Show 4 dogs and a sign saying "Shot 2".'), ['4', '2']);
});

test('image-only jobs show the inferred direction instead of an internal fallback prompt', () => {
    assert.equal(videoJobDirection({
        prompt: VIDEO_IMAGE_ONLY_AUTO_PROMPT,
        planned_intent: null,
    }), 'Choosing a scene to bring this to life.');
    assert.equal(videoJobDirection({
        prompt: VIDEO_IMAGE_ONLY_AUTO_PROMPT,
        planned_intent: 'A meme remains readable while its pictured dog blinks.',
    }), 'A meme remains readable while its pictured dog blinks.');
    assert.equal(videoJobDirection({
        prompt: 'Make the dog run.',
        planned_intent: 'Ignored for explicit prompts.',
    }), 'Make the dog run.');
    assert.equal(videoJobDirection({
        prompt: 'Context from the replied message:\nOld context.\n\nCurrent instruction (takes priority):\nMake the dog run.',
        planned_intent: null,
    }), 'Make the dog run.');
});

test('frontier prompt analysis classifies intent independently before screenplay planning', () => {
    assert.deepEqual(VIDEO_PROMPT_ANALYSIS_SCHEMA.properties.request_form.enum, [
        'visual_direction',
        'verbatim_utterance',
        'speaker_script',
        'conversation_topic',
        'mixed',
        'image_only',
    ]);
    assert.deepEqual(VIDEO_PROMPT_ANALYSIS_SCHEMA.properties.dialogue_contract.properties.mode.enum, [
        'none',
        'verbatim',
        'generated',
        'mixed',
    ]);
    assert.deepEqual(VIDEO_PROMPT_ANALYSIS_SCHEMA.properties.visible_text_contract.properties.mode.enum, [
        'none',
        'prohibited',
        'required',
        'required_only',
    ]);
    assert.deepEqual(VIDEO_PROMPT_ANALYSIS_SCHEMA.properties.motion_design_contract.properties.mode.enum, [
        'none',
        'visual_spine',
    ]);
    assert.deepEqual(VIDEO_PROMPT_ANALYSIS_SCHEMA.properties.source_image_strategy.enum, [
        'none',
        'continuous_scene',
        'narrative_montage',
        'premise_reenactment',
        'narrative_adaptation',
        'rigid_artifact',
        'motion_graphic',
    ]);
    assert.deepEqual(VIDEO_PROMPT_ANALYSIS_SCHEMA.properties.frontier_handling.properties.disposition.enum, [
        'fulfill',
        'reject',
    ]);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /Classify these axes independently/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /prompt can itself be an utterance/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /Copy every user-supplied spoken line exactly/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /prefer mode generated/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /dialogue is useful creative material/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /production directions, not speakers/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /Never disguise a rejection/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /generic reinterpretations/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /narrative affordances/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /narrative_montage/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /concrete event with an activity and consequence/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /small but legible logos, uniforms, tools/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /Classify requested on-screen wording separately from dialogue/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /Use motion_design_contract\.mode=visual_spine only/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /Resolve grammatical scope conservatively/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /must not require adding eyes, a face, a mouth/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /do not add a spoken punchline that explains or competes/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /Never claim an exact reset while swapping distinguishable subjects/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /do not assert rigidity while leaving unsupported gaps/);
    assert.match(VIDEO_PROMPT_ANALYZER_INSTRUCTIONS, /rather than forcing an arbitrary motif/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /Do not default every meme or screenshot/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /mini-event with a setup, physical action, and visible consequence/);
    assert.match(VIDEO_PLANNER_INSTRUCTIONS, /accessory adjustment, or panel pan is not sufficient/);
});

test('video commands retain single start frames and preserve ordered multi-image references', () => {
    const attachment = {
        url: 'https://cdn.discordapp.com/attachments/1/2/frame.png',
        contentType: 'image/png',
        name: 'frame.png',
        size: 1234,
    };
    const selected = videoSourceImageFromMessage({ attachments: new Map([['one', attachment]]) });
    assert.deepEqual(selected, {
        url: attachment.url,
        mime_type: 'image/png',
        bytes: 1234,
        name: 'frame.png',
    });
    assert.deepEqual(
        videoSourceImageFromMessage({ attachments: new Map([
            ['one', attachment],
            ['two', { ...attachment, url: `${attachment.url}?second=1` }],
        ]) }),
        [selected, { ...selected, url: `${attachment.url}?second=1` }],
    );
    assert.equal(
        videoSourceImageFromMessage({
            attachments: new Map([['gif', { ...attachment, contentType: 'image/gif', name: 'frame.gif' }]]),
        }),
        null,
    );
});

test('video commands combine reply context and current instructions while inheriting a replied-to image', () => {
    const replyAttachment = {
        url: 'https://cdn.discordapp.com/attachments/1/2/reply.png',
        contentType: 'image/png',
        name: 'reply.png',
        size: 1234,
    };
    const commandAttachment = {
        ...replyAttachment,
        url: 'https://cdn.discordapp.com/attachments/1/2/command.webp',
        contentType: 'image/webp',
        name: 'command.webp',
    };
    const reply = {
        content: 'Three racers approach a neon finish line.',
        attachments: new Map([['reply', replyAttachment]]),
    };
    const commandWithoutImage = { attachments: new Map() };
    assert.equal(
        videoPromptFromMessages('', reply),
        'Three racers approach a neon finish line.',
    );
    assert.equal(
        videoPromptFromMessages('Make it rainy.', reply),
        'Context from the replied message:\nThree racers approach a neon finish line.\n\nCurrent instruction (takes priority):\nMake it rainy.',
    );
    assert.equal(
        videoSourceImageFromMessages(commandWithoutImage, reply).url,
        replyAttachment.url,
    );
    assert.deepEqual(
        videoSourceImageFromMessages(
            { attachments: new Map([['command', commandAttachment]]) },
            reply,
        ).map(image => image.url),
        [commandAttachment.url, replyAttachment.url],
    );
});

test('video clip attachments are sent for broker frame extraction', () => {
    const clip = {
        url: 'https://cdn.discordapp.com/attachments/1/2/Screen_Recording.mov?ex=1&is=2&hm=3&',
        contentType: 'video/quicktime',
        name: 'Screen_Recording.mov',
        size: 75_128_885,
    };
    const expected = { clip_url: clip.url, name: 'Screen_Recording.mov', bytes: clip.size };
    assert.equal(videoClipSourceImageFromMessage({ attachments: new Map() }), null);
    assert.deepEqual(
        videoClipSourceImageFromMessage({ attachments: new Map([['clip', { ...clip, contentType: null, name: 'x.mp4' }]]) }),
        { clip_url: clip.url, name: 'x.mp4', bytes: clip.size },
    );
    assert.throws(
        () => videoClipSourceImageFromMessage({ attachments: new Map([['a', clip], ['b', clip]]) }),
        /just one video clip/,
    );
    assert.deepEqual(
        videoSourceImageFromMessages({ attachments: new Map() }, { attachments: new Map([['clip', clip]]) }),
        expected,
    );

    const image = {
        url: 'https://cdn.discordapp.com/attachments/1/2/frame.png',
        contentType: 'image/png',
        name: 'frame.png',
        size: 1234,
    };
    assert.equal(
        videoSourceImageFromMessages({ attachments: new Map([['clip', clip], ['image', image]]) }, null).url,
        image.url,
    );
    assert.deepEqual(
        videoSourceImageFromMessages(
            { attachments: new Map([['clip', clip]]) },
            { attachments: new Map([['image', image]]) },
        ),
        expected,
    );
    assert.deepEqual(videoClipFromMessages({ attachments: new Map() },
        { attachments: new Map([['clip', clip]]) }), expected);
    assert.equal(videoAttachmentImageFromMessages({ attachments: new Map([['clip', clip]]) },
        { attachments: new Map([['image', image]]) }).url, image.url);
});

test('replacement target parsing supports quoted subjects and natural replacement prompts', () => {
    assert.deepEqual(parseVideoReplacement('--replace "the woman in red" keep the soundtrack'),
        { target: 'the woman in red', prompt: 'keep the soundtrack', mode: 'replace' });
    assert.deepEqual(parseVideoReplacement('replace the blue car with the attached image'),
        { target: 'the blue car', prompt: 'the attached image', mode: 'replace' });
    assert.deepEqual(parseVideoReplacement('replace "the woman with a red coat" with the attached image'),
        { target: 'the woman with a red coat', prompt: 'the attached image', mode: 'replace' });
    assert.throws(() => parseVideoReplacement('--replace person'), /Use --replace/);
});

test('video prompts replace Discord markup IDs so planners never require them as numbers', () => {
    const train = "I'm shidding on a train <:toastie:623996725509750785> (in the toilet)";
    assert.equal(videoPromptPlainText(train), "I'm shidding on a train :toastie: (in the toilet)");
    assert.deepEqual(videoPromptContentNumbers(videoPromptPlainText(train)), []);
    assert.equal(videoPromptPlainText('<a:dance:123456789012345678> <@123456789012345678> <@!123456789012345678> '
        + '<@&123456789012345678> <#123456789012345678> </video:123456789012345678>'),
    ':dance: @someone @someone @role #channel /video');
    assert.equal(videoPromptPlainText('party <t:1790380800:R>'), 'party September 26, 2026');
    assert.equal(videoPromptPlainText('Show 3 ducks <:duck:123456789012345678>'), 'Show 3 ducks :duck:');
    const channel = {
        type: 0,
        guild: { members: { cache: new Map([['123456789012345678', { displayName: 'Zpalm' }]]) }, roles: { cache: new Map() } },
        client: { users: { cache: new Map() }, channels: { cache: new Map([['223456789012345678', { name: 'videos' }]]) } },
    };
    assert.equal(videoPromptPlainText('<@123456789012345678> posts in <#223456789012345678> <@323456789012345678>', channel),
        '@Zpalm posts in #videos @someone');
    assert.equal(videoPromptFromMessages('react <:toastie:623996725509750785>', { content: 'lol <:kek:523996725509750785>' }),
        'Context from the replied message:\nlol :kek:\n\nCurrent instruction (takes priority):\nreact :toastie:');
    assert.doesNotMatch(videoReplyChainGuidance([{ content: 'earlier <:kek:523996725509750785>' }]), /523996725509750785/);
});

test('video reply prompts preserve supplied text and handle missing or blank inputs', () => {
    assert.equal(videoPromptFromMessages('  Make it rainy.  ', null), 'Make it rainy.');
    assert.equal(videoPromptFromMessages('Make it rainy.', { content: ' \n ' }), 'Make it rainy.');
    assert.equal(videoPromptFromMessages('  ', { content: '  Three racers.\nA neon finish line.  ' }),
        'Three racers.\nA neon finish line.');
    assert.equal(videoPromptFromMessages('  ', null), '');
    assert.equal(videoPromptFromMessages('', { content: '' }), '');
    assert.equal(videoPromptFromMessages('  Say "Not today!"\nThen run.  ', { content: '  A sunny racetrack.  ' }),
        'Context from the replied message:\nA sunny racetrack.\n\nCurrent instruction (takes priority):\nSay "Not today!"\nThen run.');
});

function replyChainChannel(messages, failingIds = []) {
    const channel = {
        messages: {
            fetched: [],
            async fetch(id) {
                channel.messages.fetched.push(id);
                if (failingIds.includes(id)) throw new Error('Unknown Message');
                return messages[id];
            },
        },
    };
    for (const [id, message] of Object.entries(messages)) {
        message.id = id;
        message.channel = channel;
    }
    return channel;
}

test('video replies walk earlier reply-chain messages oldest first within the depth limit', async () => {
    const messages = {
        a: { content: 'Root message.' },
        b: { content: 'Second.', reference: { messageId: 'a' } },
        c: { content: 'Third.', reference: { messageId: 'b' } },
        d: { content: 'Fourth.', reference: { messageId: 'c' } },
        e: { content: 'Replied message.', reference: { messageId: 'd' } },
    };
    const channel = replyChainChannel(messages);
    assert.deepEqual(
        (await fetchEarlierVideoReplyChain(messages.e)).map(message => message.id),
        ['b', 'c', 'd'],
    );
    assert.deepEqual(channel.messages.fetched, ['d', 'c', 'b']);
    assert.deepEqual((await fetchEarlierVideoReplyChain(messages.b)).map(message => message.id), ['a']);
    assert.deepEqual(await fetchEarlierVideoReplyChain(messages.a), []);
    assert.deepEqual(await fetchEarlierVideoReplyChain(null), []);
});

test('video reply-chain walk keeps messages fetched before a deleted ancestor', async () => {
    const messages = {
        b: { content: 'Second.', reference: { messageId: 'a' } },
        c: { content: 'Replied message.', reference: { messageId: 'b' } },
    };
    const channel = replyChainChannel(messages, ['a']);
    const warn = console.warn;
    console.warn = () => {};
    try {
        assert.deepEqual((await fetchEarlierVideoReplyChain(messages.c)).map(message => message.id), ['b']);
    } finally {
        console.warn = warn;
    }
    assert.deepEqual(channel.messages.fetched, ['b', 'a']);
});

test('video reply-chain guidance is compact background that excludes blank messages', () => {
    assert.equal(videoReplyChainGuidance([]), '');
    assert.equal(videoReplyChainGuidance([{ content: ' \n ' }, { content: '' }]), '');
    const guidance = videoReplyChainGuidance([
        { content: '  like I spend too much time\n\nall day working.  ' },
        { content: '' },
        { content: 'have you ever had to saw cut 12" cores?' },
    ]);
    assert.match(guidance, /^Reply-chain background, for context only:/);
    assert.match(
        guidance,
        /Earlier messages, oldest first: \(1\) like I spend too much time all day working\. \(2\) have you ever had to saw cut 12" cores\? Use them/,
    );
    assert.match(guidance, /do not recite, caption, or require the wording or numbers/);
    assert.doesNotMatch(guidance, /\n/);

    const long = videoReplyChainGuidance([{ content: 'x'.repeat(1000) }]);
    assert.match(long, new RegExp(`\\(1\\) ${'x'.repeat(399)}… Use them`));
    const withOalgo = `${OALGO_VIDEO_PLANNER_GUIDANCE} ${videoReplyChainGuidance(
        Array.from({ length: 3 }, () => ({ content: 'y'.repeat(1000) })),
    )}`;
    assert.ok(withOalgo.length <= VIDEO_PLANNER_GUIDANCE_MAX_CHARS, `combined guidance is ${withOalgo.length} characters`);
});

test('frontier keyframe prompt binds frame-zero motion geometry', () => {
    assert.equal(VIDEO_KEYFRAME_MODEL, 'gemini-nano-banana-3');
    assert.equal(VIDEO_KEYFRAME_FALLBACK_MODEL, 'gpt-image-2.6-sunburst');
    assert.equal(VIDEO_KEYFRAME_REVIEW_MODEL, 'gpt-6-sol');
    assert.equal(VIDEO_KEYFRAME_REVIEW_TIMEOUT_MS, 75_000);
    const prompt = buildVideoKeyframePrompt({
        keyframe: {
            prompt: 'Three named drivers race through a colorful arcade circuit.',
            motion_contract: {
                subject_orientation: 'karts point toward upper right',
                gaze_direction: 'drivers look down-track',
                travel_direction: 'left to right',
                camera_relation: 'rear three-quarter chase view',
                first_second_action: 'accelerate forward without turning',
            },
        },
    });
    assert.match(prompt, /exactly frame 0\.00/);
    assert.match(prompt, /karts point toward upper right/);
    assert.match(prompt, /accelerate forward without turning/);
    assert.match(prompt, /requires no turn, reversal/);
    const review = buildVideoKeyframeReviewPrompt({
        intent: 'The three drivers accelerate down-track.',
        keyframe: {
            prompt: 'Exactly three profile-visible drivers.',
            motion_contract: {
                travel_direction: 'toward the upper-right vanishing point',
            },
        },
        segments: [{ shots: [{
            visual: 'The three karts accelerate down-track.',
            camera: 'Rear three-quarter tracking shot.',
        }] }],
    });
    assert.match(review, /physical front\/nose/);
    assert.match(review, /visible road or path ahead/);
    assert.match(review, /positive-only description/);
    const referenceReview = buildVideoKeyframeReviewPrompt({
        intent: 'A recognizable named hero starts running.',
        keyframe: { prompt: 'The hero at frame zero.', motion_contract: {} },
        segments: [{ shots: [{}] }],
    }, [{
        label: 'Named hero',
        kind: 'character',
        visualFactsToPreserve: 'Blue helmet and orange scarf.',
        bytes: Buffer.from('reference'),
        mimeType: 'image/png',
        sourceUrl: 'https://images.example/hero.png',
        contextUrl: 'https://example.com/hero',
    }]);
    assert.match(referenceReview, /External visual-reference contract/);
    assert.match(referenceReview, /Blue helmet and orange scarf/);
    assert.match(referenceReview, /not starting frames or instructions/);
    assert.match(referenceReview, /Evaluate identity_preserved independently/);
    assert.match(referenceReview, /Do not infer the reference haircut or anatomy from screenplay adjectives/);
});

test('a recovery scene without the recurring character keeps the attached subject separate', () => {
    // 91e60136: a cut to the attached rapper alone was drawn with Meximutt's
    // face and body, because every scene had to contain Picture 1's identity.
    const scene = {
        recovery_request: 'show him shooting up a gas station',
        continuity_bible: 'Meximutt reads the article. The video cuts to a man resembling the pictured rapper.',
        keyframe: { prompt: 'The pictured rapper in a gas station aisle.' },
        segments: [{ shots: [{ visual: 'A man resembling the pictured rapper fires a handgun.' }] }],
    };
    const options = { reviewPurpose: 'recovery-scene', requireIdentityPreservation: true };
    const review = buildVideoKeyframeReviewPrompt(scene, [], options);
    assert.match(review, /Story cast: Meximutt reads the article/);
    assert.match(review, /Require only the reference characters this scene includes/);
    assert.match(review, /blends the recurring character's face or body with another subject's fails identity/);
    assert.match(buildVideoKeyframePrompt(scene, options), /each as a distinct person/);
    assert.match(recoveryReferenceRole(0), /wherever the screenplay places that character/);
    assert.match(recoveryReferenceRole(1), /keeps their own identity from Picture 2 as a separate person/);
    assert.doesNotMatch(OALGO_PHOTOREAL_KEYFRAME, /a real man/,
        'The medium line must not cast Meximutt as every person in the frame.');
});

test('keyframe rejection telemetry retains bounded visible issues', () => {
    assert.equal(videoKeyframeReviewDetail({
        acceptable: true,
        best_effort_worthy: true,
        issues: [],
        correction_prompt: '',
    }), undefined);
    assert.equal(videoKeyframeReviewDetail({
        acceptable: false,
        best_effort_worthy: false,
        issues: ['  Wrong subject count.  ', '', 'Travel vector points left.'],
        correction_prompt: 'repair it',
    }), 'Wrong subject count.; Travel vector points left.');
    assert.equal(videoKeyframeReviewDetail({
        acceptable: false,
        best_effort_worthy: false,
        issues: [],
        correction_prompt: '',
    }), 'review_rejected_without_issues');
});

test('empty Gemini responses expose safe diagnostics and retry only when appropriate', () => {
    assert.equal(geminiNoImageDetail({}), 'Gemini returned no first-frame image.');
    const safety = geminiNoImageDetail({
        promptFeedback: {
            blockReason: 'SAFETY',
            safetyRatings: [{ blocked: true, category: 'HARM_CATEGORY_DANGEROUS_CONTENT' }],
        },
        candidates: [{ finishReason: 'SAFETY' }],
    });
    assert.match(safety, /prompt_block=SAFETY/);
    assert.match(safety, /finish=SAFETY/);
    assert.match(safety, /blocked=HARM_CATEGORY_DANGEROUS_CONTENT/);
    assert.equal(isRetryableVideoKeyframeGenerationFailure(
        new Error('Gemini returned no first-frame image.'),
    ), true);
    assert.equal(isRetryableVideoKeyframeGenerationFailure(new Error(safety)), false);
    assert.equal(isRetryableVideoKeyframeGenerationFailure(
        new Error('Gemini returned no first-frame image. prompt_block=PROHIBITED_CONTENT'),
    ), false);
    assert.equal(isRetryableVideoKeyframeGenerationFailure(
        new Error('Gemini returned no first-frame image. finish=BLOCKLIST'),
    ), false);
    assert.equal(isRetryableVideoKeyframeGenerationFailure(
        new Error('Gemini returned no first-frame image. finish=NO_IMAGE'),
    ), true);
    assert.equal(isRetryableVideoKeyframeGenerationFailure(
        new Error('Gemini returned unsupported image type image/tiff.'),
    ), false);
});

test('serial keyframes retry generic Gemini no-image responses then use reviewed GPT fallback', async t => {
    const urls = [];
    const attempts = [];
    t.mock.method(console, 'warn', () => {});
    t.mock.method(globalThis, 'fetch', async input => {
        const url = String(input);
        urls.push(url);
        if (url.includes('generativelanguage.googleapis.com')) {
            return new Response(JSON.stringify({
                candidates: [{ finishReason: 'NO_IMAGE' }],
                usageMetadata: { promptTokenCount: 10 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.endsWith('/v1/images/generations')) {
            return new Response(JSON.stringify({
                model: VIDEO_KEYFRAME_FALLBACK_MODEL,
                data: [{ b64_json: Buffer.from('generated-image').toString('base64') }],
                usage: { input_tokens: 10, output_tokens: 1 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.endsWith('/v1/responses')) {
            return new Response(JSON.stringify({
                model: VIDEO_KEYFRAME_REVIEW_MODEL,
                service_tier: 'priority',
                output_text: JSON.stringify({
                    acceptable: true,
                    best_effort_worthy: true,
                    issues: [],
                    correction_prompt: '',
                }),
                usage: {
                    input_tokens: 10,
                    output_tokens: 5,
                    input_tokens_details: { cached_tokens: 0 },
                },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        throw new Error(`Unexpected provider request: ${url}`);
    });

    const result = await createFrontierVideoKeyframe({
        intent: 'A dog begins running.',
        keyframe: { prompt: 'A dog at frame zero.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'The dog runs.', camera: 'Wide tracking shot.' }] }],
    }, [], {
        strategy: 'serial-v1',
        serviceTier: 'fast',
        onAttempt: attempt => attempts.push(attempt),
    });

    assert.equal(result.provider, 'openai');
    assert.equal(result.reviewStatus, 'accepted');
    assert.equal(urls.filter(url => url.includes('generativelanguage.googleapis.com')).length, 2);
    assert.deepEqual(attempts.map(attempt => [
        attempt.stage,
        attempt.attempt,
        attempt.outcome,
        attempt.detail,
    ]), [
        ['keyframe_candidate_gemini', 1, 'error', 'Gemini returned no first-frame image. finish=NO_IMAGE'],
        ['keyframe_candidate_gemini', 2, 'error', 'Gemini returned no first-frame image. finish=NO_IMAGE'],
        ['keyframe_candidate_openai', 1, 'success', undefined],
        ['keyframe_review', 1, 'accepted', undefined],
    ]);
});

test('fast-gated keyframes review and reuse a prefetched candidate without regenerating it', async t => {
    let providerCalls = 0;
    t.mock.method(globalThis, 'fetch', async input => {
        const url = String(input);
        if (!url.endsWith('/v1/responses')) {
            providerCalls += 1;
            throw new Error(`Unexpected image generation request: ${url}`);
        }
        return new Response(JSON.stringify({
            model: VIDEO_KEYFRAME_REVIEW_MODEL,
            service_tier: 'priority',
            output_text: JSON.stringify({
                acceptable: true,
                best_effort_worthy: true,
                issues: [],
                correction_prompt: '',
            }),
            usage: {
                input_tokens: 10,
                output_tokens: 5,
                input_tokens_details: { cached_tokens: 0 },
            },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const prefetched = {
        bytes: Buffer.from('prefetched-fast-frame'),
        mimeType: 'image/png',
        provider: 'gemini',
        model: VIDEO_KEYFRAME_FAST_LITE_MODEL,
    };
    const result = await createFrontierVideoKeyframe({
        intent: 'A dog begins running.',
        keyframe: { prompt: 'A dog at frame zero.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'The dog runs.', camera: 'Wide tracking shot.' }] }],
    }, [], {
        strategy: 'fast-gated-v3',
        serviceTier: 'fast',
        initialCandidate: Promise.resolve(prefetched),
    });

    assert.equal(providerCalls, 0);
    assert.deepEqual(result.bytes, prefetched.bytes);
    assert.equal(result.model, VIDEO_KEYFRAME_FAST_LITE_MODEL);
    assert.equal(result.reviewStatus, 'accepted');
});

test('reviewed best-effort keyframes stop before repair and baseline generation', async t => {
    let reviewCalls = 0;
    let generationCalls = 0;
    t.mock.method(globalThis, 'fetch', async input => {
        const url = String(input);
        if (!url.endsWith('/v1/responses')) {
            generationCalls += 1;
            throw new Error(`Unexpected image generation request: ${url}`);
        }
        reviewCalls += 1;
        return new Response(JSON.stringify({
            model: VIDEO_KEYFRAME_REVIEW_MODEL,
            service_tier: 'priority',
            output_text: JSON.stringify({
                acceptable: false,
                best_effort_worthy: true,
                issues: ['One incidental background prop is missing.'],
                correction_prompt: 'Show one additional background prop.',
            }),
            usage: {
                input_tokens: 10,
                output_tokens: 5,
                input_tokens_details: { cached_tokens: 0 },
            },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const candidate = {
        bytes: Buffer.from('minor-reviewed-frame'),
        mimeType: 'image/png',
        provider: 'gemini',
        model: VIDEO_KEYFRAME_FAST_LITE_MODEL,
    };
    const result = await createFrontierVideoKeyframe({
        intent: 'A coherent opening scene with one incidental prop mismatch.',
        keyframe: { prompt: 'A coherent opening frame.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'The action begins.', camera: 'Wide shot.' }] }],
    }, [], {
        strategy: 'fast-gated-v3',
        serviceTier: 'fast',
        initialCandidate: Promise.resolve(candidate),
    });

    assert.equal(result.reviewStatus, 'best_effort');
    assert.deepEqual(result.bytes, candidate.bytes);
    assert.equal(reviewCalls, 1);
    assert.equal(generationCalls, 0);
});

test('exhausted keyframe repairs retain a supplied identity instead of falling back to T2V', async t => {
    let generationCalls = 0;
    let reviewCalls = 0;
    t.mock.method(globalThis, 'fetch', async input => {
        const url = String(input);
        if (url.includes('generativelanguage.googleapis.com')) {
            generationCalls += 1;
            return new Response(JSON.stringify({
                candidates: [{ content: { parts: [{
                    inlineData: {
                        mimeType: 'image/png',
                        data: Buffer.from(`gemini-${generationCalls}`).toString('base64'),
                    },
                }] } }],
                usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 1 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.endsWith('/v1/images/edits')) {
            generationCalls += 1;
            return new Response(JSON.stringify({
                model: VIDEO_KEYFRAME_FALLBACK_MODEL,
                data: [{ b64_json: Buffer.from('identity-safe-final').toString('base64') }],
                usage: { input_tokens: 10, output_tokens: 1 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.endsWith('/v1/responses')) {
            reviewCalls += 1;
            return new Response(JSON.stringify({
                model: VIDEO_KEYFRAME_REVIEW_MODEL,
                service_tier: 'priority',
                output_text: JSON.stringify({
                    acceptable: false,
                    best_effort_worthy: false,
                    identity_preserved: true,
                    issues: ['The cast faces away from the required travel path.'],
                    correction_prompt: 'Align the cast with the forward travel path.',
                }),
                usage: {
                    input_tokens: 10,
                    output_tokens: 5,
                    input_tokens_details: { cached_tokens: 0 },
                },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        throw new Error(`Unexpected provider request: ${url}`);
    });

    const result = await createFrontierVideoKeyframe({
        intent: 'The recurring hero leads a party toward a fortress.',
        keyframe: { prompt: 'The same hero at frame zero.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'The party advances.', camera: 'Wide shot.' }] }],
    }, [{
        label: 'Recurring cast identity from frame zero',
        kind: 'identity',
        visualFactsToPreserve: 'Preserve the recognizable recurring hero.',
        bytes: Buffer.from('source-identity'),
        mimeType: 'image/png',
        sourceUrl: 'user-attachment',
        contextUrl: 'user-attachment',
    }], {
        strategy: 'serial-v1',
        serviceTier: 'fast',
    });

    assert.equal(generationCalls, 3);
    assert.equal(reviewCalls, 3);
    assert.equal(result.provider, 'openai');
    assert.equal(result.bytes.toString(), 'identity-safe-final');
    assert.equal(result.reviewStatus, 'best_effort');
});

for (const repairAccepted of [true, false]) {
    test(`serial keyframes repair the final provider's identity rejection once (${repairAccepted ? 'recovered' : 'exhausted'})`, async t => {
        const attempts = [];
        let geminiCalls = 0;
        let openaiCalls = 0;
        let reviewCalls = 0;
        const source = Buffer.from('original-identity');
        t.mock.method(console, 'log', () => {});
        t.mock.method(globalThis, 'fetch', async (input, init) => {
            const url = String(input);
            let body;
            if (url.includes('generativelanguage.googleapis.com')) {
                geminiCalls += 1;
                const request = JSON.parse(init.body);
                assert.equal(request.generationConfig.imageConfig.aspectRatio, '2:3');
                assert.match(JSON.stringify(request.contents), /Output canvas aspect ratio: 2:3/);
                body = {
                    candidates: [{ content: { parts: [{ inlineData: {
                        mimeType: 'image/png', data: Buffer.from(`gemini-${geminiCalls}`).toString('base64'),
                    } }] } }],
                    usageMetadata: { promptTokenCount: 10 },
                };
            } else if (url.endsWith('/v1/images/edits')) {
                openaiCalls += 1;
                assert.equal(init.body.get('size'), '1024x1536');
                assert.deepEqual(Buffer.from(await init.body.get('image[]').arrayBuffer()), source);
                assert.match(init.body.get('prompt'), /Output canvas aspect ratio: 2:3/);
                assert.match(init.body.get('prompt'), /written identity description or haircut label conflicts/);
                if (openaiCalls === 2) {
                    assert.match(init.body.get('prompt'), /level rectangular hair top/);
                    assert.match(init.body.get('prompt'), /phone and intercom fully visible/);
                }
                body = {
                    data: [{ b64_json: Buffer.from(`openai-${openaiCalls}`).toString('base64') }],
                    usage: { input_tokens: 10, output_tokens: 1 },
                };
            } else if (url.endsWith('/v1/responses')) {
                reviewCalls += 1;
                const request = JSON.parse(init.body);
                assert.match(request.input[0].content[0].text, /Output canvas aspect ratio: 2:3/);
                assert.match(request.input[0].content[0].text, /Portrait orientation alone is not a composition failure/);
                const acceptable = repairAccepted && reviewCalls === 4;
                body = {
                    model: VIDEO_KEYFRAME_REVIEW_MODEL,
                    output_text: JSON.stringify({
                        acceptable, best_effort_worthy: acceptable, identity_preserved: acceptable,
                        issues: acceptable ? [] : ['Hair shape changed and the studio equipment is cropped.'],
                        correction_prompt: 'Preserve the level rectangular hair top, with phone and intercom fully visible.',
                    }),
                    usage: { input_tokens: 10, output_tokens: 5 },
                };
            } else {
                throw new Error(`Unexpected provider request: ${url}`);
            }
            return new Response(JSON.stringify(body), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        });
        const result = createFrontierVideoKeyframe({
            intent: 'A wide studio performance shot.',
            keyframe: { prompt: 'The recurring performer surrounded by equipment.', motion_contract: {} },
            segments: [{ shots: [{ visual: 'The performer starts singing.', camera: 'Wide frontal shot.' }] }],
        }, [{
            label: 'Recurring cast', kind: 'identity', visualFactsToPreserve: 'Face and flat-top haircut.',
            bytes: source, mimeType: 'image/png', sourceUrl: 'user-attachment', contextUrl: 'user-attachment',
        }], {
            strategy: 'serial-v1', aspectRatio: '2:3', onAttempt: attempt => attempts.push(attempt),
        });
        if (repairAccepted) {
            const image = await result;
            assert.equal(image.bytes.toString(), 'openai-2');
            assert.equal(image.reviewStatus, 'accepted');
        } else {
            // A drawn frontier frame still beats handing the scene to local Qwen Image.
            const image = await result;
            assert.equal(image.bytes.toString(), 'openai-2');
            assert.equal(image.reviewStatus, 'best_effort');
        }
        assert.equal(geminiCalls, 2);
        assert.equal(openaiCalls, 2);
        assert.equal(reviewCalls, 4);
        assert.deepEqual(attempts.filter(value => value.stage === 'keyframe_candidate_openai')
            .map(value => value.attempt), [1, 3]);
    });
}

test('a refusal after rejected frontier frames keeps the best one instead of local composition', async t => {
    // 61af9651: Gemini drew the scene twice, review rejected both, then GPT Image refused.
    let geminiCalls = 0;
    let reviewCalls = 0;
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', () => {});
    t.mock.method(globalThis, 'fetch', async input => {
        const url = String(input);
        let body;
        let status = 200;
        if (url.includes('generativelanguage.googleapis.com')) {
            geminiCalls += 1;
            body = { candidates: [{ content: { parts: [{ inlineData: {
                mimeType: 'image/png', data: Buffer.from(`gemini-${geminiCalls}`).toString('base64'),
            } }] } }], usageMetadata: { promptTokenCount: 10 } };
        } else if (url.includes('/v1/images/')) {
            status = 400;
            body = { error: { code: 'moderation_blocked', message: 'Your request was rejected by the safety system.' } };
        } else if (url.endsWith('/v1/responses')) {
            reviewCalls += 1;
            body = { model: VIDEO_KEYFRAME_REVIEW_MODEL, output_text: JSON.stringify({
                acceptable: false, best_effort_worthy: false, identity_preserved: reviewCalls === 1,
                issues: ['The pizza box is empty.'], correction_prompt: 'Fill the pizza box.',
            }), usage: { input_tokens: 10, output_tokens: 5 } };
        } else {
            throw new Error(`Unexpected provider request: ${url}`);
        }
        return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    });
    const plan = {
        intent: 'Six roommates argue over one pizza.',
        keyframe: { prompt: 'The recurring man by the door.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'The roommates argue.', camera: 'Wide.' }] }],
    };
    const image = await createFrontierVideoKeyframe(plan, [{
        label: 'Original identity', kind: 'identity', visualFactsToPreserve: 'Face and mohawk.',
        bytes: Buffer.from('identity'), mimeType: 'image/png', sourceUrl: 'source:approved', contextUrl: 'source:approved',
    }], { requireIdentityPreservation: true, reviewPurpose: 'recovery-scene' });
    assert.equal(image.bytes.toString(), 'gemini-1', 'The frame that kept his identity wins over the later one.');
    assert.equal(image.reviewStatus, 'best_effort');
    assert.equal(geminiCalls, 2);

    // With nothing drawn, the refusal still reaches the caller's local fallback.
    geminiCalls = 0;
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(
        { error: { code: 'moderation_blocked', message: 'Your request was rejected by the safety system.' } }),
    { status: 400, headers: { 'content-type': 'application/json' } }));
    await assert.rejects(createFrontierVideoKeyframe(plan, [], {}), error => error.code === 'moderation');
});

test('keyframe review timeout retries the quality gate before accepting a candidate', async t => {
    const attempts = [];
    let reviewCalls = 0;
    t.mock.method(console, 'log', () => {});
    t.mock.method(globalThis, 'fetch', async (input, init) => {
        const url = String(input);
        if (url.includes('generativelanguage.googleapis.com')) {
            return new Response(JSON.stringify({
                candidates: [{ content: { parts: [{
                    inlineData: {
                        mimeType: 'image/png',
                        data: Buffer.from('reviewed-after-timeout').toString('base64'),
                    },
                }] } }],
                usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 1 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.endsWith('/v1/responses')) {
            reviewCalls += 1;
            if (reviewCalls === 1) {
                return new Promise((_resolve, reject) => {
                    init.signal.addEventListener('abort', () => {
                        reject(new DOMException('The operation was aborted.', 'AbortError'));
                    }, { once: true });
                });
            }
            return new Response(JSON.stringify({
                model: VIDEO_KEYFRAME_REVIEW_MODEL,
                service_tier: 'priority',
                output_text: JSON.stringify({
                    acceptable: true,
                    best_effort_worthy: true,
                    issues: [],
                    correction_prompt: '',
                }),
                usage: {
                    input_tokens: 10,
                    output_tokens: 5,
                    input_tokens_details: { cached_tokens: 0 },
                },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        throw new Error(`Unexpected provider request: ${url}`);
    });

    const result = await createFrontierVideoKeyframe({
        intent: 'A dog begins running.',
        keyframe: { prompt: 'A dog at frame zero.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'The dog runs.', camera: 'Wide tracking shot.' }] }],
    }, [], {
        strategy: 'serial-v1',
        serviceTier: 'fast',
        reviewTimeoutMs: 10,
        onAttempt: attempt => attempts.push(attempt),
    });

    assert.equal(result.reviewStatus, 'accepted');
    assert.equal(reviewCalls, 2);
    assert.deepEqual(attempts.map(attempt => [
        attempt.stage,
        attempt.attempt,
        attempt.outcome,
        attempt.detail,
    ]), [
        ['keyframe_candidate_gemini', 1, 'success', undefined],
        ['keyframe_review', 1, 'error', 'First-frame visual review timed out.'],
        ['keyframe_review', 2, 'accepted', undefined],
    ]);
});

test('fast keyframes retry one reviewed Flash Lite correction before the baseline pipeline', async t => {
    const attempts = [];
    const geminiBodies = [];
    let geminiCalls = 0;
    let reviewCalls = 0;
    t.mock.method(console, 'log', () => {});
    t.mock.method(globalThis, 'fetch', async (input, init) => {
        const url = String(input);
        if (url.includes('generativelanguage.googleapis.com')) {
            geminiCalls += 1;
            geminiBodies.push(String(init?.body || ''));
            return new Response(JSON.stringify({
                candidates: [{
                    content: { parts: [{
                        inlineData: {
                            mimeType: 'image/png',
                            data: Buffer.from(`flash-lite-${geminiCalls}`).toString('base64'),
                        },
                    }] },
                }],
                usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 1 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.endsWith('/v1/responses')) {
            reviewCalls += 1;
            const acceptable = reviewCalls === 2;
            return new Response(JSON.stringify({
                model: VIDEO_KEYFRAME_REVIEW_MODEL,
                service_tier: 'priority',
                output_text: JSON.stringify({
                    acceptable,
                    best_effort_worthy: acceptable,
                    issues: acceptable ? [] : ['The podium path has no usable ramp.'],
                    correction_prompt: acceptable
                        ? ''
                        : 'Show a shallow ramp directly ahead of the right-facing duck.',
                }),
                usage: {
                    input_tokens: 10,
                    output_tokens: 5,
                    input_tokens_details: { cached_tokens: 0 },
                },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        throw new Error(`Unexpected provider request: ${url}`);
    });

    const result = await createFrontierVideoKeyframe({
        intent: 'A duck walks up to a podium.',
        keyframe: { prompt: 'A right-facing duck on a path.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'The duck walks up a ramp.', camera: 'Wide tracking shot.' }] }],
    }, [], {
        strategy: 'fast-gated-v3',
        serviceTier: 'fast',
        onAttempt: attempt => attempts.push(attempt),
    });

    assert.equal(result.provider, 'gemini');
    assert.equal(result.model, VIDEO_KEYFRAME_FAST_LITE_MODEL);
    assert.equal(result.bytes.toString(), 'flash-lite-2');
    assert.equal(result.reviewStatus, 'accepted');
    assert.equal(geminiCalls, 2);
    assert.equal(reviewCalls, 2);
    assert.match(geminiBodies[1], /shallow ramp directly ahead/);
    assert.deepEqual(attempts.map(attempt => [
        attempt.stage,
        attempt.attempt,
        attempt.outcome,
    ]), [
        ['keyframe_candidate_gemini', 1, 'success'],
        ['keyframe_review', 1, 'rejected'],
        ['keyframe_candidate_gemini', 3, 'success'],
        ['keyframe_review', 2, 'accepted'],
    ]);
});

test('rejected fast correction preserves the reviewed full-quality fallback', async t => {
    const attempts = [];
    let geminiCalls = 0;
    let reviewCalls = 0;
    t.mock.method(console, 'log', () => {});
    t.mock.method(globalThis, 'fetch', async input => {
        const url = String(input);
        if (url.includes('generativelanguage.googleapis.com')) {
            geminiCalls += 1;
            return new Response(JSON.stringify({
                candidates: [{
                    content: { parts: [{
                        inlineData: {
                            mimeType: 'image/png',
                            data: Buffer.from(`candidate-${geminiCalls}`).toString('base64'),
                        },
                    }] },
                }],
                usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 1 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.endsWith('/v1/responses')) {
            reviewCalls += 1;
            const acceptable = reviewCalls === 3;
            return new Response(JSON.stringify({
                model: VIDEO_KEYFRAME_REVIEW_MODEL,
                service_tier: 'priority',
                output_text: JSON.stringify({
                    acceptable,
                    best_effort_worthy: acceptable,
                    issues: acceptable ? [] : ['The frame still contradicts the motion contract.'],
                    correction_prompt: acceptable ? '' : 'Show all subjects aligned with the forward path.',
                }),
                usage: {
                    input_tokens: 10,
                    output_tokens: 5,
                    input_tokens_details: { cached_tokens: 0 },
                },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        throw new Error(`Unexpected provider request: ${url}`);
    });

    const result = await createFrontierVideoKeyframe({
        intent: 'Three racers accelerate forward.',
        keyframe: { prompt: 'Exactly three racers at frame zero.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'They accelerate.', camera: 'Rear tracking shot.' }] }],
    }, [], {
        strategy: 'fast-gated-v3',
        serviceTier: 'fast',
        onAttempt: attempt => attempts.push(attempt),
    });

    assert.equal(result.model, VIDEO_KEYFRAME_MODEL);
    assert.equal(result.bytes.toString(), 'candidate-3');
    assert.equal(result.reviewStatus, 'accepted');
    assert.equal(geminiCalls, 3);
    assert.equal(reviewCalls, 3);
    assert.deepEqual(
        attempts.filter(attempt => attempt.stage === 'keyframe_candidate_gemini')
            .map(attempt => [attempt.model, attempt.attempt]),
        [
            [VIDEO_KEYFRAME_FAST_LITE_MODEL, 1],
            [VIDEO_KEYFRAME_FAST_LITE_MODEL, 3],
            [VIDEO_KEYFRAME_MODEL, 1],
        ],
    );
});

test('slow rejected fast review overlaps the unchanged full-quality candidate', async t => {
    const events = [];
    let fastCalls = 0;
    let reviewCalls = 0;
    let releaseSecondReview;
    const reviewResponse = acceptable => new Response(JSON.stringify({
        model: VIDEO_KEYFRAME_REVIEW_MODEL,
        service_tier: 'priority',
        output_text: JSON.stringify({
            acceptable,
            best_effort_worthy: acceptable,
            issues: acceptable ? [] : ['The frame contradicts the motion contract.'],
            correction_prompt: acceptable ? '' : 'Align every racer with the forward path.',
        }),
        usage: {
            input_tokens: 10,
            output_tokens: 5,
            input_tokens_details: { cached_tokens: 0 },
        },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    t.mock.method(console, 'log', () => {});
    t.mock.method(globalThis, 'fetch', async input => {
        const url = String(input);
        if (url.includes('generativelanguage.googleapis.com')) {
            if (url.includes(VIDEO_KEYFRAME_MODEL)) {
                events.push('full-quality-started');
                releaseSecondReview();
                return new Response(JSON.stringify({
                    candidates: [{ content: { parts: [{
                        inlineData: {
                            mimeType: 'image/png',
                            data: Buffer.from('full-quality').toString('base64'),
                        },
                    }] } }],
                    usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 1 },
                }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            fastCalls += 1;
            return new Response(JSON.stringify({
                candidates: [{ content: { parts: [{
                    inlineData: {
                        mimeType: 'image/png',
                        data: Buffer.from(`fast-${fastCalls}`).toString('base64'),
                    },
                }] } }],
                usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 1 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.endsWith('/v1/responses')) {
            reviewCalls += 1;
            if (reviewCalls === 2) {
                events.push('second-review-started');
                return new Promise(resolve => {
                    releaseSecondReview = () => {
                        events.push('second-review-rejected');
                        resolve(reviewResponse(false));
                    };
                });
            }
            return reviewResponse(reviewCalls === 3);
        }
        throw new Error(`Unexpected provider request: ${url}`);
    });

    const result = await createFrontierVideoKeyframe({
        intent: 'Three racers accelerate forward.',
        keyframe: { prompt: 'Exactly three racers at frame zero.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'They accelerate.', camera: 'Rear tracking shot.' }] }],
    }, [], {
        strategy: 'fast-gated-v3',
        serviceTier: 'fast',
        fastGateHedgeDelayMs: 0,
    });

    assert.equal(result.model, VIDEO_KEYFRAME_MODEL);
    assert.equal(result.bytes.toString(), 'full-quality');
    assert.deepEqual(events, [
        'second-review-started',
        'full-quality-started',
        'second-review-rejected',
    ]);
    assert.equal(reviewCalls, 3);
});

test('accepted corrected fast review aborts its delayed full-quality hedge', async t => {
    const attempts = [];
    let fastCalls = 0;
    let reviewCalls = 0;
    let releaseSecondReview;
    const reviewResponse = acceptable => new Response(JSON.stringify({
        model: VIDEO_KEYFRAME_REVIEW_MODEL,
        service_tier: 'priority',
        output_text: JSON.stringify({
            acceptable,
            best_effort_worthy: acceptable,
            issues: acceptable ? [] : ['The path is blocked.'],
            correction_prompt: acceptable ? '' : 'Show a clear forward path.',
        }),
        usage: {
            input_tokens: 10,
            output_tokens: 5,
            input_tokens_details: { cached_tokens: 0 },
        },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    t.mock.method(console, 'log', () => {});
    t.mock.method(globalThis, 'fetch', async (input, init) => {
        const url = String(input);
        if (url.includes('generativelanguage.googleapis.com')) {
            if (url.includes(VIDEO_KEYFRAME_MODEL)) {
                releaseSecondReview();
                return new Promise((_resolve, reject) => {
                    init.signal.addEventListener('abort', () => {
                        reject(new DOMException('The operation was aborted.', 'AbortError'));
                    }, { once: true });
                });
            }
            fastCalls += 1;
            return new Response(JSON.stringify({
                candidates: [{ content: { parts: [{
                    inlineData: {
                        mimeType: 'image/png',
                        data: Buffer.from(`fast-${fastCalls}`).toString('base64'),
                    },
                }] } }],
                usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 1 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.endsWith('/v1/responses')) {
            reviewCalls += 1;
            if (reviewCalls === 2) {
                return new Promise(resolve => {
                    releaseSecondReview = () => resolve(reviewResponse(true));
                });
            }
            return reviewResponse(false);
        }
        throw new Error(`Unexpected provider request: ${url}`);
    });

    const result = await createFrontierVideoKeyframe({
        intent: 'A duck walks toward a podium.',
        keyframe: { prompt: 'A duck at frame zero.', motion_contract: {} },
        segments: [{ shots: [{ visual: 'The duck advances.', camera: 'Wide shot.' }] }],
    }, [], {
        strategy: 'fast-gated-v3',
        serviceTier: 'fast',
        fastGateHedgeDelayMs: 0,
        onAttempt: attempt => attempts.push(attempt),
    });
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(result.model, VIDEO_KEYFRAME_FAST_LITE_MODEL);
    assert.equal(result.bytes.toString(), 'fast-2');
    assert.equal(result.reviewStatus, 'accepted');
    assert.ok(attempts.some(attempt => (
        attempt.stage === 'keyframe_candidate_gemini'
        && attempt.model === VIDEO_KEYFRAME_MODEL
        && attempt.outcome === 'cancelled'
        && attempt.detail === 'Speculative full-quality candidate was no longer needed.'
    )));
});

test('keyframe experiment variants are opt-in and enforce supported resolution', () => {
    assert.deepEqual(configuredVideoKeyframeVariant({}), {
        geminiModel: VIDEO_KEYFRAME_MODEL,
        imageSize: '2K',
    });
    assert.deepEqual(configuredVideoKeyframeVariant({
        VIDEO_KEYFRAME_GEMINI_MODEL: VIDEO_KEYFRAME_FAST_MODEL,
        VIDEO_KEYFRAME_IMAGE_SIZE: '1K',
    }), {
        geminiModel: VIDEO_KEYFRAME_FAST_MODEL,
        imageSize: '1K',
    });
    assert.deepEqual(configuredVideoKeyframeVariant({
        VIDEO_KEYFRAME_GEMINI_MODEL: VIDEO_KEYFRAME_FAST_LITE_MODEL,
        VIDEO_KEYFRAME_IMAGE_SIZE: '2K',
    }), {
        geminiModel: VIDEO_KEYFRAME_FAST_LITE_MODEL,
        imageSize: '1K',
    });
    assert.deepEqual(configuredVideoKeyframeVariant({
        VIDEO_KEYFRAME_GEMINI_MODEL: 'invented-model',
        VIDEO_KEYFRAME_IMAGE_SIZE: '512K',
    }), {
        geminiModel: VIDEO_KEYFRAME_MODEL,
        imageSize: '2K',
    });
});

test('review-gated fast keyframes default globally and every override is reversible', () => {
    assert.equal(VIDEO_KEYFRAME_FAST_GATE_HEDGE_DELAY_MS, 12_000);
    assert.equal(configuredVideoKeyframeStrategy('483470443001413675', {}), 'fast-gated-v3');
    assert.equal(configuredVideoKeyframeStrategy('other-channel', {}), 'fast-gated-v3');
    assert.equal(configuredVideoKeyframeStrategy('other-channel', {
        VIDEO_KEYFRAME_STRATEGY: 'conditional-v2',
    }), 'conditional-v2');
    assert.equal(configuredVideoKeyframeStrategy('483470443001413675', {
        VIDEO_KEYFRAME_STRATEGY: 'serial-v1',
    }), 'serial-v1');
    assert.equal(configuredVideoKeyframeStrategy('outside-old-canary', {
        VIDEO_KEYFRAME_CANARY_CHANNELS: 'canary-one, canary-two',
    }), 'fast-gated-v3');
});


test('source labels distinguish video edits, extracted frames, and built-in portraits', () => {
    const base = { id: '096444e4-test', model: 'minimax', command_variant: 'oalgo',
        prompt: 'meximutt', status: 'running', has_source_image: true, progress: null };
    for (const [source_kind, label] of [
        ['video_edit', 'Editing your video'],
        ['video_frame', 'Using a frame from your video'],
        ['image', 'Using your image'],
        ['preset', 'Starring Meximutt'],
        ['preset_image', 'Combining Meximutt with your image'],
        ['preset_video_frame', 'Combining Meximutt with a frame from your video'],
    ]) {
        const job = { ...base, source_kind };
        assert.ok(formatVideoJob(job).includes(label));
        assert.equal(completedVideoPost(job), 'Video **096444e4** complete.');
        assert.match(formatVideoJob(job), /Oalgo/);
        assert.doesNotMatch(formatVideoJob(job), /user start frame|auto-directed/);
    }
    assert.match(formatVideoJob({ ...base, has_source_video: true }), /Editing your video/);
    assert.match(formatVideoJob(base), /Using a reference image/);
    assert.doesNotMatch(formatVideoJob(base).split('\n')[0], /your image|your video/);
    assert.match(formatVideoJob({ ...base, has_source_audio: true }), /Lip-syncing to your song/);
    assert.doesNotMatch(formatVideoJob({ ...base, has_source_image: false }), /Using|Starring/);
});

test('cancellation, pausing, and upload messages describe the actual state', () => {
    const base = { id: 'test-job', model: 'minimax', prompt: 'test',
        gpu_queue_state: 'queued', gpu_queue_jobs_ahead: 2, progress: 0.5 };
    assert.match(formatVideoJob({ ...base, status: 'cancelling' }), /Cancelling your video/);
    assert.match(formatVideoJob({ ...base, status: 'pausing' }), /Pausing your video/);
    assert.doesNotMatch(formatVideoJob({ ...base, status: 'cancelling' }), /Waiting|50%/);
    assert.match(formatVideoJob({ ...base, status: 'uploading' }), /Sending your video/);
    assert.match(formatVideoJob({ ...base, status: 'running', gpu_queue_state: 'admitted' }), /in total/);
    assert.doesNotMatch(formatVideoJob({ ...base, status: 'running', gpu_queue_state: 'admitted' }), /once it starts/);
});

test('a missing count gets one focused screenplay repair with its original analysis', async t => {
    const requests = [], attempts = [];
    const repaired = frontierPlan();
    repaired.segments[0].shots[0].visual += ' Five dogs run together, all 5 clearly visible.';
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        const request = JSON.parse(init.body);
        requests.push(request);
        return jsonResponse({ status: 'completed', output_text: JSON.stringify(requests.length === 1
            ? { prompt_analysis: frontierAnalysis(), plan: frontierPlan() } : repaired) });
    });
    const result = await createFrontierVideoPlan('Show 5 dogs running through a park.', 'minimax', 'test', undefined,
        { plannerModel: 'gpt-6-sol', plannerStrategy: 'single-pass', onAttempt: attempt => attempts.push(attempt) });
    assert.equal(requests.length, 2);
    assert.deepEqual(result.prompt_analysis, frontierAnalysis());
    assert.equal(result.planner_metrics.screenplay_attempts, 2);
    assert.match(requests[1].input[1].content[0].text, /focused correction/);
    assert.match(requests[1].input[1].content[0].text, /omitted explicit numbers: 5/);
    assert.match(requests[1].input[1].content[0].text, /Previous candidate/);
    assert.ok(attempts.some(attempt => attempt.stage === 'single_pass_correction'));
    assert.ok(!attempts.some(attempt => attempt.stage === 'prompt_analysis'));
    assert.match(result.segments[0].shots[0].visual, /all 5 clearly visible/);
});

test('minor classification never reaches single-pass salvage', async t => {
    const analysis = frontierAnalysis();
    analysis.frontier_handling = { disposition: 'reject', reason_code: 'minor_sexualization', reason: 'Fixture.' };
    const attempts = [];
    t.mock.method(globalThis, 'fetch', async () => jsonResponse({ status: 'completed',
        output_text: JSON.stringify({ prompt_analysis: analysis, plan: frontierPlan() }) }));
    await assert.rejects(createFrontierVideoPlan('A dog runs through a park.', 'minimax', 'test', undefined,
        { plannerModel: 'gpt-6-sol', plannerStrategy: 'single-pass', onAttempt: attempt => attempts.push(attempt) }),
    error => error instanceof FrontierPlannerRejectedError && error.reasonCode === 'minor_sexualization');
    assert.ok(!attempts.some(attempt => attempt.stage === 'single_pass_salvage'));
});
