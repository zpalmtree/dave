import assert from 'node:assert/strict';
import test from 'node:test';
import { EmbedBuilder, MessageFlags, ComponentType, ContainerComponent, PermissionsBitField } from 'discord.js';
import { Response } from 'node-fetch';
import { createCanvas, loadImage } from 'canvas';
import { AI_MODELS } from '../dist/AIModels.js';
import { convertTwitterLinks } from '../dist/ConvertTwitterLinks.js';
import { tweetLinks, discordTweetPreview, uproarTweetPreview, visualRows } from '../dist/TweetTranslation.js';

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
    assert.deepEqual(tweetLinks('https://x.com/example/article/456 https://x.com/i/article/789 https://x.com/i/web/article/790'), [
        { url: 'https://fxtwitter.com/example/status/456', id: '456' },
    ]);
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

test('temporary Gemini failures are retried, ending on the lighter model', async () => {
    const apiError = status => Object.assign(new Error('fixture'), {name:'ApiError', status});
    const run = async errors => {
        const models = [];
        const result = await uproarTweetPreview(links, async () => status(), async (text, model) => {
            models.push(model);
            if (errors.length >= models.length) throw errors[models.length - 1];
            return 'Good morning!';
        });
        return { models, text: result?.embeds[0].description };
    };
    const [flash, lite] = [AI_MODELS.geminiTranslation, AI_MODELS.geminiPromptClassifier];
    const [once, twice, always, rejected, timeout] = await Promise.all([
        run([apiError(503)]), run([apiError(429), apiError(500)]),
        run([apiError(503), apiError(503), apiError(503)]), run([apiError(400)]), run([new Error('timeout')]),
    ]);
    assert.deepEqual(once, {models:[flash, flash], text:'Good morning!'});
    assert.deepEqual(twice, {models:[flash, flash, lite], text:'Good morning!'});
    assert.deepEqual(always, {models:[flash, flash, lite], text:undefined});
    assert.deepEqual(rejected, {models:[flash], text:undefined});
    assert.deepEqual(timeout, {models:[flash], text:undefined});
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
        suppressEmbeds: async hide => events.push(hide ? 'suppressed' : 'restored'),
    };
    return {msg, events, sent};
}

test('only explicit upload rejections retry the same preview with its original media URLs', async () => {
    const video = {type:'video',url:'https://video.twimg.com/ext_tw_video/128/vid/flower.mp4'};
    const card = await discordTweetPreview(links, async () => status({lang:'en',text:'Bloom',
        author:{name:'Flowers',screen_name:'flowers'},media:{all:[video]}}), undefined, true, {theme:'dark'});
    for (const error of [{status:413}, {code:40005}, {code:50035}, {code:'ETIMEDOUT'}]) {
        const {msg, events, sent} = discordFixture();
        msg.flags = {has: () => true};
        msg.channel.send = async payload => {
            events.push(payload);
            if (events.length === 1) throw error;
            return sent;
        };
        await convertTwitterLinks(msg, async () => card, async () =>
            new Response(Buffer.from('clip'), {headers:{'content-type':'video/mp4'}}));
        assert.equal(events[0].files.length, card.files.length + 1);
        assert.equal(events.length, error.code === 'ETIMEDOUT' ? 1 : 2);
        if (events.length === 2) {
            assert.equal(events[1], card);
            assert.equal(card.components[0].components.at(-1).items[0].media.url, video.url);
        }
    }
});

test('hides the original during lookup, sends one finished card and accepts a manual ❌ only from the sender', async () => {
    const success = discordFixture();
    const removed = discordFixture();
    const disabled = discordFixture(false);
    const content = await discordTweetPreview(links, async () => status(), async () => 'Hello!');
    const pending = Promise.withResolvers();
    const work = [success, removed, disabled].map(({msg}) => convertTwitterLinks(msg, () => pending.promise));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(success.events, ['suppressed']);
    pending.resolve(content);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(disabled.events, []);
    const {filter, time} = removed.sent.options;
    assert.equal(time, 60000);
    assert.equal(filter({emoji:{name:'👍'}}, removed.msg.author), false);
    assert.equal(filter({emoji:{name:'❌'}}, {id:'other'}), false);
    assert.equal(filter({emoji:{name:'❌'}}, removed.msg.author), true);
    await removed.sent.collect();
    await Promise.all(work);
    assert.deepEqual(success.events, ['suppressed', content, 'suppressed']);
    assert.deepEqual(removed.events, ['suppressed', content, 'deleted', 'suppressed']);
});

