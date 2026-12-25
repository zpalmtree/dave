import assert from 'node:assert/strict';
import test from 'node:test';

import {
    AI_MODELS,
    AI_REQUEST_TIMEOUTS,
    OPENAI_FINE_TUNED_MODELS,
} from '../dist/AIModels.js';

test('uses the audited production model for each provider capability', () => {
    assert.deepEqual(AI_MODELS, {
        claudeChat: 'claude-fable-5-2',
        openAIChat: 'gpt-6.2-sol',
        openAITranscription: 'gpt-transcribe',
        openAIImage: 'gpt-image-2.6-sunburst',
        openAICImage: 'gpt-image-2.6-flare',
        geminiChat: 'gemini-4-carbon',
        geminiFlash: 'gemini-3.8-flash',
        geminiPromptClassifier: 'gemini-3.5-flash-lite',
        geminiTranslation: 'gemini-3.8-flash',
        geminiImage: 'gemini-nano-banana-3',
        grokChat: 'grok-4.7',
        grokSummary: 'grok-4.5-latest',
        grokImage: 'grok-imagine-image-2.0',
    });
});

test('uses provider-appropriate Grok request timeouts', () => {
    assert.equal(AI_REQUEST_TIMEOUTS.grokText, 360_000);
    assert.equal(AI_REQUEST_TIMEOUTS.grokImage, 180_000);
});

test('keeps custom personalities pinned to their trained fine-tunes', () => {
    assert.match(OPENAI_FINE_TUNED_MODELS.bugglesV41, /^ft:gpt-4o-2024-08-06:/);
});
