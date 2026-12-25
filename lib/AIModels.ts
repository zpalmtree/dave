/* Active provider model inventory. Keep custom fine-tunes pinned until a
 * replacement fine-tune has been trained and validated. */
export const AI_MODELS = {
    /* Discord $claude chat runs on Anthropic's top widely released model. */
    claudeChat: 'claude-fable-5-2',
    openAIChat: 'gpt-6.2-sol',
    openAITranscription: 'gpt-transcribe',
    /* Sunburst preserves detail for edits and reference-based video keyframes. */
    openAIImage: 'gpt-image-2.6-sunburst',
    /* Flare handles everyday image generation with lower latency. */
    openAICImage: 'gpt-image-2.6-flare',
    /* Discord $gemini chat runs on the Gemini 4 frontier model. */
    geminiChat: 'gemini-4-carbon',
    /* Video planning, review and edit-intent calls are tuned for Flash. */
    geminiFlash: 'gemini-3.8-flash',
    geminiPromptClassifier: 'gemini-3.5-flash-lite',
    /* Flash-Lite blurs crude posts into euphemisms. */
    geminiTranslation: 'gemini-3.8-flash',
    geminiImage: 'gemini-nano-banana-3',
    grokChat: 'grok-4.7',
    /* A/B testing found 4.5 faster and more natural for Discord recaps. */
    grokSummary: 'grok-4.5-latest',
    grokImage: 'grok-imagine-image-2.0',
} as const;

export const AI_REQUEST_TIMEOUTS = {
    // xAI recommends a six-minute client timeout for reasoning models.
    grokText: 6 * 60 * 1000,
    // Grok Imagine can need longer than one minute to render.
    grokImage: 3 * 60 * 1000,
} as const;

export const OPENAI_FINE_TUNED_MODELS = {
    bugglesV41: 'ft:gpt-4o-2024-08-06:personal:buggles-v41:AoPLqrVu:ckpt-step-1932',
} as const;
