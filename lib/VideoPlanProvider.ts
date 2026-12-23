import { AI_MODELS } from './AIModels.js';
import { PlanCall, PlanError, PlanProvider, PlanRequest } from './PersonalPlan.js';
import { planImage, planImagePart } from './PlanContent.js';
import { videoRequestInputTokenBound, VideoProviderHooks } from './VideoUsage.js';

export async function runVideoPlanCall(
    call: PlanCall, provider: PlanProvider, job: PlanRequest, signal: AbortSignal,
    stage: string, attempt: number, hooks: VideoProviderHooks, maxOutputTokens: number,
) {
    const route = provider === 'openai' ? 'codex' : 'claude-code';
    const request = { stage, attempt, provider: route, model: route + '/' + job.model, serviceTier: 'subscription' };
    const started = Date.now();
    let success = false;
    try {
        await hooks.beforeRequest?.({ ...request, maxInputTokens: videoRequestInputTokenBound(job),
            maxOutputTokens, ...(job.task === 'image' ? { maxImages: 1 } : {}) });
        const result = await call(job, signal);
        await hooks.onUsage?.({ ...request, ...result.usage, costOverride: 0, outcome: 'success', images: result.png ? 1 : 0 });
        success = true;
        return result;
    } finally {
        await hooks.onAttempt?.({ ...request, durationSeconds: (Date.now() - started) / 1000, outcome: success ? 'success' : 'error' });
    }
}

export async function drawVideoPlanImage(
    call: PlanCall, prompt: string, images: { bytes: Buffer; mimeType: string }[],
    stage: string, attempt: number, options: VideoProviderHooks & { abortSignal?: AbortSignal },
    timeout: number, size?: string,
) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, timeout);
    options.abortSignal?.addEventListener('abort', cancel, { once: true });
    try {
        if (options.abortSignal?.aborted || timeout <= 0) throw new PlanError('cancelled');
        const result = await runVideoPlanCall(call, 'openai', {
            task: 'image', model: AI_MODELS.openAIChat, effort: 'low', size,
            instructions: 'Generate one PNG frame. Respect the numbered image order and framing.',
            content: [{ type: 'text', text: prompt }, ...images.map(planImagePart)],
        }, controller.signal, stage, attempt, options, 32768);
        // The editor uses the provider family to choose its review/repair logic.
        return { bytes: await planImage(result.png, size), mimeType: 'image/png' as const,
            provider: 'openai', model: 'codex/' + AI_MODELS.openAIChat };
    } finally {
        clearTimeout(timer);
        options.abortSignal?.removeEventListener('abort', cancel);
    }
}
