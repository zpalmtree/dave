import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCanvas, loadImage } from 'canvas';
import { ComponentType } from 'discord.js';
import { Commands } from '../dist/CommandDeclarations.js';
import { VideoBroker } from '../dist/VideoBroker.js';
import { MEXIMUTT, videoCharacterForCommand } from '../dist/VideoCharacters.js';
import { twitterPostFromMessage } from '../dist/TwitterVideo.js';
import { resolveVideoEditRequest, videoSourceImageFromMessage, videoSourceImageFromMessages, videoSourcesFromMessages,
    formatVideoJob, VideoGenerationService } from '../dist/VideoGeneration.js';
import { VIDEO_IMAGE_ONLY_AUTO_PROMPT, VIDEO_SOURCE_IMAGE_MAX_BYTES } from '../dist/VideoProtocol.js';
import { VIDEO_RECOVERY_VERSION, approvedRecoveryContract, recoveryHash } from '../dist/VideoRecovery.js';
import { RecoveryLocalPlanRequired } from '../dist/VideoRecoveryService.js';
import { videoReferenceGuidance } from '../dist/VideoReferences.js';

const prompt = 'Use image 1 on the phone in image 2. Reveal the sign from image 3 in the next scene.';
const upload = (name, type = 'image/jpeg') => ({ name, size: 64, contentType: type,
    url: `https://cdn.discordapp.com/attachments/1/2/${name}` });
const uploads = ['logo.jpg', 'screen.jpg', 'sign.jpg'].map(name => upload(name));
const message = (images = []) => ({ content: '', embeds: [], attachments: new Map(images.map((image, i) => [String(i), image])) });
const references = videoSourceImageFromMessage(message(uploads));
const names = images => images.map(image => image.name);
const asImage = (bytes, mime = 'image/jpeg') => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;

test('reference order is command, then reply, respecting clips and sticker precedence', async () => {
    const command = message([uploads[0], upload('song.mp3', 'audio/mpeg')]);
    const reply = message([uploads[0], ...uploads.slice(1)]);
    assert.deepEqual(videoSourceImageFromMessages(command, reply), references);
    assert.deepEqual(videoSourceImageFromMessages(message(), reply), references);
    assert.deepEqual((await resolveVideoEditRequest(prompt, command, reply, '', MEXIMUTT)).sources.image, references);
    const clip = upload('dance.gif', 'image/gif');
    const edit = await resolveVideoEditRequest('replace the dancer with these', message(uploads), message([clip]), '', MEXIMUTT);
    assert.deepEqual(edit.sources.image, references);
    assert.equal(edit.sources.clip.clip_url, clip.url);
    assert.equal(videoSourceImageFromMessages(message([clip]), reply).clip_url, clip.url);
    assert.deepEqual(videoSourceImageFromMessage(message([clip, ...uploads])), references);
    assert.throws(() => videoSourceImageFromMessages(command, message([...uploads, upload('more.jpg')])), /up to 3/);
    assert.throws(() => videoSourceImageFromMessage(message([uploads[0], upload('bad.svg', 'image/svg+xml')])), /Image 2.*PNG/);
    assert.throws(() => videoSourceImageFromMessage(message([uploads[0], { ...uploads[1], size: VIDEO_SOURCE_IMAGE_MAX_BYTES + 1 }])), /Image 2.*20 MiB/);
    assert.match(videoReferenceGuidance(3, true), /Picture 4 is user image 3/);
    assert.match(videoReferenceGuidance(2, false), /Picture 1 is user image 1/);
});

function prepared(prompt) {
    const plan = { intent: prompt, continuity_bible: 'An explorer and his phone.',
        prompt_analysis: { frontier_handling: { disposition: 'fulfill', reason_code: 'none' },
            dialogue_contract: { mode: 'none', lines: [] }, subjects: ['explorer'], actions: ['walking'] },
        keyframe: { recommended: true, prompt: 'An explorer with a phone.' },
        segments: ['Phone', 'Sign'].map((title, index) => ({ title, transition: index ? 'cut' : 'start', target_seconds: 5,
            shots: [{ duration_seconds: 5, visual: title, camera: 'Wide', audio: 'Wind', dialogue: [] }] })) };
    const contract = approvedRecoveryContract(plan, prompt);
    return { plan, contract, contract_hash: recoveryHash(contract), prompt, notice: '' };
}

