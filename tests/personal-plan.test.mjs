import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createCanvas, loadImage } from 'canvas';
import { loadPersonalPlan, planCall, planForOwner, PlanError } from '../dist/PersonalPlan.js';
import { planContent, planImage } from '../dist/PlanContent.js';
import { createPlanServer, environment, perform } from '../scripts/plan-worker.mjs';
import { requestPlannerResponse } from '../dist/VideoFrontierPlanner.js';
import { createVideoPlanWithMuseFallback, prepareRecoveryPlanWithMuseFallback } from '../dist/VideoRecoveryService.js';
import { createVideoEditStill, createVideoIdentityRestoreStill, createFrontierVideoKeyframe } from '../dist/VideoKeyframeProvider.js';
import { videoUsageCost } from '../dist/VideoUsage.js';

const fixture = createCanvas(32, 16).toBuffer('image/png');
const png = fixture.toString('base64');
const source = { type: 'base64', media_type: 'image/png', data: png };
const sample = { provider: 'openai', task: 'text', instructions: 'Read the image.', model: 'gpt-6-sol',
    content: [{ type: 'text', text: 'Only this prompt' }, { type: 'image', source }] };
const usage = { inputTokens: 100, cacheReadTokens: 25, cacheWriteTokens: 0, outputTokens: 12, webSearches: 0 };
const available = async () => ({ plan: 'pro', windows: { primary: { used: 55 } } });
const auth = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' };
const owner = '123456789123456789';

