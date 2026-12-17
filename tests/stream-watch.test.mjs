import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { ButtonStyle, MessagePayload, Options } from 'discord.js';
import { deliverStreams, liveStreams, openStreamWatch, streamMessage, streamSettings } from '../dist/StreamWatch.js';

const targets = [{ twitch: 'Jerma985' }, { twitch: 'JermasLavaLamp' }, { twitch: 'xQc', kick: 'xqc' }];
const user = '100000000000000001';
const settings = { targets, botUserId: '100000000000000002', channelId: '100000000000000003' };
const time = Math.floor(Date.now() / 1000) * 1000 - 3_600_000;
const twitch = (id, title = 'Going fishing') => ({
    type: 'live', id, title, createdAt: new Date(time).toISOString(), game: { displayName: 'World of Warcraft' },
});
const profiles = [
    { login: 'xqc', stream: twitch('23', 'Evening games') },
    { login: 'jerma985', stream: null },
    { login: 'jermaslavalamp', stream: twitch('22') },
];
const kick = { slug: 'xqc', livestream: {
    id: 55, is_live: true, session_title: 'Evening games', start_time: new Date(time + 6000).toISOString().slice(0, 19).replace('T', ' '), categories: [{ name: 'Just Chatting' }],
} };
const get = async url => url.startsWith('https://kick.com/') ? kick : profiles;
const [alt, xqc, simulcast] = await liveStreams(targets, get, assert.fail);
const initial = () => ({ armedAt: time - 60_000, seen: [] });
const poll = (state, live, sent, warn = assert.fail) => deliverStreams(state, live, user, async m => sent.push(m), async () => {}, warn);

test('settings bind one bot and reject malformed destinations, logins and duplicate sources', () => {
    assert.deepEqual(streamSettings(settings), settings);
    for (const invalid of [{ channelId: 1234 }, { botUserId: '' }, { targets: [] },
        { targets: [{ twitch: 'evil/path' }] }, { targets: [...targets, { twitch: 'xQC' }] },
        { targets: [...targets, { twitch: 'different', kick: 'XQC' }] }]) {
        assert.throws(() => streamSettings({ ...settings, ...invalid }));
    }
    assert.throws(() => streamMessage([alt], 'everyone'));
});

test('one Twitch lookup handles unordered profiles, both Jerma channels, and independent Kick status', async () => {
    const urls = [];
    const live = await liveStreams(targets, async url => {
        urls.push(url);
        if (url.includes('kick.com')) return kick;
        return profiles.map(u => ({ ...u, stream: u.stream ?? twitch('21') }));
    }, assert.fail);
    assert.deepEqual(urls, ['https://api.ivr.fi/v2/twitch/user?login=jerma985,jermaslavalamp,xqc', 'https://kick.com/api/v2/channels/xqc']);
    assert.deepEqual(live.map(s => s.group), ['Jerma985', 'JermasLavaLamp', 'xQc', 'xQc']);
    assert.equal(alt.game, 'World of Warcraft');
    assert.equal(simulcast.game, 'Just Chatting');
    assert.equal(simulcast.startedAt, time + 6000);
    const sent = [];
    await poll(initial(), live, sent);
    assert.equal(sent.length, 3);
    assert.deepEqual(sent.map(m => m.embeds[0].url),
        ['https://www.twitch.tv/jerma985', 'https://www.twitch.tv/jermaslavalamp', 'https://www.twitch.tv/xqc']);
});

test('the serialized Discord payload only allows the operator ping, even with hostile titles', async () => {
    const message = streamMessage([{ ...xqc, title: '@everyone <@&12345> ' + '🔴'.repeat(280) }, simulcast], user);
    const payload = MessagePayload.create({ client: { options: Options.createDefault() } }, message).resolveBody().body;
    assert.deepEqual(payload.allowed_mentions, { parse: [], users: [user] });
    assert.equal(payload.content, `<@${user}> 🔴 **xQc** is live on Twitch and Kick!`);
    assert.ok(payload.embeds[0].title.length <= 256);
    assert.equal(payload.enforce_nonce, true);
    assert.equal(payload.nonce, streamMessage([xqc], user).nonce);
    assert.ok(payload.nonce.length <= 25);
    assert.deepEqual(payload.components[0].components.map(b => [b.style, b.url]), [
        [ButtonStyle.Link, 'https://www.twitch.tv/xqc'], [ButtonStyle.Link, 'https://kick.com/xqc'],
    ]);
});