async function fixture(t, overrides = {}) {
    const directory = mkdtempSync(join(tmpdir(), 'dave-references-'));
    const resultsDir = join(directory, 'results');
    const downloads = [], plans = [], frames = [];
    const broker = new VideoBroker({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'queue.sqlite3'),
        resultsDir, botToken: 'bot', workerToken: 'worker', recoveryEnabled: true, preplanQueuedJobs: false,
        sourceImageDownloader: async (source, target) => {
            downloads.push(source);
            mkdirSync(target, { recursive: true });
            const path = join(target, 'source.jpg');
            const data = Buffer.from(source.preset || source.name);
            writeFileSync(path, data);
            if (source.name === 'missing.jpg') throw new Error('Image unavailable');
            return { path, mimeType: 'image/jpeg', bytes: data.length };
        },
        recoveryPlanner: async input => { plans.push(input); return prepared(input.prompt); },
        keyframeGenerator: async (plan, references, options) => {
            frames.push({ plan, references, options });
            return { bytes: Buffer.from('composed'), mimeType: 'image/png', provider: 'test', model: 'test', reviewStatus: 'accepted' };
        },
        ...overrides });
    await broker.start();
    t.after(async () => {
        broker.worker = null;
        await broker.stop();
        rmSync(directory, { recursive: true, force: true });
    });
    const base = `http://127.0.0.1:${broker.listeningPort()}`;
    const post = async (path, body, token = 'bot') => {
        const response = await fetch(base + path, { method: 'POST', headers: { authorization: 'Bearer ' + token,
            'content-type': 'application/json', 'x-video-lease-id': 'lease' }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
    };
    let serial = 0;
    const submit = body => post('/v1/jobs', { model: 'minimax', prompt, requester_id: 'person',
        origin_bot_id: 'bot', channel_id: 'channel', command_message_id: String(++serial), status_message_id: 'reply', ...body });
    const lease = async id => {
        broker.worker = { id: 'desktop', currentJob: id, leaseId: 'lease', ready: false, lastHeartbeat: Date.now(),
            capabilities: ['minimax', 'minimaxfast'], recoveryVersion: VIDEO_RECOVERY_VERSION,
            scheduler: { available: false }, socket: { send() {}, close() {}, terminate() {} } };
        await broker.run("UPDATE video_jobs SET status='running', worker_id='desktop', lease_token='lease', recovery_version=? WHERE public_id=?",
            [VIDEO_RECOVERY_VERSION, id]);
        return (action, body = {}) => post(`/v1/worker/jobs/${id}/recovery/${action}`, body, 'worker');
    };
    return { broker, base, downloads, plans, frames, submit, lease, resultsDir, post };
}

test('Oalgo stores all originals for scene planning, later openings, retries and expiration', async t => {
    const { broker, plans, frames, submit, lease, downloads, resultsDir, post } = await fixture(t);
    const body = { command_message_id: 'original', source_image: { preset: 'meximutt' },
        source_image_composite: references, source_image_provider: 'grok' };
    const accepted = await submit(body);
    assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
    const { job } = accepted.body;
    assert.equal(job.source_image_count, 3);
    assert.match(formatVideoJob(job), /Combining Meximutt with 3 reference images/);
    assert.doesNotMatch(JSON.stringify(job), /cdn\.discordapp|source\.jpg|references_json/);
    assert.equal((await submit(body)).body.job.id, job.id);
    assert.equal(downloads.length, 4, 'An idempotent resubmission should not redownload');
    const request = await lease(job.id);
    const expected = ['meximutt', ...names(uploads)];
    const planned = await request('plan');
    assert.equal(planned.status, 200, JSON.stringify(planned.body));
    assert.deepEqual(planned.body.sources, expected.map(name => asImage(name)));
    assert.equal(plans[0].requireOriginalFirstFrame, false);
    assert.deepEqual(plans[0].sources.map(source => source.imageNumber), [undefined, 1, 2, 3]);
    assert.deepEqual((await request('plan')).body.sources, planned.body.sources);
    assert.equal(plans.length, 1);
    const contract_hash = planned.body.contract_hash;
    for (const segment_index of [0, 1]) {
        const frame = await request('image', { contract_hash, segment_index, aspect_ratio: '16:9' });
        assert.equal(frame.status, 200, JSON.stringify(frame.body));
        const { references: refs, plan, options } = frames.at(-1);
        assert.deepEqual(refs.map(ref => ref.bytes.toString()), expected);
        assert.deepEqual(refs.map(ref => ref.kind), ['identity', 'object', 'object', 'object']);
        assert.match(plan.keyframe.prompt, /Picture 4 is user image 3/);
        assert.equal(options.sourceCompositeProvider, segment_index ? undefined : 'grok');
    }
    const root = join(resultsDir, job.id);
    await broker.run("UPDATE video_jobs SET status='delivered' WHERE public_id=?", [job.id]);
    assert.equal((await post('/v1/jobs/' + job.id + '/regenerate', {})).status, 200);
    const retry = await lease(job.id);
    assert.deepEqual((await retry('plan')).body.sources, planned.body.sources);
    assert.equal(plans.length, 2);
    assert.equal(downloads.length, 4);
    rmSync(join(root, 'references', '2', 'source.jpg'));
    const missing = await request('plan');
    assert.equal(missing.status, 422);
    assert.match(missing.body.error, /reference image 2/);
    await broker.run("UPDATE video_jobs SET status='failed', completed_at=1 WHERE public_id=?", [job.id]);
    await broker.cleanupFiles();
    assert.equal(existsSync(root), false);
    assert.equal((await broker.get('SELECT source_references_json FROM video_jobs WHERE public_id=?', [job.id])).source_references_json, null);
    assert.equal((await post('/v1/jobs/' + job.id + '/regenerate', {})).status, 409);
});

test('a reply to our X card sends every photo of the post to Oalgo in order', async t => {
    const bot = { id: 'dave' };
    const keys = ['TrailA', 'TrailB', 'TrailC'];
    const photos = keys.map(key => ({ type: 'photo', url: `https://pbs.twimg.com/media/${key}.jpg` }));
    const file = `x-post-0-101${keys.map(key => `.jpg-${key}`).join('')}.png`;
    const card = { ...message(), author: bot, client: { user: bot }, components: [{ type: ComponentType.MediaGallery,
        items: [{ media: { url: `https://cdn.discordapp.com/attachments/1/2/${file}?ex=abc` } }] }] };
    const resolvePost = source => twitterPostFromMessage(source, async endpoint => {
        assert.ok(endpoint.endsWith('/101'));
        return Response.json({ code: 200, status: { text: 'What a line up', media: { all: photos, photos } } });
    });
    const { sources } = await resolveVideoEditRequest('visiting the new signs', message(), card, '', MEXIMUTT,
        async () => assert.fail('photo posts are not clips'),
        (command, reply, edit) => videoSourcesFromMessages(command, reply, edit, resolvePost));
    assert.equal(sources.postText, 'What a line up');
    assert.deepEqual(sources.image.map(image => image.url), photos.map(photo => photo.url));
    const { submit, broker, downloads } = await fixture(t);
    const accepted = await submit({ source_image: { preset: 'meximutt' }, source_image_composite: sources.image });
    assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
    assert.match(formatVideoJob(accepted.body.job), /Combining Meximutt with 3 reference images/);
    assert.deepEqual(downloads.slice(1).map(source => source.url), photos.map(photo => photo.url));
    const row = await broker.get('SELECT * FROM video_jobs WHERE public_id=?', [accepted.body.job.id]);
    assert.deepEqual(broker.recoverySources(row).map(source => source.imageNumber), [undefined, 1, 2, 3]);
});

test('plain fast video uses two uploads with no implicit character or extra portrait', async t => {
    const { submit, lease, frames, plans } = await fixture(t);
    const { job } = (await submit({ model: 'minimaxfast', prompt: VIDEO_IMAGE_ONLY_AUTO_PROMPT, source_image: references.slice(0, 2) })).body;
    assert.match(formatVideoJob(job), /Using 2 reference images/);
    const request = await lease(job.id);
    const { body } = await request('plan');
    assert.deepEqual(body.sources, names(uploads.slice(0, 2)).map(name => asImage(name)));
    assert.deepEqual(plans[0].sources.map(source => source.imageNumber), [1, 2]);
    const result = await request('image', { contract_hash: body.contract_hash, segment_index: 0, aspect_ratio: '16:9' });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.match(frames[0].plan.keyframe.prompt, /Picture 1 is user image 1/);
    assert.deepEqual(frames[0].references.map(reference => reference.imageNumber), [1, 2]);
    assert.deepEqual(frames[0].references.map(reference => reference.kind), ['object', 'object']);
    assert.doesNotMatch(frames[0].plan.keyframe.prompt, /Meximutt/);
});

test('continuity face repair uses every original, even when the first image only supplies a prop', async t => {
    const calls = [];
    const { submit, lease } = await fixture(t, {
        recoveryPlanner: async ({ prompt }) => {
            const result = prepared(prompt);
            result.plan.segments[1].transition = 'continue';
            result.contract_hash = recoveryHash(result.contract);
            return result;
        },
        characterContinuityChecker: async (_plan, _index, anchors) => {
            calls.push(anchors.map(anchor => anchor.imageNumber));
            return { action: 'continue', identity_description: 'The explorer from the third upload.', reason: 'Eyes closed.', restore_face: true };
        },
        continuityRestoreGenerator: async (frame, first, _description, _options, others) => {
            calls.push([frame, first, ...others].map(item => item.bytes.toString()));
            return { bytes: Buffer.from('restored') };
        },
    });
    const { job } = (await submit({ source_image: references })).body;
    const request = await lease(job.id);
    const { body } = await request('plan');
    const result = await request('continuity', { contract_hash: body.contract_hash, segment_index: 1, frame: asImage('frame') });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(calls, [[1, 2, 3], ['frame', ...names(uploads)]]);
    assert.equal(result.body.restored_frame, asImage('restored', 'image/png'));
});

test('Discord video handlers submit three uploads through each command family and both renderers', async t => {
    const { base, broker, resultsDir } = await fixture(t);
    const env = { VIDEO_BROKER_BOT_TOKEN: 'bot', VIDEO_BROKER_URL: base, VIDEO_CONFIG_FILE: join(resultsDir, 'not-used.json') };
    const original = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
    Object.assign(process.env, env);
    t.after(() => {
        for (const [key, value] of Object.entries(original)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    for (const method of ['start', 'refresh', 'watchCancellationControl']) {
        t.mock.method(VideoGenerationService.prototype, method, () => {});
    }
    // Only the local HTTP broker is real. The prompt classifier receives a fixture.
    t.mock.method(globalThis, 'fetch', async () => Response.json({
        candidates: [{ content: { parts: [{ text: '{"sexual":false}' }] } }],
    }));
    const aliases = ['oalgo', 'minimutt', 'meximutt', 'oalgofast', 'argenmutt', 'colombianmutt', 'slug', 'minimax', 'minimaxfast'];
    for (const [index, alias] of aliases.entries()) {
        const statuses = [];
        const split = index % 3 === 0 ? 3 : index % 3 === 1 ? 1 : 0;
        const command = { ...message(uploads.slice(0, split)), id: 'command-' + alias,
            content: '$' + alias + ' ' + prompt, author: { id: 'requester-' + alias },
            channel: { id: 'channel', messages: { fetch: async () => ({ ...message(uploads.slice(split)), author: { id: 'artist', bot: true } }) } },
            client: { user: { id: 'test-bot' }, on() {} }, reference: split < 3 ? { messageId: 'images' } : null,
            reply: async text => {
                statuses.push(text);
                return { id: 'status-' + alias, edit: async update => statuses.push(update.content || update) };
            } };
        const declaration = Commands.find(entry => entry.aliases.includes(alias));
        await declaration.primaryCommand.implementation(command, alias === 'oalgo' ? '--image-provider sunburst ' + prompt : prompt);
        const row = await broker.get('SELECT * FROM video_jobs WHERE command_message_id=?', [command.id]);
        assert.ok(row, alias + ' ' + JSON.stringify(statuses));
        assert.match(statuses[0], /3 reference images/, alias);
        assert.match(statuses.at(-1), /3 reference images/, alias);
        const character = videoCharacterForCommand(row.command_variant);
        const expected = alias.startsWith('minimax') ? [] : [character.id];
        assert.deepEqual(broker.recoverySources(row).map(item => item.data.toString()), [...expected, ...names(uploads)]);
        assert.equal(row.prompt, prompt);
    }
});

test('broker rejects mixed, excessive or broken arrays without retaining a partial job', async t => {
    const { submit, downloads, resultsDir, broker } = await fixture(t);
    for (const images of [[], [references[0]], [...references, references[1]], [references[0], null],
        [references[0], { preset: 'oalgo' }], [references[0], { ...references[1], bytes: VIDEO_SOURCE_IMAGE_MAX_BYTES + 1 }],
        [references[0], { ...references[1], url: 'https://example.com/image.jpg' }],
        [references[0], { clip_url: 'https://cdn.discordapp.com/attachments/1/2/motion.mp4' }]]) {
        for (const body of [{ source_image: images }, { source_image: { preset: 'oalgo' }, source_image_composite: images }]) {
            assert.equal((await submit(body)).status, 400, JSON.stringify(images));
        }
    }
    assert.equal((await submit({ source_image: references, source_image_composite: references })).status, 400);
    assert.equal((await submit({ source_image: references, command_variant: 'oalgo' })).status, 400);
    assert.equal((await submit({ source_image: { preset: 'meximutt' }, source_image_composite: references, command_variant: 'minimax' })).status, 400);
    assert.equal(downloads.length, 0);
    const result = await submit({ source_image: [references[0], { ...references[1], name: 'missing.jpg' }, references[2]] });
    assert.equal(result.status, 400);
    assert.match(result.body.error, /load reference image 2/);
    assert.equal(downloads.length, 2);
    assert.deepEqual(await broker.all('SELECT * FROM video_jobs'), []);
    assert.deepEqual(readdirSync(resultsDir), []);
});

test('edits and legacy jobs compose the full image set before single-input rendering', async t => {
    const { submit, broker, frames } = await fixture(t, {
        recoveryEnabled: false,
        videoEditGrounder: async (_source, target) => ({ action: 'replace', target, clarification: '' }),
        sourceVideoDownloader: async (_source, directory) => {
            mkdirSync(directory, { recursive: true });
            const path = join(directory, 'source-video.mp4');
            writeFileSync(path, 'clip');
            return { path, bytes: 4, duration: 8 };
        },
    });
    for (const [body, inputs] of [
        [{ source_image: references, source_video: { clip_url: 'https://cdn.discordapp.com/attachments/1/2/dance.mp4',
            name: 'dance.mp4', bytes: 123 }, video_edit_target: 'the dancer' }, names(uploads)],
        [{ source_image: { preset: MEXIMUTT.id }, source_image_composite: references }, [MEXIMUTT.id, ...names(uploads)]],
        [{ source_image: references }, names(uploads)],
    ]) {
        const accepted = await submit(body);
        assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
        const row = await broker.get('SELECT * FROM video_jobs WHERE public_id=?', [accepted.body.job.id]);
        assert.equal(readFileSync(row.source_image_path, 'utf8'), 'composed');
        assert.deepEqual(frames.at(-1).references.map(item => item.bytes.toString()), inputs);
        assert.equal(accepted.body.job.source_image_count, 3);
        assert.equal(row.source_image_composition, 'generated');
        if (body.source_video) assert.match(frames.at(-1).plan.keyframe.prompt, /replacement requested/);
    }
});

test('local planning sees a preview of every original in reading order', async t => {
    const colors = ['#ff0000', '#00ff00', '#0000ff', '#444444'];
    let i = 0;
    const { submit, lease } = await fixture(t, {
        recoveryPlanner: async () => { throw new RecoveryLocalPlanRequired('planner_timeout', null, 'offline'); },
        sourceImageDownloader: async (_descriptor, directory) => {
            const canvas = createCanvas(16, 16);
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = colors[i++];
            ctx.fillRect(0, 0, 16, 16);
            const png = canvas.toBuffer('image/png');
            mkdirSync(directory, { recursive: true });
            const path = join(directory, 'source.png');
            writeFileSync(path, png);
            return { path, mimeType: 'image/png', bytes: png.length };
        },
    });
    const { job } = (await submit({ source_image: { preset: 'oalgo' }, source_image_composite: references })).body;
    const request = await lease(job.id);
    const result = await request('plan');
    assert.equal(result.status, 200, result.body.error);
    assert.equal(result.body.local_plan_required, true);
    assert.match(result.body.planner_guidance, /Picture 4 is user image 3/);
    assert.equal(result.body.sources.length, 1);
    const preview = await loadImage(Buffer.from(result.body.sources[0].split(',')[1], 'base64'));
    const ctx = createCanvas(preview.width, preview.height).getContext('2d');
    ctx.drawImage(preview, 0, 0);
    for (const [index, color] of colors.entries()) {
        const expected = Buffer.from(color.slice(1), 'hex');
        const pixel = ctx.getImageData(Math.floor(preview.width * (index % 2 + .5) / 2),
            Math.floor(preview.height * ((index >> 1) + .5) / 2), 1, 1).data;
        assert.ok(expected.every((channel, c) => Math.abs(pixel[c] - channel) < 5), color);
    }
});