async function temp(t) {
    const dir = await mkdtemp(join(tmpdir(), 'dave-plan-test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    return dir;
}
async function serve(t, path, work) {
    const server = createPlanServer(work);
    server.listen(path);
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
}

test('routing is explicit, owner-only, Discord-only, and independent of socket availability', async t => {
    const dir = await temp(t);
    assert.equal(loadPersonalPlan(dir), undefined);
    await writeFile(join(dir, 'providers.json'), '["openai"]');
    const plan = loadPersonalPlan(dir);
    assert.equal(plan.anthropic, undefined);
    assert.equal(planForOwner(owner, owner, 'discord', plan), plan);
    for (const args of [[owner, owner, 'uproar'], [owner, '999', 'discord'], ['', '', 'discord'], ['demo', 'demo', 'discord']]) {
        assert.equal(planForOwner(...args, plan), undefined);
    }
    await assert.rejects(plan.openai(sample), { code: 'offline' });
    await writeFile(join(dir, 'providers.json'), '["openAI"]');
    assert.throws(() => loadPersonalPlan(dir));
    await writeFile(join(dir, 'providers.json'), '[]');
    assert.throws(() => loadPersonalPlan(dir));
});

test('private socket returns results, hides errors, propagates disconnects and rejects excess work', async t => {
    const socket = join(await temp(t), 'worker.sock');
    let cancelled = 0, active = 0;
    await serve(t, socket, async (job, signal) => {
        assert.equal(job.provider, 'openai');
        if (job.instructions === 'error') throw new Error('private information');
        if (job.instructions === 'quota') throw new PlanError('quota');
        if (job.instructions === 'hold') {
            active++;
            await once(signal, 'abort');
            cancelled++;
        }
        return { text: 'ok', usage };
    });
    const call = planCall('openai', socket);
    assert.deepEqual(await call(sample), { text: 'ok', usage });
    await assert.rejects(call({ ...sample, instructions: 'error' }), e => e.code === 'failed' && !e.message.includes('private'));
    await assert.rejects(call({ ...sample, instructions: 'quota' }), { code: 'quota' });
    const controller = new AbortController();
    const pending = Array.from({ length: 3 }, () => assert.rejects(call({ ...sample, instructions: 'hold' },
        controller.signal), { code: 'cancelled' }));
    for (let i = 0; active !== 3 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(active, 3);
    await assert.rejects(call(sample), { code: 'busy' });
    controller.abort();
    await Promise.all(pending);
    for (let i = 0; cancelled !== 3 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(cancelled, 3);
    await assert.rejects(call(sample, controller.signal), { code: 'cancelled' });
});

test('no inherited API or tool credentials, no API-key or expired CLI login, no exhausted allowance', async () => {
    const env = { HOME: '/bin', PATH: '/bin', CLAUDE_CONFIG_DIR: '/profile', OPENAI_API_KEY: 'secret',
        CODEX_API_KEY: 'secret', OPENAI_BASE_URL: 'secret', CLAUDE_CODE_OAUTH_TOKEN: 'secret',
        ANTHROPIC_API_KEY: 'secret', ANTHROPIC_AUTH_TOKEN: 'secret', CLAUDE_CODE_USE_VERTEX: 'secret',
        NODE_OPTIONS: 'secret', CODEX_HOME: 'secret', HTTP_PROXY: 'secret' };
    assert.deepEqual(environment('openai', env), { HOME: '/bin', PATH: '/bin' });
    assert.deepEqual(environment('anthropic', env), { HOME: '/bin', PATH: '/bin', CLAUDE_CONFIG_DIR: '/profile' });
    let calls = 0;
    for (const [provider, model, bad] of [
        ['openai', 'gpt-6-sol', 'Logged in using an API key'],
        ['anthropic', 'claude-opus-5-5', JSON.stringify({ ...auth, authMethod: 'api_key' })],
        ['anthropic', 'claude-opus-5-5', JSON.stringify({ ...auth, loggedIn: false })],
        ['anthropic', 'claude-opus-5-5', JSON.stringify({ ...auth, apiProvider: 'vertex' })],
        ['anthropic', 'claude-opus-5-5', JSON.stringify({ ...auth, subscriptionType: 'team' })],
    ]) {
        await assert.rejects(perform({ ...sample, provider, model }, undefined, {
            execute: async () => { calls++; return { stdout: bad, stderr: '' }; }, usage: available,
        }), { code: 'auth' });
    }
    assert.equal(calls, 5);
    await assert.rejects(perform(sample, undefined, {
        execute: async () => ({ stdout: '', stderr: 'Logged in using ChatGPT\n' }),
        usage: async () => ({ plan: 'pro', windows: { primary: { used: 10 }, secondary: { used: 100 } } }),
    }), { code: 'quota' });
    await assert.rejects(perform(sample, undefined, {
        execute: async () => ({ stdout: '', stderr: 'Logged in using ChatGPT\n' }),
        usage: async () => ({ plan: 'team', windows: { primary: { used: 10 } } }),
    }), { code: 'auth' });
    await assert.rejects(perform({ ...sample, model: '--help' }, undefined), { code: 'invalid' });
    await assert.rejects(perform({ ...sample, content: [{ type: 'image', source: { ...source, data: '/etc/passwd:' } }] }, undefined),
        { code: 'invalid' });
});

test('Codex is isolated, retains ordered input and schema, and reports cache usage', async () => {
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };
    let folder;
    const job = { ...sample, schema, content: [...sample.content, { type: 'text', text: 'Then' }, { type: 'image', source }] };
    const out = await perform(job, undefined, { usage: available, execute: async (exe, args, input, options) => {
        if (args[0] === 'login') return { stderr: 'Logged in using ChatGPT', stdout: '' };
        assert.equal(exe, 'codex');
        folder = options.cwd;
        for (const arg of ['--ignore-user-config', '--ephemeral', 'read-only', '--no-subagents', 'shell_tool', 'apps',
            'plugins', 'hooks', 'image_generation', 'forced_login_method="chatgpt"']) assert.ok(args.includes(arg));
        assert.equal(args.at(-1), '-');
        assert.ok(!args.join(' ').includes('Only this prompt'));
        assert.match(input, /Only this prompt\n\[Attached image 1\]\nThen\n\[Attached image 2\]/);
        assert.deepEqual(await readFile(join(folder, 'reference-2.png')), fixture);
        assert.deepEqual(JSON.parse(await readFile(join(folder, 'schema.json'))), schema);
        await writeFile(join(folder, 'answer.txt'), '{"ok":true}');
        return { stdout: JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 125, cached_input_tokens: 25, output_tokens: 12 } }) };
    } });
    assert.deepEqual(out.usage, usage);
    assert.deepEqual(JSON.parse(out.text), { ok: true });
    await assert.rejects(access(folder));
});

