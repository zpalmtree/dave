import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createCanvas } from 'canvas';

// The bot reads provider configuration once at startup, before connecting to Discord.
// This test runs in its own Node test process with a temporary home and a fake worker.
test('owner Discord commands use the configured worker, keep history and never retry a paid API', async t => {
    const home = await mkdtemp(join(tmpdir(), 'dave-command-'));
    const original = process.env.HOME;
    process.env.HOME = home;
    t.after(async () => { process.env.HOME = original; await rm(home, { recursive: true, force: true }); });
    const folder = join(home, '.config', 'dave-plan');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'providers.json'), '["openai", "anthropic"]');
    const noFetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected provider'); });
    const { config } = await import('../dist/Config.js');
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
        await handle(msg, 'no quota');
        assert.match(String(replies.at(-1)), /personal plan has reached/i);
    }
    assert.equal(noFetch.mock.callCount(), 0);
});
