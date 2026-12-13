import assert from 'node:assert/strict';
import test from 'node:test';
import { EmbedBuilder } from 'discord.js';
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
    assert.equal(content.content, `<${fixed}>`);
    assert.equal(content.embeds[0].description, 'Good morning!\n☀️');
    assert.equal(content.embeds[0].footer.text, 'Translated from Chinese');
    assert.doesNotMatch(JSON.stringify(content), /早安/);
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
    assert.equal(result.content, `<${fixed}>`);
    assert.doesNotMatch(result.embeds[0].description, /@everyone|<@123>|\*\*Hello\*\*|https:\/\/x\.com/);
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
    assert.deepEqual(content.content.split('\n'), many.map(({ url }, i) => [0, 2, 3].includes(i) ? `<${url}>` : url));
    assert.equal(content.embeds.length, 3);
    assert.ok(content.embeds.reduce((sum, card) => sum + EmbedBuilder.from(card).length, 0) <= 6000);
    for (const card of content.embeds) {
        assert.ok(card.description.isWellFormed());
        assert.match(card.description, /…$/);
    }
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
    const content = await translatedPreview(links, async () => status(), async () => 'Hello!');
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
    assert.deepEqual(success.events, [fixed, 'suppressed', '❌', {...content, allowedMentions: {parse: []}}, 'suppressed']);
    assert.deepEqual(removed.events, [fixed, 'suppressed', '❌', 'deleted', 'suppressed']);
});

const photo = { type: 'photo', url: 'https://pbs.twimg.com/media/Example.jpg' };
const author = { name: 'Park Watch', screen_name: 'example', avatar_url: 'https://pbs.twimg.com/profile_images/123/avatar.jpg' };
const quote = { type: 'status', id: '123', author: { name: 'Birds', screen_name: 'bird' },
    text: '鳥がいる', lang: 'ja', likes: 0, media: { all: [photo] } };
const preview = (fields, translate = async () => 'Morning!') => translatedPreview(links, async () => status(fields), translate);

test('rich cards retain author, time, counts and multiple photos without the original text', async () => {
    const second = { type: 'photo', url: 'https://pbs.twimg.com/media/two?format=png&name=large' };
    const { content, embeds } = await preview({ author, replies: 3400, reposts: 9300, likes: 133800, views: 4710000,
        created_timestamp: 1700000000, media: { all: [photo, second], photos: [photo, second] } });
    assert.equal(content, `<${fixed}>`);
    assert.equal(embeds.length, 2);
    const card = EmbedBuilder.from(embeds[0]).toJSON();
    assert.deepEqual(card.author, { name: 'Park Watch (@example)', url, icon_url: author.avatar_url });
    assert.equal(card.timestamp, new Date(1700000000000).toISOString());
    assert.match(card.footer.text, /3\.4K.*9\.3K.*133\.8K.*4\.71M.*Translated from Chinese/);
    assert.deepEqual(embeds.map(e => e.image.url), [photo.url, second.url]);
    assert.equal(card.url, url);
    assert.deepEqual(embeds[1], {url, image: {url: second.url}});
    assert.doesNotMatch(JSON.stringify(embeds), /早安/);
});

test('groups two to four photos in order and keeps the quoted gallery separate', async () => {
    const photos = Array.from({length: 4}, (_, index) => ({
        type: 'photo', url: `https://pbs.twimg.com/media/photo${index}.jpg`,
    }));
    for (const count of [2, 3, 4]) {
        const main = photos.slice(0, count);
        const quoted = photos.slice().reverse();
        const { content, embeds } = await preview({ author, media: { all: main },
            quote: { ...quote, media: { all: quoted } } });
        assert.equal(content, `<${fixed}>`);
        const serialized = embeds.map(embed => EmbedBuilder.from(embed).toJSON());
        for (const [group, expected, source] of [
            [serialized.slice(0, count), main, url],
            [serialized.slice(count), quoted, 'https://x.com/bird/status/123'],
        ]) {
            assert.deepEqual(group.map(e => e.image.url), expected.map(photo => photo.url));
            assert.ok(group.every(e => e.url === source));
            assert.ok(group[0].description && group[0].author && group[0].footer);
            assert.ok(group.slice(1).every(e => !e.description && !e.author && !e.footer));
        }
    }
});

test('translates quotes independently with their attribution, original links, counts and photos', async () => {
    const seen = [];
    const { embeds } = await preview({ author, quote }, async text => {
        seen.push(text);
        return text === quote.text ? 'There is a bird' : 'Good morning!';
    });
    assert.deepEqual(seen, ['早安！', quote.text]);
    assert.deepEqual(embeds.map(e => e.description), ['Good morning!', 'There is a bird']);
    assert.match(embeds[1].author.name, /Quoted .*Birds \(@bird\)/);
    assert.equal(embeds[1].author.url, 'https://x.com/bird/status/123');
    assert.equal(embeds[1].image.url, photo.url);
    assert.match(embeds[1].footer.text, /❤️ 0.*Japanese/);
    assert.doesNotMatch(JSON.stringify(embeds), /早安|鳥/);
});

test('English text on either side of a quote is kept verbatim without another AI call', async () => {
    for (const englishParent of [true, false]) {
        const english = { text: 'A rainy day', lang: 'en' };
        const fields = englishParent ? { ...english, quote } : { quote: { ...quote, ...english } };
        const calls = [];
        const { embeds } = await preview(fields, async text => { calls.push(text); return 'Hello'; });
        assert.deepEqual(calls, [englishParent ? quote.text : '早安！']);
        assert.equal(embeds[englishParent ? 0 : 1].description, english.text);
    }
    assert.equal(await preview({quote}, async text => text === quote.text ? '' : 'Hello'), null);
    const removed = await preview({quote: {type:'tombstone'}});
    assert.match(removed.embeds[0].description, /Quoted post unavailable/);
});

test('video and GIF gallery links select the right media and never include arbitrary third-party images', async () => {
    const { content, embeds } = await preview({ author, media: { all: [photo, {type:'video'}] },
        quote: { ...quote, media: { all: [{type:'gif'}] } } });
    assert.equal(content, [`https://g.fxtwitter.com/example/status/${id}/video/2`,
        'https://g.fxtwitter.com/bird/status/123/video/1'].join('\n'));
    assert.equal(embeds[0].image.url, photo.url);
    const malicious = await preview({ author: {...author, avatar_url:'https://bad.test/avatar'},
        media: { all: [{type:'photo', url:'https://bad.test/file'}] } });
    assert.doesNotMatch(JSON.stringify(malicious), /bad\.test/);
    const sensitive = await preview({ possibly_sensitive:true, media:{ all:[photo] } });
    assert.equal(sensitive.embeds[0].image, undefined);
    assert.match(sensitive.content, /g\.fxtwitter\.com/);
    const single = await preview({ author, media: { all: [{type:'video'}] } });
    assert.equal(single.content, fixed.replace('fxtwitter.com', 'g.fxtwitter.com'));
});

test('leaves excess photo sets native instead of exceeding the shared embed limit', async () => {
    const many = tweetLinks([10, 11, 12].map(i => `https://x.com/demo/status/${i}`).join(' '));
    const response = await translatedPreview(many, async endpoint =>
        status({ id: endpoint.split('/').at(-1), media: {all: Array(4).fill(photo)} }), async () => 'Morning!');
    assert.equal(response.embeds.length, 8);
    assert.equal(response.content.split('\n')[2], many[2].url);
});