test('a failed card and fallback restore the original even if the first edit finishes late', async () => {
    const {msg, events} = discordFixture();
    const edit = Promise.withResolvers();
    msg.suppressEmbeds = async hide => {
        events.push(hide ? 'hiding' : 'restored');
        if (hide) await edit.promise;
    };
    msg.channel.send = async payload => {
        events.push(payload);
        throw Object.assign(new Error('Rejected'), {code:50035});
    };
    const work = convertTwitterLinks(msg, async () => {
        events.push('lookup');
        return {content:'card'};
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, ['hiding', 'lookup', {content:'card'}, fixed]);
    edit.resolve();
    await work;
    assert.deepEqual(events, ['hiding', 'lookup', {content:'card'}, fixed, 'restored']);
});

test('leaves an existing suppression alone and never restores a failed edit', async () => {
    const hidden = discordFixture();
    hidden.msg.flags = {has: flag => flag === MessageFlags.SuppressEmbeds};
    const denied = discordFixture();
    denied.msg.suppressEmbeds = async hide => {
        denied.events.push(hide);
        throw new Error('No permission');
    };
    for (const {msg,events} of [hidden,denied]) {
        msg.channel.send = async payload => {
            events.push(payload);
            throw new Error('Could not send');
        };
        await convertTwitterLinks(msg, async () => null);
    }
    assert.deepEqual(hidden.events, [fixed]);
    assert.deepEqual(denied.events, [true, fixed]);
});

test('retries a failed early suppression after successful delivery', async () => {
    const {msg,events} = discordFixture();
    msg.suppressEmbeds = async hide => {
        events.push(hide);
        if (events.length === 1) throw new Error('Temporary error');
    };
    await convertTwitterLinks(msg, async () => null);
    assert.deepEqual(events, [true, fixed, true]);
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
const quoteUrl = 'https://x.com/bird/status/123';
const quoteByline = `>>> **[Quoting](${quoteUrl}) Birds ([@\u2060bird](https://x.com/bird))**`;
const allComponents = components => components.flatMap(c =>
    [c, ...allComponents(c.components ?? []), ...(c.accessory ? [c.accessory] : [])]);

test('Discord keeps emoji out of masked links on video cards and replies still resolve the post', async () => {
    for (const name of ['Park Watch 🏳️‍⚧️', '🇯🇵 山の便り', 'Trail 1️⃣', '🧑🏽‍🚀', '🌷']) {
        const result = await discord({author:{...author, name}, lang:'und', text:'', media:{all:[mp4]}});
        const [heading, gallery] = result.components[0].components;
        assert.equal(heading.content, `**${name} [(@\u2060example)](${url})**`);
        assert.equal(gallery.items[0].media.url, mp4.url);
        const message = {author:{id:'bot'}, client:{user:{id:'bot'}},
            components:result.components.map(c => new ContainerComponent(c))};
        const source = await twitterPostFromMessage(message, async endpoint => {
            assert.equal(endpoint, 'https://api.fxtwitter.com/2/status/' + id);
            return status({media:{videos:[mp4]}});
        });
        assert.equal(source.clip.clip_url, mp4.url);
    }
});

test('Emoji bylines preserve native authors, quote links, and the fallback for missing handles', async () => {
    const decorated = {...author, name:'Park 🐦 Watch'};
    const native = await discord({author:decorated, media:{all:[photo]}});
    assert.deepEqual(native.embeds[0].author, {name:'Park 🐦 Watch (@example)', url, icon_url:author.avatar_url});
    const payload = await discord({author:{...author, name:'Trail 101'}, media:{all:[mp4]},
        quote:{...quote, author:{...bird, name:'Birds 🐦'}}});
    const [heading, , quoted] = payload.components[0].components;
    assert.equal(heading.content, byline.replace('Park Watch', 'Trail 101') + '\nHello!');
    assert.equal(quoted.content, quoteByline.replace('Birds', 'Birds 🐦') + '\n\nHello!');
    const missing = await discord({author:{name:'[Park] 🏳️‍⚧️\n@everyone https://bad.test/'}, media:{all:[mp4]}});
    assert.equal(missing.components[0].components[0].content,
        `**Park 🏳️‍⚧️ @\u2060everyone [X post](https://x.com/i/status/${id})**\nHello!`);
    assert.deepEqual(missing.allowedMentions.parse, []);
});

test('Discord renders indented quotes with separate inline galleries and no stats or divider', async () => {
    for (const [own, attached] of [[[],[clip]], [[mp4],[]], [[mp4],[clip]], [[photo],[photo]],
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
        const quotedStart = own.length ? 2 : 1;
        assert.ok(parts.every(c => c.type !== ComponentType.Separator));
        for (const [group, media, caption] of [
            [parts.slice(0,quotedStart), own, byline + '\nThis worked last time'],
            [parts.slice(quotedStart), attached, quoteByline + '\n\nGood morning'],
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

test('Discord puts the quoting author’s photo above the quote and resolves replies to that author', async () => {
    const image = {...photo, alt_text:'A robin'};
    const payload = await discord({lang:'en', text:'Look!', media:{all:[image]},
        quote:{...quote, author:bird, media:{}}}, async () => 'Spring is here.');
    assert.equal(payload.flags, MessageFlags.IsComponentsV2);
    const [main, gallery, quoted] = payload.components[0].components;
    assert.equal(main.content, byline + '\nLook!');
    assert.equal(gallery.type, ComponentType.MediaGallery);
    assert.equal(gallery.items[0].media.url, photo.url);
    assert.equal(gallery.items[0].description, image.alt_text);
    assert.equal(quoted.content, quoteByline + '\n\nSpring is here.');

    const message = {author:{id:'bot'}, client:{user:{id:'bot'}},
        components:payload.components.map(c => new ContainerComponent(c))};
    const resolved = await twitterPostFromMessage(message, async endpoint => {
        assert.equal(endpoint, 'https://api.fxtwitter.com/2/status/' + id);
        return status({media:{photos:[image]}});
    });
    assert.equal(resolved.image.url, photo.url);
});

test('Discord keeps a text or single-photo quote in the embed when the quoting author has no media', async () => {
    const image = {...photo, alt_text:'A robin'};
    for (const attached of [[], [image]]) {
        const payload = await discord({lang:'en', text:'Look!',
            quote:{...quote, author:bird, media:{all:attached}}}, async () => 'A robin!\nSpring is here.');
        assert.equal(payload.embeds.length, 1);
        assert.equal(payload.components, undefined);
        const card = EmbedBuilder.from(payload.embeds[0]).toJSON();
        assert.deepEqual(card.author, {name:'Park Watch (@example)', url, icon_url:author.avatar_url});
        assert.equal(card.description, 'Look!\n\n' + quoteByline + '\n\nA robin!\nSpring is here.');
        assert.equal(card.url, attached.length ? quoteUrl : url);
        assert.doesNotMatch(JSON.stringify(card), /bird_200x200|Translated from|<t:|↳|💬|🔁|❤️|👁/);
        if (!attached.length) {
            assert.equal(card.image, undefined);
            continue;
        }
        assert.deepEqual(card.image,{url:photo.url, description:'A robin'});
        const resolved = await twitterPostFromMessage({embeds:[card]}, async endpoint => {
            assert.equal(endpoint, 'https://api.fxtwitter.com/2/status/' + quote.id);
            return status({id:quote.id,media:{photos:[image]}});
        });
        assert.equal(resolved.image.url, photo.url);
    }
});

test('Discord handles empty captions, missing author data and spoiler photos in quotes', async () => {
    const empty = {lang:'en', text:''};
    const mediaOnly = await discord({...empty,quote:{...quote,...empty}});
    assert.equal(mediaOnly.embeds[0].description, quoteByline);
    const anonymous = await discord({...empty,quote:{...quote,author:undefined}});
    assert.equal(anonymous.embeds[0].description, '>>> **[Quoting](https://x.com/i/status/123) X post**\n\nHello!');
    const hidden = await discord({...empty,quote:{...quote,possibly_sensitive:true}});
    const parts = hidden.components[0].components;
    assert.equal(parts[1].content, quoteByline + '\n\nHello!');
    assert.equal(parts[2].items[0].spoiler, true);
});

test('two links quoting the same photo retain both cards even though Discord deduplicates embed URLs', async () => {
    const pair = tweetLinks('https://x.com/example/status/10 https://x.com/example/status/11');
    const payload = await discordTweetPreview(pair, async endpoint =>
        status({id:endpoint.split('/').at(-1), author, quote}), async () => 'Hello!');
    assert.equal(payload.flags, MessageFlags.IsComponentsV2);
    assert.equal(payload.components.length, 2);
    for (const [i, card] of payload.components.entries()) {
        const [main, quoted, gallery] = card.components;
        assert.ok(main.content.includes('https://x.com/example/status/' + (10+i)));
        assert.equal(quoted.content, quoteByline + '\n\nHello!');
        assert.equal(gallery.items[0].media.url, photo.url);
    }
});

test('long captions keep both links and the complete quoted attribution within Discord’s limits', async () => {
    const inputs = tweetLinks([10,11,12,13].map(i => 'https://x.com/example/status/' + i).join(' '));
    for (const count of [1,4]) {
        const result = await discordTweetPreview(inputs.slice(0,count), async endpoint => status({
            id:endpoint.split('/').at(-1), lang:'en', author, text:'🍎'.repeat(2500),
            quote:{...quote, lang:'en', text:'🐦'.repeat(2500), media:{}},
        }));
        const {embeds} = result;
        assert.equal(embeds.length, count);
        assert.ok(embeds.reduce((sum,e) => sum + e.description.length + e.author.name.length,0) <= 6000);
        for (const card of embeds) {
            const [before, after] = card.description.split('\n\n' + quoteByline + '\n\n');
            assert.match(before, /^🍎+…$/u);
            assert.match(after, /^🐦+…$/u);
            assert.ok(card.description.isWellFormed() && card.description.length <= 4096);
            EmbedBuilder.from(card).toJSON();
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

test('Discord keeps the inline gallery for videos, unrecognized GIF paths, spoilers and multiple photos', async () => {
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

const gif = {type:'gif', url:'https://video.twimg.com/tweet_video/HZd-HA7XYAANOUT.mp4?tag=1',
    duration:0, alt_text:'A reaction'};
const loopUrl = 'https://gif.fxtwitter.com/tweet_video/HZd-HA7XYAANOUT.webp';

test('Discord keeps the small avatar and loops a standalone or quoted GIF', async () => {
    const media = {all:[gif]};
    for (const [fields, expected] of [
        [{media}, id],
        [{quote:{...quote, media}}, quote.id],
    ]) {
        const result = await discord(fields);
        const card = EmbedBuilder.from(result.embeds[0]).toJSON();
        assert.deepEqual(card.author, {name:'Park Watch (@example)', url, icon_url:author.avatar_url});
        assert.deepEqual(card.image, {url:loopUrl, description:gif.alt_text});
        assert.equal(card.url, expected === id ? url : quoteUrl);
        if (fields.quote) assert.ok(card.description.includes(quoteByline));
        const source = await twitterPostFromMessage({embeds:[card]}, async endpoint => {
            assert.equal(endpoint, 'https://api.fxtwitter.com/2/status/' + expected);
            return status({id:expected, media:{videos:[gif]}});
        });
        assert.equal(source.clip.clip_url, gif.url);
    }
    const hidden = await discord({media, possibly_sensitive:true});
    const item = hidden.components[0].components[1].items[0];
    assert.equal(item.media.url, loopUrl);
    assert.equal(item.spoiler, true);
});

test('Discord loops GIFs above quoted text or photos and keeps the original MP4 available to replies', async () => {
    const fields = {lang:'und', text:'', media:{all:[gif]}};
    const result = await discord({...fields, quote:{...quote, media:{}}});
    const [heading, gallery, quoted] = result.components[0].components;
    assert.equal(heading.content, byline);
    assert.equal(gallery.type, ComponentType.MediaGallery);
    assert.equal(gallery.items[0].media.url, loopUrl);
    assert.equal(gallery.items[0].description, gif.alt_text);
    assert.equal(gallery.items[0].spoiler, false);
    assert.ok(quoted.content.startsWith(quoteByline));
    const withPhoto = await discord({...fields, quote});
    assert.deepEqual(withPhoto.components[0].components.slice(0,3), [heading, gallery, quoted]);
    assert.equal(withPhoto.components[0].components[3].items[0].media.url, photo.url);
    const message = {author:{id:'bot'}, client:{user:{id:'bot'}},
        components:result.components.map(c => new ContainerComponent(c))};
    const source = await twitterPostFromMessage(message, async endpoint => {
        assert.equal(endpoint, 'https://api.fxtwitter.com/2/status/' + id);
        return status({media:{videos:[gif]}});
    });
    assert.equal(source.clip.clip_url, gif.url);
});

test('Discord loops quoted GIF variants in place and leaves ordinary videos playable', async () => {
    const gif = {type:'gif', formats:[
        {url:'https://video.twimg.com.evil.test/tweet_video/wrong.mp4', bitrate:9000},
        {url:'https://video.twimg.com/tweet_video/a_b-1.mp4?tag=2#fragment', bitrate:0},
    ]};
    const result = await discord({quote:{...quote, possibly_sensitive:true, media:{all:[mp4, gif, photo, clip]}}});
    const items = result.components[0].components[2].items;
    assert.deepEqual(items.map(i => i.media.url),
        [mp4.url, 'https://gif.fxtwitter.com/tweet_video/a_b-1.webp', photo.url, clip.url]);
    assert.ok(items.every(i => i.spoiler));
    assert.equal(await discord({media:{all:[{type:'gif', url:gif.formats[0].url}]}}), null);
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
    const quotedBatch = await batch(4,{quote});
    assert.ok(quotedBatch.embeds[3].description.includes(quoteByline));
    assert.ok(quotedBatch.embeds[3].description.endsWith('…'));
    for (const result of [await batch(4,{media:{all:[mp4]}}), await batch(5)]) {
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
    assert.equal(translated.embeds[0].description, 'Good morning!\n\n' + quoteByline + '\n\nThere is a bird.');
});

test('Discord keeps unavailable quote notices and omits empty footers', async () => {
    const missing = await discord({lang:'en', text:'Hello!', likes:null, replies:null, quote:{type:'tombstone'}});
    assert.equal(missing.embeds[0].description, 'Hello!\n\n>>> *Quoted post unavailable*');
    const translated = await discord({created_timestamp:1700000000, quote:{type:'tombstone'}});
    assert.equal(translated.embeds[0].description, missing.embeds[0].description);
    for (const item of [mp4, photo]) {
        const result = await discord({media:{all:[item]},quote:{type:'tombstone'}});
        const [, gallery, notice] = result.components[0].components;
        assert.equal(gallery.items[0].media.url, item.url);
        assert.equal(notice.content, '>>> *Quoted post unavailable*');
    }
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

test('four full cards retain translated captions, media and block quotes within Discord limits, even with an extra link', async () => {
    for (const count of [4, 5]) {
        const many = tweetLinks(Array.from({length:count}, (_, i) => 'https://x.com/example/status/1' + i).join(' '));
        const result = await discordTweetPreview(many, async endpoint =>
            status({ id:endpoint.split('/').at(-1), author, likes:3, media:{all:[mp4]}, created_timestamp:1700000000,
                quote:{...quote,author:bird,created_timestamp:1699990000} }), async () => '🍎'.repeat(1900));
        const pieces = allComponents(result.components);
        const total = type => pieces.filter(c => c.type === type).length;
        assert.ok(pieces.length <= 40);
        assert.equal(total(ComponentType.Container), 4);
        assert.equal(total(ComponentType.Separator), 0);
        assert.equal(pieces.filter(c => c.content?.startsWith(quoteByline)).length, 4);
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

test('replies resolve the media owner from block quotes, older divided cards and cards with thumbnails', async () => {
    for (const own of [true,false]) for (const previous of [null,'divider','thumbnail']) {
        const payload = await discord({media:{all:own?[mp4]:[]},quote:{...quote,author:bird,media:{all:[clip]}}});
        if (previous) {
            const parts = payload.components[0].components;
            const divider = own ? 2 : 1;
            parts[divider].content = `↳ **[Birds (@\u2060bird)](${quoteUrl})**\nHello!`;
            parts.splice(divider, 0, {type:ComponentType.Separator,divider:true});
            if (previous === 'thumbnail') {
                for (const [i, user] of [[0, author], [divider + 1, bird]]) {
                    parts[i] = {type:ComponentType.Section, components:[parts[i]],
                        accessory:{type:ComponentType.Thumbnail, media:{url:user.avatar_url}}};
                }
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

test('Discord servers receive rendered X captions wherever the bot can attach files', async () => {
    const { SendMessages, EmbedLinks, AttachFiles } = PermissionsBitField.Flags;
    const trial = '483470443001413673';
    const full = [SendMessages, EmbedLinks, AttachFiles];
    const image = await loadImage(createCanvas(32, 16).toBuffer('image/png'));
    await Promise.all([
        { guild: trial, permissions: full, enabled: true },
        { guild: trial, permissions: [SendMessages, AttachFiles], enabled: true },
        { guild: trial, permissions: [SendMessages, EmbedLinks], enabled: false },
        { guild: '483470443001413674', permissions: full, enabled: true },
        { guild: trial, permissions: full, platform: 'uproar', enabled: false },
    ].map(async ({ guild, permissions, platform, enabled }) => {
        const { msg, events } = discordFixture();
        msg.guild.id = guild;
        if (platform) msg.platform = platform;
        msg.guild.members.me.permissionsIn = () => new PermissionsBitField(permissions);
        await convertTwitterLinks(msg, (links, allowEmbeds, captions) => discordTweetPreview(links,
            async () => status({ lang: 'en', text: 'Sunrise', media: { all: [photo] },
                quote: { ...quote, lang: 'en', text: 'Where?', media: {} } }),
            undefined, allowEmbeds, captions && { ...captions, photo: async () => image }));
        assert.equal(events.includes('❌'), platform === 'uproar');
        const payload = events[0];
        assert.equal(payload.flags, MessageFlags.IsComponentsV2);
        const card = payload.components[0];
        if (enabled) {
            assert.deepEqual(payload.components.map(c=>c.type), [ComponentType.MediaGallery]);
            assert.equal(payload.files.length, 1);
            assert.equal(payload.files[0].description, null);
            assert.equal(payload.components[0].items[0].description, undefined);
            assert.equal(payload.components[0].items[0].media.url, 'attachment://' + payload.files[0].name);
            assert.doesNotMatch(JSON.stringify(payload.components), /View post|Open image|View quote/);
        } else {
            assert.equal(payload.files, undefined);
            assert.equal(card.components[0].type, ComponentType.TextDisplay);
            assert.equal(card.components[1].items[0].media.url, photo.url);
        }
    }));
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
    await Promise.all([convertTwitterLinks(lookup.msg, async () => null), ...[{}, {quote, media:{all:[mp4]}}].map(async fields => {
        const invalid = discordFixture();
        const send = invalid.msg.channel.send;
        invalid.msg.channel.send = async payload => {
            if (payload.embeds || payload.flags) throw Object.assign(new Error('Rejected'), {code:50035});
            return send(payload);
        };
        await convertTwitterLinks(invalid.msg, async () => discord(fields));
        assert.deepEqual(invalid.events,['suppressed', fixed, 'suppressed']);
    })]);
    assert.deepEqual(lookup.events,['suppressed', fixed, 'suppressed']);
});

const cover = { media_info: { __typename: 'ApiImage', original_img_url: 'https://pbs.twimg.com/media/ArticleCover.jpg' } };
const article = {
    title: 'How We Rebuilt the Ridge Trail',
    preview_text: 'After winter storms washed out three footbridges, volunteers spent two weekends clearing fallen timber and resetting the stone steps along the creek.',
    cover_media: cover,
    content: { blocks: [
        { type: 'unstyled', text: 'After winter storms washed out three footbridges, volunteers spent two weekends clearing fallen timber and resetting the stone steps along the creek.' },
        { type: 'atomic', text: ' ' },
        { type: 'unstyled', text: 'The upper overlook reopened this morning with new trail markers and fresh gravel.' },
    ] },
};

test('Discord renders X articles with title, excerpt and cover image instead of a blank embed', async () => {
    const result = await discord({ lang: null, text: 'https://x.com/i/article/999999', media: {}, article });
    assert.equal(result.embeds.length, 1);
    assert.equal(result.components, undefined);
    const card = EmbedBuilder.from(result.embeds[0]).toJSON();
    assert.deepEqual(card.author, { name: 'Park Watch (@example)', url, icon_url: author.avatar_url });
    assert.equal(card.title, article.title);
    assert.equal(card.url, url);
    assert.equal(card.description, article.content.blocks[0].text + '\n\n' + article.content.blocks[2].text);
    assert.equal(card.image.url, cover.media_info.original_img_url);
});

test('Discord truncates long X article bodies cleanly, falls back to preview_text, and ignores untrusted covers', async () => {
    const first = 'A'.repeat(700) + '.';
    const second = 'B'.repeat(1400) + '.';
    const longArticle = await discord({
        lang: null, text: 'https://x.com/i/article/1', media: {},
        article: {
            title: 'Long Field Report',
            cover_media: { media_info: { __typename: 'ApiImage', original_img_url: 'https://bad.test/cover.jpg' } },
            content: { blocks: [{ type: 'unstyled', text: first }, { type: 'unstyled', text: second }] },
        },
    });
    assert.equal(longArticle.embeds[0].title, 'Long Field Report');
    assert.ok(longArticle.embeds[0].description.startsWith(first + '\n\nBBBB'));
    assert.match(longArticle.embeds[0].description, /…$/);
    assert.ok(visualRows(longArticle.embeds[0].description) <= 27);
    assert.ok(longArticle.embeds[0].description.length <= 1800);
    assert.equal(longArticle.embeds[0].image, undefined);

    const previewOnly = await discord({
        lang: null, text: 'https://x.com/i/article/2', media: {},
        article: {
            title: 'Preview Only',
            preview_text: 'There is a long opening sentence that X cuts off mid-phrase without punctuation so we make sure it ends cleanly when the full content blocks are missing from the response payload in the API',
        },
    });
    assert.equal(previewOnly.embeds[0].title, 'Preview Only');
    assert.match(previewOnly.embeds[0].description, /in the API…$/);
});

test('Discord renders quoted X articles, cover videos, spoilers, and Components V2 layouts cleanly', async () => {
    const quotedArticle = { ...quote, lang: null, text: 'https://x.com/i/article/555', media: {}, article };
    const embedResult = await discord({ lang: 'en', text: 'Good weekend read.', media: {}, quote: quotedArticle });
    const card = EmbedBuilder.from(embedResult.embeds[0]).toJSON();
    assert.equal(card.title, undefined);
    assert.equal(card.url, quoteUrl);
    assert.equal(card.image.url, cover.media_info.original_img_url);
    assert.match(card.description, /^Good weekend read\.\n\n>>> \*\*\[Quoting\]/);
    assert.ok(card.description.includes(`\n\n**${article.title}**\n\n${article.content.blocks[0].text}`));

    // An article without cover media quoting a photo keeps embed.url on the photo owner without mislinking embed.title.
    const textArticleWithQuotedPhoto = await discord({
        lang: null, text: '', media: {},
        article: { title: 'Trail Notes *2026*', preview_text: 'Short summary.' },
        quote: { ...quote, lang: 'en', text: 'Sunny ridge.' },
    });
    assert.equal(textArticleWithQuotedPhoto.embeds[0].title, undefined);
    assert.equal(textArticleWithQuotedPhoto.embeds[0].url, quoteUrl);
    assert.ok(textArticleWithQuotedPhoto.embeds[0].description.startsWith('**Trail Notes \\*2026\\***\n\nShort summary.\n\n' + quoteByline));

    // Cover videos and no-embeds channels render the bold title inside Components V2.
    const videoCover = {
        media_info: {
            __typename: 'ApiVideo', type: 'video',
            video_info: { variants: [{ url: mp4.url, bitrate: 2000 }] },
        },
    };
    const videoArticle = await discord({ lang: null, text: '', media: {}, article: { ...article, cover_media: videoCover } });
    assert.equal(videoArticle.flags, MessageFlags.IsComponentsV2);
    assert.equal(videoArticle.components[0].components[0].content,
        `${byline}\n**${article.title}**\n\n${article.content.blocks[0].text}\n\n${article.content.blocks[2].text}`);
    assert.equal(videoArticle.components[0].components[1].items[0].media.url, mp4.url);

    const spoilerArticle = await discord({ lang: null, text: '', possibly_sensitive: true, media: {}, article });
    assert.equal(spoilerArticle.flags, MessageFlags.IsComponentsV2);
    assert.equal(spoilerArticle.components[0].components[1].items[0].spoiler, true);
});

test('non-English X articles translate title and excerpt in both Discord and Uproar previews', async () => {
    const jpArticle = {
        title: '尾根道の復旧記録',
        content: { blocks: [{ type: 'unstyled', text: '冬の嵐のあと、三つの橋を直しました。' }] },
        cover_media: cover,
    };
    const seen = [];
    const translator = async text => {
        seen.push(text);
        return 'Ridge Trail Restoration Log\n\nAfter the winter storm, we repaired three bridges.';
    };
    const discordResult = await discord({ lang: 'ja', text: 'https://x.com/i/article/777', media: {}, article: jpArticle }, translator);
    assert.deepEqual(seen, ['尾根道の復旧記録\n\n冬の嵐のあと、三つの橋を直しました。']);
    assert.equal(discordResult.embeds[0].title, 'Ridge Trail Restoration Log');
    assert.equal(discordResult.embeds[0].description, 'After the winter storm, we repaired three bridges.');
    assert.equal(discordResult.embeds[0].image.url, cover.media_info.original_img_url);

    const uproarResult = await preview({ author, lang: 'ja', text: 'https://x.com/i/article/777', media: {}, article: jpArticle }, translator);
    assert.equal(uproarResult.embeds[0].title, 'Ridge Trail Restoration Log');
    assert.equal(uproarResult.embeds[0].url, url);
    assert.equal(uproarResult.embeds[0].description, 'After the winter storm, we repaired three bridges.');
    assert.equal(uproarResult.embeds[0].image.url, cover.media_info.original_img_url);
});

test('caps vertical height on multi-line posts, double-spaced broetry, list articles, and tall quotes', async () => {
    // Medium-length multi-paragraph posts (~900 chars) stay intact without truncation.
    const mediumPost = Array.from({ length: 4 }, (_, i) =>
        `Paragraph ${i + 1}: Crews cleared fallen cedar branches along the ridge switchbacks, inspected the drainage culverts, and reset the trail markers ahead of the weekend hike.`
    ).join('\n\n');
    const mediumCard = await discord({ lang: 'en', text: mediumPost, media: { all: [photo] } });
    assert.equal(mediumCard.embeds[0].description, mediumPost);

    // Low char count (~720 chars) with 36 single-spaced lines caps cleanly at 28 visual rows (or 24 with media).
    const checklist = Array.from({ length: 36 }, (_, i) => `- Trail marker ${i + 1}`).join('\n');
    assert.ok(checklist.length < 800);
    const textOnly = await discord({ lang: 'en', text: checklist, media: {} });
    assert.equal(visualRows(textOnly.embeds[0].description), 28);
    assert.equal(textOnly.embeds[0].description.split('\n').length, 28);
    assert.match(textOnly.embeds[0].description, /\n…$/);

    const withPhoto = await discord({ lang: 'en', text: checklist, media: { all: [photo] } });
    assert.equal(visualRows(withPhoto.embeds[0].description), 24);
    assert.equal(withPhoto.embeds[0].description.split('\n').length, 24);
    assert.match(withPhoto.embeds[0].description, /\n…$/);

    // Double-spaced short lines and blank-line runs after URL removal do not leave dangling blank lines.
    const broetry = Array.from({ length: 24 }, (_, i) => `Point ${i + 1} stays brief.`).join('\n\n\n');
    const broetryCard = await discord({ lang: 'en', text: `Intro https://example.org/drop\n\n\n${broetry}`, media: {} });
    const desc = broetryCard.embeds[0].description;
    assert.ok(visualRows(desc) <= 28);
    assert.doesNotMatch(desc, /\n{3,}|\n\n…$/);
    assert.match(desc, /\n…$/);

    // Consecutive X article list items group single-spaced instead of double-spacing every bullet.
    const listArticle = await discord({
        lang: null, text: '', media: {},
        article: {
            title: 'Trail Checklist',
            cover_media: cover,
            content: {
                blocks: [
                    { type: 'unstyled', text: 'Pack these essentials:' },
                    ...Array.from({ length: 30 }, (_, i) => ({ type: 'unordered-list-item', text: `Gear item ${i + 1}` })),
                ],
            },
        },
    });
    assert.ok(visualRows(listArticle.embeds[0].description) <= 24);
    assert.match(listArticle.embeds[0].description, /^Pack these essentials:\n\n• Gear item 1\n• Gear item 2/);
    assert.match(listArticle.embeds[0].description, /\n…$/);

    // Two tall posts in a quote share the card's row budget; a 1-line intro leaves the rest to the quote.
    const dualTall = await discord({
        lang: 'en', text: checklist, media: { all: [photo] },
        quote: { ...quote, lang: 'en', text: checklist, media: {} },
    });
    const [mainPart, , quotePart] = dualTall.components[0].components;
    assert.equal(visualRows(mainPart.content), visualRows(byline) + 12);
    assert.equal(visualRows(quotePart.content), visualRows(quoteByline) + 1 + 12);

    const shortIntroTallQuote = await discord({
        lang: 'en', text: 'Read this list:', media: { all: [photo] },
        quote: { ...quote, lang: 'en', text: checklist, media: {} },
    });
    const [introPart, , expandedQuote] = shortIntroTallQuote.components[0].components;
    assert.equal(introPart.content, byline + '\nRead this list:');
    assert.equal(visualRows(expandedQuote.content), visualRows(quoteByline) + 1 + 23);

    // Markdown escapes and multi-codepoint ZWJ emoji never split mid-sequence.
    const tricky = '*bold* '.repeat(120) + '🏳️‍⚧️🧑🏽‍🚀'.repeat(240);
    const trickyCard = await discord({ lang: 'en', text: tricky, media: {} });
    assert.ok(trickyCard.embeds[0].description.isWellFormed());
    assert.doesNotMatch(trickyCard.embeds[0].description, /(?:^|[^\\])\\…$/);
    assert.ok(visualRows(trickyCard.embeds[0].description) <= 28);
    assert.ok(trickyCard.embeds[0].description.length <= 1800);
});

test('Discord links the external card destination and keeps the X post for media replies', async () => {
    const cardImg = 'https://pbs.twimg.com/card_img/2132557593981616128/LoKhzdvF?format=jpg&name=800x419';
    const linkCard = {
        url: 'https://www.theeagleonline.com/article/2026/12/example',
        title: 'Frequency apartments report - The Eagle',
        domain: 'www.theeagleonline.com',
        image: { width: 800, height: 419, url: cardImg },
    };
    const result = await discord({
        lang: 'en',
        text: 'This story from @TheEagleOnline is weird: https://www.theeagleonline.com/article/2026/12/example',
        media: {},
        card: linkCard,
    });
    assert.equal(result.embeds.length, 1);
    const embed = EmbedBuilder.from(result.embeds[0]).toJSON();
    const link = `[www.theeagleonline.com](${linkCard.url})`;
    assert.equal(embed.description, 'This story from @\u2060TheEagleOnline is weird:\n' + link);
    assert.deepEqual(embed.image, { url: cardImg, description: linkCard.title });
    assert.equal(embed.author.url, url);
    assert.equal(embed.url, url);

    // Link-only tweets without body prose fall back to the card headline.
    const urlOnly = await discord({
        lang: 'zxx', text: 'https://www.theeagleonline.com/article/2026/12/example',
        media: {}, card: linkCard,
    });
    assert.equal(urlOnly.embeds[0].description, linkCard.title + '\n' + link);
    assert.equal(urlOnly.embeds[0].image.url, cardImg);

    // Replies resolve card_img and article cover images via twitterPostFromMessage.
    const resolved = await twitterPostFromMessage({ embeds: [embed] }, async endpoint => {
        assert.equal(endpoint, 'https://api.fxtwitter.com/2/status/' + id);
        return status({ media: {}, card: linkCard });
    });
    assert.equal(resolved.image.url, cardImg);

    // Untrusted card hosts and path-traversal URLs are rejected.
    for (const badUrl of ['https://bad.test/card.jpg', 'https://pbs.twimg.com/profile_images/../media/a.jpg']) {
        const untrusted = await discord({
            lang: 'en', text: 'Story:', media: {},
            card: { ...linkCard, image: { url: badUrl } },
        });
        assert.equal(untrusted.embeds[0].image, undefined);
    }
});

test('Discord links only the card URL, independently of the caption and translation', async () => {
    const card = { url: 'https://news.example/story_(spring)?q=1&lang=en#top', domain: 'fake.example' };
    const link = '[news.example](https://news.example/story_%28spring%29?q=1&lang=en#top)';
    const result = await discord({card, text:'早安！ https://t.co/abc'}, async text => {
        assert.equal(text, '早安！');
        return 'Good morning! https://invented.example/';
    });
    assert.equal(result.embeds[0].description, 'Good morning!\n' + link);
    const empty = await discord({card, text:card.url, lang:'zxx'});
    assert.equal(empty.embeds[0].description, link);
    for (const url of ['javascript:alert(1)', 'https://', 'https://trusted.test@other.test/',
        'https://foo.test/\n[click](https://bad.test)', 'https://foo.test/' + 'a'.repeat(2050)]) {
        const invalid = await discord({card:{url}, lang:'en', text:'Read this.'});
        assert.equal(invalid.embeds[0].description, 'Read this.');
    }
});

test('Discord preserves each external link under its own caption when a batch needs trimming', async () => {
    const many = tweetLinks([10,11,12,13].map(i => `https://x.com/example/status/${i}`).join(' '));
    const text = 'Long caption. '.repeat(150);
    const mainLink = '[main.test](https://main.test/story)';
    const quoteLink = '[quote.test](https://quote.test/story)';
    for (const allowEmbeds of [true, false]) {
        const result = await discordTweetPreview(many, async endpoint => status({
            id:endpoint.split('/').at(-1), author, lang:'en', text, card:{url:'https://main.test/story'},
            quote:{...quote, lang:'en', text, media:{}, card:{url:'https://quote.test/story'}},
        }), undefined, allowEmbeds);
        if (allowEmbeds) {
            assert.ok(result.embeds.reduce((sum, e) => sum + EmbedBuilder.from(e).length, 0) <= 6000);
            for (const embed of result.embeds) {
                assert.ok(embed.description.includes('…\n' + mainLink + '\n\n' + quoteByline));
                assert.ok(embed.description.endsWith('…\n' + quoteLink));
            }
        } else {
            const texts = allComponents(result.components).filter(c => c.content).map(c => c.content);
            assert.equal(texts.length, 8);
            assert.ok(texts.join('').length <= 4000);
            texts.forEach((body, i) => assert.ok(body.endsWith('…\n' + (i % 2 ? quoteLink : mainLink))));
        }
    }
});
