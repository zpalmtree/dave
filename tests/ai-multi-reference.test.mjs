import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { Chat, Models } from '@google/genai';
import { Response as MediaResponse } from 'node-fetch';

// Use fixture bytes for the attachment download only. Exercise real Discord handlers,
// SDK message construction, inline encoding, error handling and attachment cleanup.
const hook = registerHooks({
    resolve(specifier, context, next) {
        if (specifier === './PublicMedia.js' && context.parentURL?.endsWith('/AIImageReferences.js')) {
            const module = 'export const fetchPublicMedia = (...args) => fetch(...args); export function discardMediaResponse() {}';
            return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(module) };
        }
        return next(specifier, context);
    },
});
const { Commands } = await import('../dist/CommandDeclarations.js').finally(() => hook.deregister());
const { inlineImageReferences } = await import('../dist/AIImageReferences.js');
const { qwenImageReferencesFromMessages } = await import('../dist/QwenImage.js');

const urls = ['logo.jpg', 'screen.jpg', 'sign.jpg', 'other.jpg'].map(name => 'https://cdn.discordapp.com/attachments/1/2/' + name);
const files = indexes => new Map(indexes.map(i => [i, { url: urls[i], contentType: 'image/jpeg', name: urls[i].split('/').at(-1), size: 64 }]));
const b64 = value => Buffer.from(value).toString('base64');
const media = url => new MediaResponse(String(url), { headers: { 'content-type': 'image/jpeg; charset=binary' } });
const output = b64('fixture image');
const textReply = { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'A sign.' }] };
const inlineUrls = images => images.map(image => Buffer.from(image.data, 'base64').toString());

function fixture(name, extra = false) {
    const replies = [];
    const reference = { content: '', author: { id: 'artist', bot: true }, embeds: [{ image: { url: urls[1] } }],
        attachments: files(extra ? [1, 2, 3] : [1, 2]) };
    const command = { author: { id: 'fixture-' + name }, content: '$' + name + ' Compare the images', embeds: [],
        reference: { messageId: 'reply-' + name }, attachments: files([0]),
        channel: { id: 'channel', messages: { fetch: async () => reference } },
        reply: async payload => {
            replies.push(payload);
            return { id: 'result-' + name, edit: async value => replies.push(value) };
        } };
    const run = async () => Commands.find(c => c.aliases.includes(name)).primaryCommand.implementation(command, 'Compare the images');
    return { run, replies, command, reference };
}

function stubGoogle(t, requests) {
    t.mock.method(Models.prototype, 'generateContentInternal', async params => {
        if (!Array.isArray(params.contents)) return { text: '{"sexual":false}' };
        requests.push(params.contents[0].parts);
        return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: output } }] } }] };
    });
}

test('Gemini chat, generation and captioning retain every image in a bot reply', async t => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async url => media(url));
    stubGoogle(t, requests);
    t.mock.method(Chat.prototype, 'sendMessage', async ({ message }) => {
        requests.push(message);
        return { text: 'A sign.' };
    });
    for (const name of ['gemini', 'gimage', 'caption']) {
        const { run, replies } = fixture(name);
        const before = requests.length;
        await run();
        assert.equal(requests.length, before + 1, name);
        const parts = requests.at(-1);
        assert.deepEqual(inlineUrls(parts.filter(p => p.inlineData).map(p => p.inlineData)), urls.slice(0, 3));
        if (name === 'caption') assert.match(parts[0].text, /Apply the caption once/);
        if (name !== 'gemini') assert.equal(replies.at(-1).files.length, 1, 'One output per composition');
    }
});

test('Claude receives ordered base64 images and never sends a partial set', async t => {
    const requests = [];
    let bad = '';
    t.mock.method(globalThis, 'fetch', async url => url === bad ? new MediaResponse('', { status: 404 }) : media(url));
    t.mock.method(Anthropic.Messages.prototype, 'create', async body => {
        requests.push(structuredClone(body));
        return { content: [{ type: 'text', text: 'A sign.' }], stop_reason: 'end_turn', model: body.model };
    });
    const { run, replies } = fixture('claude');
    await run();
    const images = requests[0].messages.at(-1).content.filter(part => part.type === 'image');
    assert.deepEqual(inlineUrls(images.map(image => image.source)), urls.slice(0, 3));
    assert.ok(images.every(image => image.source.media_type === 'image/jpeg'));
    bad = urls[1];
    await run();
    assert.equal(requests.length, 1);
    assert.match(replies.at(-1), /image 2 of 3/);
});

