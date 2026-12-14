import assert from 'node:assert/strict';
import test from 'node:test';
import { EmbedBuilder, MessageFlags, ComponentType, ContainerComponent, PermissionsBitField } from 'discord.js';
import { Response } from 'node-fetch';
import { convertTwitterLinks } from '../dist/ConvertTwitterLinks.js';
import { tweetLinks, discordTweetPreview, uproarTweetPreview } from '../dist/TweetTranslation.js';

import { twitterPostFromMessage } from '../dist/TwitterVideo.js';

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
    const content = await uproarTweetPreview(links, async (endpoint, options) => {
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
        assert.equal(await uproarTweetPreview(links, async () => status(fields), async () => { calls++; }), null);
    }
    assert.equal(calls, 0);
});

test('legacy preview falls back when lookup or translation fails or the model returns no translation', async () => {
    const fail = async () => { throw new Error('fixture timeout'); };
    assert.equal(await uproarTweetPreview(links, fail, fail), null);
    assert.equal(await uproarTweetPreview(links, async () => new Response('', {status:429}), fail), null);
    assert.equal(await uproarTweetPreview(links, async () => status(), fail), null);
    assert.equal(await uproarTweetPreview(links, async () => status(), async text => text), null);
    assert.equal(await uproarTweetPreview(links, async () => status(), async () => ''), null);
});

test('neutralizes pings, Markdown and extra embeds from the translated text', async () => {
    const result = await uproarTweetPreview(links, async () => status(),
        async () => '**Hello** @everyone <@123> https://x.com/demo/status/42');
    assert.equal(result.content, `<${fixed}>`);
    assert.doesNotMatch(result.embeds[0].description, /@everyone|<@123>|\*\*Hello\*\*|https:\/\/x\.com/);
});

