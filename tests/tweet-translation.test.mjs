import assert from 'node:assert/strict';
import test from 'node:test';
import { Response } from 'node-fetch';
import { convertTwitterLinks } from '../dist/ConvertTwitterLinks.js';
import { tweetLinks, translatedPreview } from '../dist/TweetTranslation.js';

const id = '2131232003303625013';
const url = `https://x.com/example/status/${id}`;
const fixed = url.replace('x.com', 'fxtwitter.com');
const links = tweetLinks(url);
const status = (fields = {}) => new Response(JSON.stringify({
    code: 200, status: { type: 'status', id, text: '早安！', lang: 'zh', ...fields },
}));

test('converts individual X and Twitter URLs, even on one line, without reposting surrounding text', () => {
    assert.deepEqual(tweetLinks(`<${url}?s=46> @everyone https://twitter.com/two/status/42/photo/1 ${url}`), [
        { url: fixed, id },
        { url: 'https://fxtwitter.com/two/status/42', id: '42' },
    ]);
    assert.deepEqual(tweetLinks(`${fixed} https://x.com.evil.test/user/status/123 https://x.com/one/status/12abc`), []);
    assert.equal(tweetLinks('https://x.com/i/web/status/123')[0].id, '123');
});

test('sends only public post text for translation and preserves the original preview URL', async () => {
    const content = await translatedPreview(links, async (endpoint, options) => {
        assert.equal(endpoint, `https://api.fxtwitter.com/2/status/${id}`);
        assert.equal(options.redirect, 'error');
        assert.ok(options.signal);
        return status({ lang: 'zh-CN', text: '早安！ https://t.co/example' });
    }, async text => {
        assert.equal(text, '早安！');
        return 'Good morning!\n☀️';
    });
    assert.equal(content, `${fixed}\n**Translated from Chinese**\n> Good morning!\n> ☀️`);
});

test('skips English, unknown, empty, unavailable and mismatched posts before calling AI', async () => {
    let calls = 0;
    for (const fields of [{lang:'en'}, {lang:'en-US'}, {lang:'und'}, {lang:null}, {lang:'zxx'},
        {text:'🌻 https://t.co/photo'}, {text:''}, {text:'a'.repeat(4001)}, {type:'tombstone'}, {id:'999'}]) {
        assert.equal(await translatedPreview(links, async () => status(fields), async () => { calls++; }), null);
    }
    assert.equal(calls, 0);
});

test('no edit when lookup or translation fails or the model returns no translation', async () => {
    const fail = async () => { throw new Error('fixture timeout'); };
    assert.equal(await translatedPreview(links, fail, fail), null);
    assert.equal(await translatedPreview(links, async () => new Response('', {status:429}), fail), null);
    assert.equal(await translatedPreview(links, async () => status(), fail), null);
    assert.equal(await translatedPreview(links, async () => status(), async text => text), null);
    assert.equal(await translatedPreview(links, async () => status(), async () => ''), null);
});

test('neutralizes pings, Markdown and extra embeds from the translated text', async () => {
    const result = await translatedPreview(links, async () => status(),
        async () => '**Hello** @everyone <@123> https://x.com/demo/status/42');
    assert.ok(result.startsWith(fixed));
    assert.doesNotMatch(result, /@everyone|<@123>|\*\*Hello\*\*|https:\/\/x\.com/);
});

test('bounds requests and long translations while keeping every link in order', async () => {
    const many = tweetLinks(Array.from({length:6}, (_, i) => `https://x.com/demo/status/10${i}`).join(' '));
    let calls = 0;
    const content = await translatedPreview(many, async endpoint => {
        calls++;
        const id = endpoint.split('/').at(-1);
        return id === '101' ? new Response('', {status:404}) : status({id});
    }, async () => 'Long ' + '🍎'.repeat(2000));
    assert.equal(calls, 4);
    assert.deepEqual(content.split('\n').filter(line => line.startsWith('https:')), many.map(link => link.url));
    assert.equal(content.match(/Translated from/g).length, 3);
    assert.ok(content.length <= 2000 && content.isWellFormed());
    assert.match(content, /…/);
});

function discordFixture(allowed = true) {
    const events = [];
    const sent = {
        react: async emoji => events.push(emoji),
        edit: async payload => events.push(payload),
        delete: async () => events.push('deleted'),
        createReactionCollector: options => {
            sent.options = options;
            return { on: (event, handler) => { sent[event] = handler; } };
        },
    };
    const msg = {
        author: { id: 'author' }, content: url,
        guild: { id: 'guild', members: { me: { permissionsIn: () => ({ has: () => allowed }) } } },
        channel: { id: 'channel', send: async content => { events.push(content); return sent; } },
        suppressEmbeds: async () => events.push('suppressed'),
    };
    return {msg, events, sent};
}

test('posts immediately, edits in place with mentions off, and respects author removal during translation', async () => {
    const success = discordFixture();
    const removed = discordFixture();
    const disabled = discordFixture(false);
    const content = fixed + '\n**Translated from Chinese**\n> Hello!';
    const pending = Promise.withResolvers();
    const work = [success, removed, disabled].map(({msg}) => convertTwitterLinks(msg, () => pending.promise));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(success.events, [fixed, 'suppressed', '❌']);
    assert.deepEqual(disabled.events, []);
    const {filter, time} = removed.sent.options;
    assert.equal(time, 60000);
    assert.equal(filter({emoji:{name:'❌'}}, {id:'other'}), false);
    assert.equal(filter({emoji:{name:'❌'}}, removed.msg.author), true);
    await removed.sent.collect();
    pending.resolve(content);
    await Promise.all(work);
    assert.deepEqual(success.events, [fixed, 'suppressed', '❌', {content,allowedMentions:{parse:[]}}, 'suppressed']);
    assert.deepEqual(removed.events, [fixed, 'suppressed', '❌', 'deleted', 'suppressed']);
});