test('image results are isolated by CLI thread and never read from model-supplied paths', async t => {
    const root = await temp(t), id = 'aaaaaaaa-1111-2222-3333-abcdef123456';
    await mkdir(join(root, id));
    await writeFile(join(root, id, 'img_1.png'), fixture);
    const execute = async (_, args, input, options) => {
        if (args[0] === 'login') return { stderr: 'Logged in using ChatGPT', stdout: '' };
        assert.ok(!args.includes('image_generation'));
        await writeFile(join(options.cwd, 'answer.txt'), '/not/allowed.png');
        return { stdout: [JSON.stringify({ type: 'thread.started', thread_id: id }), '{"type":"turn.completed"}'].join('\n') };
    };
    const job = { ...sample, task: 'image' };
    const result = await perform(job, undefined, { execute, usage: available, imagesRoot: root });
    assert.equal(result.png, png);
    assert.equal(result.text, '');
    await assert.rejects(perform(job, undefined, { execute, usage: available, imagesRoot: root }), { code: 'failed' });
});

test('Claude Code takes only local subscription auth and bounded structured output', async () => {
    const result = await perform({ ...sample, provider: 'anthropic', model: 'claude-fable-5-2', schema: { type: 'object' } },
        undefined, { execute: async (exe, args, input) => {
            assert.equal(exe, 'claude');
            assert.ok(args.includes('--restricted'));
            if (args.includes('auth')) return { stdout: JSON.stringify(auth) };
            assert.equal(args[args.indexOf('--tools') + 1], '');
            assert.ok(args.includes('--strict-mcp-config') && args.includes('--no-session-persistence'));
            assert.deepEqual(JSON.parse(input).message.content.at(-1).source, source);
            return { stdout: JSON.stringify({ type: 'result', subtype: 'success', structured_output: { ok: true },
                usage: { input_tokens: 100, output_tokens: 12, cache_read_input_tokens: 25 } }) };
        } });
    assert.equal(result.text, '{"ok":true}');
    assert.deepEqual(result.usage, usage);
});

test('interleaved history keeps roles and images and cannot invent unknown blocks', async () => {
    assert.deepEqual(await planContent([{ role: 'user', content: [
        { type: 'input_text', text: 'before' }, { type: 'input_image', image_url: 'data:image/png;base64,' + png }] },
    { role: 'assistant', content: [{ type: 'output_text', text: 'after' }] }]),
    [{ type: 'text', text: 'User:' }, { type: 'text', text: 'before' }, { type: 'image', source },
        { type: 'text', text: 'Assistant:' }, { type: 'text', text: 'after' }]);
    await assert.rejects(planContent([{ content: [{ type: 'command' }] }]), { code: 'invalid' });
});

test('decode signed PNGs with embedded SVG labels without changing the original PNG', async () => {
    const chunk = Buffer.alloc(16);
    chunk.writeUInt32BE(4);
    chunk.write('caBX<svg', 4);
    const signed = Buffer.concat([fixture.subarray(0, 33), chunk, fixture.subarray(33)]);
    assert.deepEqual(await planImage(signed.toString('base64')), signed);
    const result = await loadImage(await planImage(signed.toString('base64'), '128x64', true));
    assert.deepEqual([result.width, result.height], [128, 64]);
    await assert.rejects(planImage('AAAA'), { code: 'failed' });
    await assert.rejects(planImage(Buffer.concat([signed.subarray(0, 33), Buffer.alloc(12, 255)]).toString('base64')), { code: 'failed' });
});