test('bounds requests and long translations while keeping every link in order', async () => {
    const many = tweetLinks(Array.from({length:6}, (_, i) => `https://x.com/demo/status/10${i}`).join(' '));
    let calls = 0;
    const content = await uproarTweetPreview(many, async endpoint => {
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

test('sends one finished Discord card without flashing URLs, then accepts only author removal', async () => {
    const success = discordFixture();
    const removed = discordFixture();
    const disabled = discordFixture(false);
    const content = await discordTweetPreview(links, async () => status(), async () => 'Hello!');
    const pending = Promise.withResolvers();
    const work = [success, removed, disabled].map(({msg}) => convertTwitterLinks(msg, () => pending.promise));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(success.events, []);
    pending.resolve(content);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(disabled.events, []);
    const {filter, time} = removed.sent.options;
    assert.equal(time, 60000);
    assert.equal(filter({emoji:{name:'❌'}}, {id:'other'}), false);
    assert.equal(filter({emoji:{name:'❌'}}, removed.msg.author), true);
    await removed.sent.collect();
    await Promise.all(work);
    assert.deepEqual(success.events, [content, 'suppressed', '❌', 'suppressed']);
    assert.deepEqual(removed.events, [content, 'suppressed', '❌', 'deleted', 'suppressed']);
});

const photo = { type: 'photo', url: 'https://pbs.twimg.com/media/Example.jpg' };
const author = { name: 'Park Watch', screen_name: 'example', avatar_url: 'https://pbs.twimg.com/profile_images/123/avatar.jpg' };
const quote = { type: 'status', id: '123', author: { name: 'Birds', screen_name: 'bird' },
    text: '鳥がいる', lang: 'ja', likes: 0, media: { all: [photo] } };
const preview = (fields, translate = async () => 'Morning!') => uproarTweetPreview(links, async () => status(fields), translate);

test('Uproar cards retain author, time, counts and multiple photos without the original text', async () => {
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

test('Uproar omits invalid profile image URLs', async () => {
    for (const avatar_url of ['https://pbs.twimg.com.evil.test/profile_images/1/a.jpg',
        'https://pbs.twimg.com/profile_images/../media/a.jpg', 'https://pbs.twimg.com/media/a.jpg',
        'http://pbs.twimg.com/profile_images/1/a.jpg']) {
        const { embeds } = await preview({author:{...author, avatar_url}});
        assert.equal(embeds[0].author.icon_url, undefined);
    }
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
    const response = await uproarTweetPreview(many, async endpoint =>
        status({ id: endpoint.split('/').at(-1), media: {all: Array(4).fill(photo)} }), async () => 'Morning!');
    assert.equal(response.embeds.length, 8);
    assert.equal(response.content.split('\n')[2], many[2].url);
});

const mp4 = { type: 'video', url: 'https://video.twimg.com/ext_tw_video/123/vid/main.mp4?tag=17' };
const clip = { type: 'video', url: 'https://video.twimg.com/amplify_video/456/vid/quote.mp4' };
const discord = (fields, translator = async () => 'Hello!') =>
    discordTweetPreview(links, async () => status({author, replies:4, likes:453, ...fields}), translator);

const bird = { ...quote.author, avatar_url: 'https://pbs.twimg.com/profile_images/555/bird_200x200.jpg' };
const byline = `**[Park Watch (@\u2060example)](${url})**`;
const quoteByline = '↳ **[Birds (@\u2060bird)](https://x.com/bird/status/123)**';
const allComponents = components => components.flatMap(c =>
    [c, ...allComponents(c.components ?? []), ...(c.accessory ? [c.accessory] : [])]);

test('Discord hides engagement and timestamps on both sides of the divider while keeping captions and media', async () => {
    for (const [own, attached] of [[[],[clip]], [[mp4],[]], [[mp4],[clip]], [[],[]],
        [[photo,mp4],[clip,photo]], [Array(4).fill(photo),Array(4).fill(photo)]]) {
        const called = [];
        const payload = await discord({lang:'en', text:'This worked last time', created_timestamp:1700000000,
            reposts:42, views:4710000, media:{all:own},
            quote:{...quote,author:bird,created_timestamp:1699990000,lang:'es',text:'Buenos días',media:{all:attached}}}, async value => {
            called.push(value);
            return 'Good morning';
        });
        assert.deepEqual(called,['Buenos días']);
        assert.equal(payload.flags, MessageFlags.IsComponentsV2);
        assert.deepEqual(payload.allowedMentions.parse, []);
        assert.equal(payload.components.length, 1);
        assert.equal(payload.components[0].type, ComponentType.Container);
        assert.equal(payload.content, undefined);
        assert.equal(payload.embeds, undefined);
        assert.doesNotMatch(JSON.stringify(payload), /fxtwitter|Buenos días|profile_images|<t:|💬|🔁|❤️|👁/);
        const parts = payload.components[0].components;
        const divider = parts.findIndex(c => c.type === ComponentType.Separator);
        assert.equal(divider, own.length ? 2 : 1);
        assert.equal(parts[divider].divider, true);
        for (const [group, media, caption] of [
            [parts.slice(0,divider), own, byline + '\nThis worked last time'],
            [parts.slice(divider+1), attached, quoteByline + '\nGood morning'],
        ]) {
            assert.equal(group[0].type, ComponentType.TextDisplay);
            assert.equal(group[0].content, caption);
            assert.equal(group.length, media.length ? 2 : 1);
            if (media.length) {
                assert.equal(group[1].type, ComponentType.MediaGallery);
                assert.deepEqual(group[1].items.map(i => i.media.url), media.map(i => i.url));
            }
        }
    }
});

test('Discord uses the native linked author and icon for standalone text and photos', async () => {
    for (const media of [[], [{...photo, alt_text:'Two trees on the hill'}]]) {
        const result = await discord({author:{...author, name:'公園ニュース'}, media:{all:media}, created_timestamp:1700000000});
        assert.deepEqual(result.allowedMentions.parse, []);
        assert.equal(result.content, undefined);
        assert.equal(result.flags, undefined);
        assert.equal(result.components, undefined);
        assert.equal(result.embeds.length, 1);
        const card = EmbedBuilder.from(result.embeds[0]).toJSON();
        assert.deepEqual(card.author, { name:'公園ニュース (@example)', url, icon_url:author.avatar_url });
        assert.equal(card.url, url);
        assert.equal(card.description, 'Hello!');
        assert.equal(card.footer, undefined);
        assert.equal(card.timestamp, undefined);
        assert.equal(card.thumbnail, undefined);
        assert.deepEqual(card.image, media.length ? {url:photo.url, description:media[0].alt_text} : undefined);
        assert.doesNotMatch(JSON.stringify(card), /fxtwitter|Translated from|早安|💬|🔁|❤️|👁/);
        const post = await twitterPostFromMessage({embeds:result.embeds}, async endpoint => {
            assert.equal(endpoint, 'https://api.fxtwitter.com/2/status/' + id);
            return status({media:{photos:media}});
        });
        assert.equal(post.image?.url, media[0]?.url);
    }
});

test('Discord keeps the linked name when an icon is absent or untrusted', async () => {
    for (const avatar_url of [undefined, 'https://pbs.twimg.com.evil.test/profile_images/1/a.jpg',
        'https://pbs.twimg.com/profile_images/../media/example.jpg', 'https://pbs.twimg.com/media/example.jpg',
        'http://pbs.twimg.com/profile_images/1/a.jpg']) {
        const {embeds} = await discord({author:{...author, avatar_url}});
        assert.equal(embeds[0].author.icon_url, undefined);
        assert.equal(embeds[0].author.name, 'Park Watch (@example)');
        assert.equal(embeds[0].author.url, url);
    }
});

test('Discord keeps the inline gallery for videos, GIFs, spoilers and multiple photos', async () => {
    for (const media of [[mp4], [{...mp4,type:'gif'}], [photo,photo], [photo]]) {
        const spoiler = media.length === 1 && media[0] === photo;
        const result = await discord({media:{all:media}, possibly_sensitive:spoiler});
        assert.equal(result.flags, MessageFlags.IsComponentsV2);
        assert.equal(result.embeds, undefined);
        const [header, gallery] = result.components[0].components;
        assert.equal(header.content, byline + '\nHello!');
        assert.equal(gallery.type, ComponentType.MediaGallery);
        assert.deepEqual(gallery.items.map(item => item.media.url), media.map(item => item.url));
        assert.ok(gallery.items.every(item => item.spoiler === spoiler));
        assert.doesNotMatch(JSON.stringify(result), /profile_images/);
    }
});

test('Discord selects one layout for the batch, keeps all links, and respects the shared embed text budget', async () => {
    const many = tweetLinks([10,11,12,13,14].map(i => 'https://x.com/example/status/' + i).join(' '));
    const batch = (count, last = {}) => discordTweetPreview(many.slice(0,count), async endpoint => {
        const id = endpoint.split('/').at(-1);
        return status({id, author:{...author, name:'🍎'.repeat(150)}, ...(id === '13' ? last : {})});
    }, async () => '@everyone **hi** https://bad.test ' + '🍎'.repeat(2700));
    for (const count of [1,4]) {
        const {embeds} = await batch(count, {media:{all:[photo]}});
        assert.equal(embeds.length,count);
        const text = embeds.map(card => card.author.name + card.description).join('');
        assert.ok(text.length <= 6000 && text.isWellFormed());
        assert.doesNotMatch(text, /@everyone|\*\*hi\*\*|bad\.test/);
        for (const [i, card] of embeds.entries()) {
            assert.equal(card.url, 'https://x.com/example/status/' + (10+i));
            assert.ok(card.author.name.length <= 256 && card.description.length <= 4096);
            EmbedBuilder.from(card).toJSON();
        }
    }
    for (const result of [await batch(4,{quote}), await batch(4,{media:{all:[mp4]}}), await batch(5)]) {
        assert.equal(result.flags, MessageFlags.IsComponentsV2);
        assert.equal(result.embeds, undefined);
        assert.equal(result.components.filter(c => c.type === ComponentType.Container).length, 4);
    }
    assert.match((await batch(5)).components.at(-1).content,/status\/14\)/);
});

test('Discord renders the same card with or without engagement data and publication dates', async () => {
    const metadata = {created_timestamp:1700000000, replies:0, reposts:42, likes:453, views:4710000};
    const absent = {likes:null, replies:null};
    for (const fields of [{}, {lang:'en', text:'See you in 8 hours ❤️'}, {lang:'en', text:'', media:{all:[photo]}}]) {
        assert.deepEqual(await discord({...fields, ...metadata}), await discord({...fields, ...absent}));
    }
    const english = await discord({...metadata, lang:'en', text:'See you in 8 hours ❤️'});
    assert.equal(english.embeds[0].description, 'See you in 8 hours ❤️');
    const translated = await discord(metadata);
    assert.equal(translated.embeds[0].description, 'Hello!');
});

test('Discord translates both captions and renders them exactly like English posts without language labels', async () => {
    const translated = await discord({quote}, async text => text === quote.text ? 'There is a bird.' : 'Good morning!');
    const english = await discord({lang:'en', text:'Good morning!', quote:{...quote, lang:'en', text:'There is a bird.'}});
    assert.deepEqual(translated, english);
    assert.deepEqual(translated.components[0].components.filter(c => c.type === ComponentType.TextDisplay).map(c => c.content),
        [byline + '\nGood morning!', quoteByline + '\nThere is a bird.']);
});

test('Discord keeps unavailable quote notices and omits empty footers', async () => {
    const missing = await discord({lang:'en', text:'Hello!', likes:null, replies:null, quote:{type:'tombstone'}});
    assert.equal(missing.components[0].components.at(-1).content, '-# Quoted post unavailable');
    const translated = await discord({created_timestamp:1700000000, quote:{type:'tombstone'}});
    assert.deepEqual(translated.components[0].components.map(c => c.content), [byline + '\nHello!', '-# Quoted post unavailable']);
    const mediaOnly = await discord({text:'', lang:'en', created_timestamp:1700000000, media:{all:[photo]}});
    assert.equal(mediaOnly.embeds[0].description, undefined);
    assert.equal(mediaOnly.embeds[0].image.url, photo.url);
    assert.equal(mediaOnly.embeds[0].author.icon_url, author.avatar_url);
});

test('Discord keeps English-only and media-only previews, flags spoilers and selects safe MP4 variants', async () => {
    const fields = {lang:'en', text:'', possibly_sensitive:true, media:{all:[photo,
        {type:'gif', formats:[{url:'https://bad.test/malicious.mp4',bitrate:9000},
            {url:clip.url,bitrate:500},{url:mp4.url,bitrate:3000}]}]}};
    const result = await discord(fields, () => assert.fail('English does not require translation'));
    const items = result.components[0].components[1].items;
    assert.deepEqual(items.map(i => i.media.url),[photo.url,mp4.url]);
    assert.ok(items.every(i => i.spoiler));
    assert.equal(await discord({media:{all:[{type:'photo',url:'https://bad.test/file.png'}]}}), null);
    assert.equal(await discord({media:{all:[{type:'video',url:'https://video.twimg.com/file.m3u8'}]}}),null);
    assert.equal(await discord({},async () => ''),null);
    const missing = await discord({quote:{type:'tombstone'}});
    assert.match(JSON.stringify(missing),/Quoted post unavailable/);
});

test('Discord shares the text budget, limits lookups, and keeps failed and excess links accessible', async () => {
    const many = tweetLinks([10,11,12,13,14].map(i => `https://x.com/park/status/${i}`).join(' '));
    let calls = 0;
    const payload = await discordTweetPreview(many, async endpoint => {
        calls++;
        const id = endpoint.split('/').at(-1);
        if (id === '11') return new Response('',{status:404});
        return status({id, author, quote,media:{all:[mp4]}});
    },async () => '@everyone **hey** https://bad.test ' + '🍎'.repeat(3000));
    assert.equal(calls,4);
    const pieces = allComponents(payload.components);
    const text = pieces.map(c => c.content || '').join('');
    assert.ok(pieces.length<=40 && text.length<=4000 && text.isWellFormed());
    assert.doesNotMatch(text, /@everyone|\*\*hey\*\*|bad\.test/);
    assert.match(text,/status\/11\)/);
    assert.match(text,/status\/14\)/);
});

test('four full cards retain translated captions, media and dividers within Discord limits, even with an extra link', async () => {
    for (const count of [4, 5]) {
        const many = tweetLinks(Array.from({length:count}, (_, i) => 'https://x.com/example/status/1' + i).join(' '));
        const result = await discordTweetPreview(many, async endpoint =>
            status({ id:endpoint.split('/').at(-1), author, likes:3, media:{all:[mp4]}, created_timestamp:1700000000,
                quote:{...quote,author:bird,created_timestamp:1699990000} }), async () => '🍎'.repeat(1900));
        const pieces = allComponents(result.components);
        const total = type => pieces.filter(c => c.type === type).length;
        assert.ok(pieces.length <= 40);
        assert.equal(total(ComponentType.Container), 4);
        assert.equal(total(ComponentType.Separator), 4);
        assert.equal(total(ComponentType.MediaGallery), 8);
        assert.equal(total(ComponentType.Thumbnail), 0);
        assert.equal(total(ComponentType.Section), 0);
        const text = pieces.map(c => c.content || '').join('');
        assert.doesNotMatch(text, /Translated from|<t:|💬|🔁|❤️|👁/);
        assert.equal(pieces.filter(c => c.content?.includes('🍎')).length, 8);
        assert.ok(text.length <= 4000 && text.isWellFormed());
        if (count === 5) assert.match(text, /status\/14\)/);
    }
});

test('replies resolve the media owner from current cards and previously sent cards with avatars', async () => {
    for (const own of [true,false]) for (const previous of [false,true]) {
        const payload = await discord({media:{all:own?[mp4]:[]},quote:{...quote,author:bird,media:{all:[clip]}}});
        if (previous) {
            const parts = payload.components[0].components;
            const divider = parts.findIndex(c => c.type === ComponentType.Separator);
            for (const [i, user] of [[0, author], [divider + 1, bird]]) {
                parts[i] = {type:ComponentType.Section, components:[parts[i]],
                    accessory:{type:ComponentType.Thumbnail, media:{url:user.avatar_url}}};
            }
        }
        const message = {author:{id:'bot'}, client:{user:{id:'bot'}},
            components:payload.components.map(c=>new ContainerComponent(c))};
        const expected = own ? id : quote.id;
        const post = await twitterPostFromMessage(message,async endpoint=>{
            assert.equal(endpoint,`https://api.fxtwitter.com/2/status/${expected}`);
            return status({id:expected,media:{videos:[own?mp4:clip]}});
        });
        assert.equal(post.clip.clip_url,own?mp4.url:clip.url);
        assert.equal(await twitterPostFromMessage({...message,author:{id:'other'}},async()=>assert.fail()),null);
    }
});

test('Discord keeps the component layout when the channel lacks Embed Links permission', async () => {
    const {msg, events} = discordFixture();
    msg.guild.members.me.permissionsIn = () => new PermissionsBitField(PermissionsBitField.Flags.SendMessages);
    await convertTwitterLinks(msg, (links, allowEmbeds) => discordTweetPreview(links, async () => status({author}),
        async () => 'Hello!', allowEmbeds));
    assert.equal(events[0].flags, MessageFlags.IsComponentsV2);
    assert.equal(events[0].components[0].components[0].content, byline + '\nHello!');
    assert.equal(events[0].embeds, undefined);
});

test('failed lookups and rejected Discord embed or component payloads keep the regular preview', async () => {
    const lookup = discordFixture();
    await Promise.all([convertTwitterLinks(lookup.msg, async () => null), ...[{}, {quote}].map(async fields => {
        const invalid = discordFixture();
        const send = invalid.msg.channel.send;
        invalid.msg.channel.send = async payload => {
            if (payload.embeds || payload.flags) throw Object.assign(new Error('Rejected'), {code:50035});
            return send(payload);
        };
        await convertTwitterLinks(invalid.msg, async () => discord(fields));
        assert.equal(invalid.events[0],fixed);
    })]);
    assert.equal(lookup.events[0],fixed);
});