test('Claude keeps the original image blocks on a follow-up to an illustrated text reply', async t => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async url => media(url));
    t.mock.method(Anthropic.Messages.prototype, 'create', async body => {
        requests.push(structuredClone(body.messages));
        return { content: [{ type: 'text', text: 'A sign.' }], stop_reason: 'end_turn', model: body.model };
    });
    const { run, reference, command } = fixture('claude');
    reference.content = 'Here are two examples.';
    await run();
    command.reference = { messageId: 'result-claude' };
    command.attachments.clear();
    reference.attachments.clear();
    reference.embeds = [];
    reference.content = 'A sign.';
    await run();
    assert.equal(requests[1].length, 3);
    const first = requests[1][0].content;
    assert.deepEqual(inlineUrls(first.filter(part => part.type === 'image').map(part => part.source)), urls.slice(0, 3));
    assert.match(first.at(-1).text, /Here are two examples/);
});

test('inline references report the right position for bad MIME, empty or oversized input', async () => {
    for (const response of [new MediaResponse('x'), new MediaResponse('', { headers: { 'content-type': 'image/png' } }),
        new MediaResponse('x', { headers: { 'content-type': 'image/jpeg', 'content-length': String(21 * 1024 * 1024) } })]) {
        await assert.rejects(inlineImageReferences(urls.slice(0, 3), async url => url === urls[2] ? response : media(url)), /image 3 of 3/);
    }
});

test('OpenAI chat, edit and cutout requests keep every command and bot-reply image', async t => {
    const requests = [];
    stubGoogle(t, []);
    t.mock.method(OpenAI.Responses.prototype, 'create', async body => {
        requests.push(body);
        return { status: 'completed', output: [{ type: 'image_generation_call', result: output }] };
    });
    for (const name of ['chatgpt', 'drunk', 'translate', 'cimage', 'removebg']) {
        const { run } = fixture(name);
        const before = requests.length;
        await run();
        assert.equal(requests.length, before + 1, name);
        const input = requests.at(-1).input.at(-1);
        assert.deepEqual(input.content.filter(p => p.type === 'input_image').map(p => p.image_url), urls.slice(0, 3), name);
    }
});

test('AI commands stop on a missing reply before using any partial set', async t => {
    const unexpected = [];
    t.mock.method(globalThis, 'fetch', async url => { unexpected.push(url); throw new Error('Unexpected provider call'); });
    for (const name of ['chatgpt', 'claude', 'gemini', 'grok', 'cimage', 'gimage', 'removebg', 'caption',
        'grokimage', 'qwenimage', 'qwenedit', 'minimax', 'oalgo', 'slug']) {
        const { run, command, replies } = fixture(name);
        let fetches = 0;
        command.channel.messages.fetch = async () => { fetches++; throw new Error('Missing or inaccessible'); };
        await run();
        assert.equal(fetches, 1, name);
        assert.match(replies.at(-1), /couldn’t read the message you replied to/, name);
    }
    assert.deepEqual(unexpected, []);
});

test('unsupported middle attachments never renumber the remaining images', async () => {
    for (const name of ['chatgpt', 'claude', 'gemini', 'grok', 'cimage', 'gimage', 'removebg', 'caption', 'grokimage']) {
        const { run, reference, replies } = fixture(name);
        reference.attachments.get(1).contentType = 'image/svg+xml';
        reference.attachments.get(1).name = 'logo.svg';
        await run();
        assert.match(replies.at(-1), /Image 2 must be a PNG/, name);
    }
});

test('a cached Gemini reply still contributes its live attachments and is fetched once', async t => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async url => media(url));
    t.mock.method(Chat.prototype, 'sendMessage', async ({ message }) => {
        requests.push(message);
        return { text: 'A sign.' };
    });
    const { command, reference, run } = fixture('gemini');
    command.reference = undefined;
    await run();
    command.reference = { messageId: 'result-gemini' };
    const fetch = t.mock.method(command.channel.messages, 'fetch', async () => reference);
    await run();
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(inlineUrls(requests.at(-1).filter(part => part.inlineData).map(part => part.inlineData)), urls.slice(0, 3));
});

test('Grok sends all three images in one chat or edit call and reports overflow before work', async t => {
    const requests = [];
    stubGoogle(t, []);
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        requests.push(JSON.parse(init.body));
        return Response.json(url.endsWith('/responses') ? { status: 'completed', output: [textReply] } : { data: [{ b64_json: output }] });
    });
    await fixture('grok').run();
    assert.deepEqual(requests[0].input[0].content.filter(p => p.type === 'input_image').map(p => p.image_url), urls.slice(0, 3));
    await fixture('grokimage').run();
    assert.deepEqual(requests[1].images.map(p => p.url), urls.slice(0, 3));
    const overflow = fixture('grokimage', true);
    await overflow.run();
    assert.equal(requests.length, 2);
    assert.match(overflow.replies[0], /up to 3 reference images/);
});

test('Qwen gathers the three distinct uploads in the same order', async () => {
    const { command, reference } = fixture('qwenedit');
    reference.attachments = files([0, 1, 2]);
    const { references } = await qwenImageReferencesFromMessages([command, reference]);
    assert.deepEqual(references.map(image => image.url), urls.slice(0, 3));
});