test('broker plan calls preserve schemas and accounting, including the independent reviewer', async t => {
    const fetch = t.mock.method(global, 'fetch', async () => { throw new Error('unexpected paid call'); });
    for (const [provider, model] of [['openai', 'gpt-6-sol'], ['anthropic', 'claude-fable-5-2']]) {
        const events = [], attempts = [], before = [];
        const result = await requestPlannerResponse({ model, input: [{ role: 'user', content: [
            { type: 'input_text', text: 'question' }, { type: 'input_image', image_url: 'data:image/png;base64,' + png },
        ] }], instructions: 'directions', reasoning: { effort: 'high' }, text: { format: { schema: { type: 'object' } } } },
        new AbortController().signal, 'keyframe_review', {
            personalPlan: { [provider]: async job => {
                assert.deepEqual(job.content.at(-1), { type: 'image', source });
                assert.equal(job.schema.type, 'object');
                assert.equal(job.effort, 'high');
                return { text: '{"ok":true}', usage };
            } },
            onUsage: event => events.push(event), onAttempt: event => attempts.push(event), beforeRequest: event => before.push(event),
        });
        assert.equal(result.output_text, '{"ok":true}');
        assert.equal(result.usage.input_tokens, 125);
        assert.equal(events.length, 1);
        assert.equal(events[0].serviceTier, 'subscription');
        assert.equal(videoUsageCost(events[0]), 0);
        assert.equal(attempts.length, 1);
        assert.equal(before.length, 1);
    }
    assert.equal(fetch.mock.callCount(), 0);
});

test('quota or unavailable plan cannot spill into Muse, the editor, or a paid retry', async t => {
    const fetch = t.mock.method(global, 'fetch', async () => { throw new Error('unexpected paid call'); });
    const requests = [];
    const blocked = async job => { requests.push(job.model); throw new PlanError('quota'); };
    const options = { plannerModel: 'claude-fable-5-2', personalPlan: { anthropic: blocked, openai: blocked } };
    const image = { mimeType: 'image/png', bytes: fixture };
    await assert.rejects(createVideoEditStill(image, image, 'car', 'blue', options), { code: 'quota' });
    await assert.rejects(createVideoIdentityRestoreStill(image, image, 'x', options), { code: 'quota' });
    await assert.rejects(createVideoPlanWithMuseFallback('test', 'minimax', owner, [], options), { code: 'quota' });
    await assert.rejects(prepareRecoveryPlanWithMuseFallback({ prompt: 'test', model: 'minimax', requester: owner,
        sources: [], options }), { code: 'quota' });
    await assert.rejects(createFrontierVideoKeyframe({ keyframe: { prompt: 'blue boat' }, segments: [] }, [], {
        ...options, strategy: 'fast-gated-v3', initialCandidate: Promise.resolve(image), reviewModel: 'gpt-6-sol',
    }), { code: 'quota' });
    assert.equal(requests.length, 5);
    assert.equal(fetch.mock.callCount(), 0);
});

test('a reviewed owner opening and still preserve reference order, dimensions and zero API cost', async t => {
    const fetch = t.mock.method(global, 'fetch', async () => { throw new Error('unexpected paid call'); });
    const jobs = [], events = [];
    const ref = { kind: 'identity', label: 'original', mimeType: 'image/png', bytes: fixture };
    const options = { requireIdentityPreservation: true, reviewPurpose: 'character-opening', aspectRatio: '16:9',
        personalPlan: { openai: async job => {
            jobs.push(job);
            return job.task === 'image' ? { png, text: '', usage }
                : { text: JSON.stringify({ acceptable: true, best_effort_worthy: true, identity_preserved: true, issues: [], correction_prompt: '' }), usage };
        } }, onUsage: event => events.push(event) };
    const opening = await createFrontierVideoKeyframe({ keyframe: { prompt: 'blue car' }, segments: [] }, [ref], options);
    assert.equal(opening.reviewStatus, 'accepted');
    const output = await loadImage(opening.bytes);
    assert.deepEqual([output.width, output.height], [1536, 864]);
    const still = await createVideoEditStill(ref, ref, 'car', 'blue', options);
    assert.deepEqual(still.bytes, fixture);
    assert.deepEqual(jobs.map(job => job.task), ['image', 'text', 'image']);
    assert.equal(jobs[2].content.filter(part => part.type === 'image').length, 2);
    assert.equal(events.length, 3);
    assert.ok(events.every(event => event.costOverride === 0));
    assert.equal(fetch.mock.callCount(), 0);
});
