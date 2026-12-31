import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createCanvas } from 'canvas';

// The bot reads provider configuration once at startup, before connecting to Discord.
// This test runs in its own Node test process with a temporary home and a fake worker.
test('owner Discord commands use the configured worker, keep history and use a paid API only at the usage limit', async t => {
    const home = await mkdtemp(join(tmpdir(), 'dave-command-'));
    const original = process.env.HOME;
    process.env.HOME = home;
    t.after(async () => { process.env.HOME = original; await rm(home, { recursive: true, force: true }); });
    const folder = join(home, '.config', 'dave-plan');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'providers.json'), '["openai", "anthropic"]');
    // Mocked before the provider clients load, so no request in this test can leave the machine.
    let paid = () => { throw new Error('unexpected provider'); };
    const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => paid(String(url?.url ?? url), init));
    // This Anthropic SDK uses node-fetch on Node unless told to use the (mocked) global fetch.
    await import('@anthropic-ai/sdk/shims/web');
    const { config } = await import('../dist/Config.js');
    // The clients read their keys on import. Without real ones, an unmocked request cannot be billed.
    for (const key of ['openaiApiKey', 'claudeApiKey', 'geminiApiKey']) {
        assert.ok(key in config, key);
        config[key] = 'test-key';
    }
    const owner = '123456789123456789';
    const prev = config.god;
    config.god = owner;
    t.after(() => { config.god = prev; });
    const { createPlanServer } = await import('../scripts/plan-worker.mjs');
    const { handleChatGPT, handleTranslate, handleDrunk, handleCImage, handleRemoveBg } = await import('../dist/OpenAI.js');
    const { handleClaude } = await import('../dist/Claude.js');
    const { PlanError } = await import('../dist/PersonalPlan.js');
    const calls = [], replies = [];
    const png = createCanvas(24, 24).toBuffer('image/png').toString('base64');
    const server = createPlanServer(async job => {
        calls.push(job);
        if (job.content.some(part => part.text === 'no quota')) throw new PlanError('quota');
        if (job.content.some(part => part.text === 'broken')) throw new PlanError('failed');
        if (job.task === 'image') return { usage: {}, text: '', png };
        if (job.task === 'text') return { usage: {}, text: '{"sexual":false}' };
        return { usage: {}, text: job.provider + ' reply' };
    });
    server.listen(join(folder, 'worker.sock'));
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    const msg = { author: { id: owner }, attachments: new Map(), embeds: [], guild: null, content: '',
        channel: { id: 'fixture', messages: { fetch: async () => msg } },
        reply: async value => {
            replies.push(value);
            return { id: String(replies.length), edit: async v => replies.push(v) };
        } };
    await handleChatGPT(msg, 'hello');
    assert.equal(replies.at(-1).content, 'openai reply');
    await handleChatGPT({ ...msg, reference: { messageId: '1' } }, 'again');
    assert.deepEqual(calls.at(-1).content.map(item => item.text).filter(text => !text.endsWith(':')),
        ['hello', 'openai reply', 'again']);
    await handleClaude(msg, 'hello Claude');
    assert.equal(replies.at(-1).content, 'anthropic reply');
    await handleTranslate(msg, 'hello');
    await handleDrunk(msg, 'hello');
    assert.deepEqual(calls.map(call => call.provider), ['openai', 'openai', 'anthropic', 'openai', 'openai']);
    await handleCImage(msg, 'a paper boat');
    assert.equal(replies.at(-1).files[0].name, 'image.jpg');
    assert.deepEqual(calls.slice(-2).map(call => call.task).sort(), ['image', 'text']);
    await handleRemoveBg({ ...msg, attachments: new Map([['image', { name: 'square.png',
        contentType: 'image/png', url: 'data:image/png;base64,' + png }]]) }, '');
    assert.equal(replies.at(-1).files[0].name, 'image.png');
    assert.equal(calls.at(-1).transparent, true);
    assert.equal(calls.at(-1).content[1].source.data, png);
    for (const handle of [handleChatGPT, handleClaude]) {
        await handle(msg, 'broken');
        assert.match(String(replies.at(-1)), /No API retry was made/);
    }
    assert.equal(fetch.mock.callCount(), 0);

    const sent = [];
    paid = (url, init) => {
        sent.push([new URL(url).hostname, JSON.parse(init.body)]);
        return Response.json(url.includes('anthropic')
            ? { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude', stop_reason: 'end_turn',
                content: [{ type: 'text', text: 'paid Claude reply' }], usage: { input_tokens: 1, output_tokens: 1 } }
            : { id: 'resp_1', object: 'response', status: 'completed', model: 'gpt', usage: { input_tokens: 1, output_tokens: 1 },
                output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'paid OpenAI reply', annotations: [] }] }] });
    };
    for (const [handle, host, answer] of [[handleChatGPT, 'api.openai.com', 'paid OpenAI reply'],
        [handleClaude, 'api.anthropic.com', 'paid Claude reply']]) {
        const asked = calls.length, posted = replies.length;
        await handle(msg, 'no quota');
        assert.equal(calls.length, asked + 1);
        assert.equal(replies.at(-1).content, answer);
        assert.equal(replies.length, posted + 1, 'the usage limit itself is not posted');
        assert.equal(sent.at(-1)[0], host);
        // While the limit is in force, the next command goes straight to the API with its history.
        await handle({ ...msg, reference: { messageId: String(replies.length) } }, 'and then');
        assert.equal(calls.length, asked + 1);
        assert.equal(replies.at(-1).content, answer);
        assert.match(JSON.stringify(sent.at(-1)[1]), new RegExp('no quota.*' + answer + '.*and then'));
    }
    assert.equal(sent.length, 4);
});