test('first install ignores ongoing sessions, including a delayed lookup and a later second platform', async () => {
    const state = { armedAt: time + 3000, seen: [] };
    const sent = [];
    await poll(state, [], sent);
    await poll(state, [xqc], sent);
    await poll(state, [xqc, simulcast], sent);
    await poll(state, [simulcast], sent);
    assert.equal(sent.length, 0);
    assert.equal(state.seen.length, 2);
});

test('persisted session IDs suppress repeats, title changes, short reconnects and staggered simulcasts', async () => {
    const state = initial();
    const sent = [];
    await poll(state, [xqc], sent);
    const restored = JSON.parse(JSON.stringify(state));
    await poll(restored, [], sent);
    await poll(restored, [{ ...xqc, title: 'Renamed' }, { ...simulcast, startedAt: time + 600_000 }], sent);
    await poll(restored, [{ ...xqc, key: 'reconnect', startedAt: time + 90_000 }], sent);
    assert.equal(sent.length, 1);
    await poll(restored, [{ ...xqc, key: 'tomorrow', startedAt: time + 86_400_000 }], sent);
    assert.equal(sent.length, 2);
});

test('one failed provider still allows other alerts and unknown data never registers as live', async () => {
    const errors = [];
    for (const down of ['kick.com', 'ivr.fi']) {
        const live = await liveStreams(targets, async url => {
            if (url.includes(down)) throw Error('offline');
            return get(url);
        }, e => errors.push(e));
        assert.deepEqual(live, down === 'kick.com' ? [alt, xqc] : [simulcast]);
    }
    const invalid = await liveStreams(targets, async url => url.includes('kick.com')
        ? { ...kick, slug: 'wrong' }
        : [{ login: 'xqc', stream: { ...twitch('1'), createdAt: 'unknown' } },
            { login: 'jerma985', stream: { ...twitch('2'), type: 'rerun' } }], e => errors.push(e));
    assert.deepEqual(invalid, []);
    assert.equal(errors.length, 5);
});

test('failed deliveries retry only while still live and do not block unrelated streams', async () => {
    const state = initial();
    const errors = [], saved = [], sent = [];
    await deliverStreams(state, [alt, xqc], user, async message => {
        if (message.content.includes('JermasLavaLamp')) throw Error('Discord unavailable');
        sent.push(message);
    }, async data => saved.push(structuredClone(data)), error => errors.push(error));
    assert.equal(errors.length, 1);
    assert.deepEqual(saved[0].seen.map(s => s.key), [xqc.key]);
    await poll(saved[0], [], sent);
    assert.equal(sent.length, 1);
    await poll(saved[0], [alt, xqc], sent);
    assert.equal(sent.length, 2);
    assert.ok(sent[1].content.includes('JermasLavaLamp'));
});

test('only the selected bot polls and the operator gets one alert in the chosen channel across restarts', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'stream-watch-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const path = join(dir, 'watch.json');
    const sent = [];
    const client = {
        user: { id: settings.botUserId }, isReady: () => true,
        channels: { fetch: async id => {
            assert.equal(id, settings.channelId);
            return { type: 0, permissionsFor: () => ({ has: () => true }), send: async m => sent.push(m) };
        } },
    };
    assert.equal(await openStreamWatch(client, user, path, get), undefined);
    await writeFile(path, JSON.stringify(settings));
    assert.equal(await openStreamWatch({ ...client, user: { id: 'other' } }, user, path, get), undefined);
    const newer = { ...twitch('24'), createdAt: new Date(Date.now() + 60_000).toISOString() };
    const users = structuredClone(profiles);
    const read = async url => url.includes('kick.com') ? kick : users;
    const watch = await openStreamWatch(client, user, path, read);
    await watch();
    assert.equal(sent.length, 0);
    users.find(u => u.login === 'jerma985').stream = newer;
    await watch();
    const restarted = await openStreamWatch(client, user, path, read);
    await restarted();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content, `<@${user}> 🔴 **Jerma985** is live on Twitch!`);
    const state = JSON.parse(await readFile(path + '.state.json', 'utf8'));
    assert.equal(state.seen.length, 4);
    assert.equal(JSON.stringify(state).includes('Going fishing'), false);
});
