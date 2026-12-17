import { ButtonStyle, ChannelType, Client, ComponentType, MessageCreateOptions, PermissionFlagsBits } from 'discord.js';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import fetch from 'node-fetch';

interface Target { twitch: string; kick?: string }
interface Settings { botUserId: string; channelId: string; targets: Target[] }
interface Seen { key: string; group: string; startedAt: number }
interface Broadcast extends Seen {
    platform: 'Twitch' | 'Kick';
    url: string;
    title: string;
    game: string;
}
interface State { armedAt: number; seen: Seen[] }
type Request = (url: string) => Promise<any>;
type Report = (message: string) => void;
const report: Report = message => console.error('[Stream watch]', message);
const snowflake = (id: unknown) => typeof id === 'string' && /^\d{17,20}$/.test(id);

export function streamSettings(value: Settings): Settings {
    if (!snowflake(value?.botUserId) || !snowflake(value.channelId) || !Array.isArray(value.targets)
        || !value.targets.length || value.targets.length > 10) throw new Error('Invalid stream watch settings.');
    const names = new Set<string>();
    for (const target of value.targets) {
        for (const platform of ['twitch', 'kick'] as const) {
            const name = target?.[platform];
            if (platform === 'kick' && name === undefined) continue;
            if (typeof name !== 'string' || !/^[a-z0-9_]{1,25}$/i.test(name)) throw new Error('Invalid stream login.');
            const key = platform + '/' + name.toLowerCase();
            if (names.has(key)) throw new Error('Duplicate stream login.');
            names.add(key);
        }
    }
    return value;
}

async function request(url: string) {
    const response = await fetch(url, { timeout: 10000, size: 2_000_000, redirect: 'error' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
}

function broadcast(group: string, platform: Broadcast['platform'], login: string, stream: any): Broadcast | undefined {
    if (stream === null) return;
    const twitch = platform === 'Twitch';
    if (twitch ? stream?.type === 'rerun' : stream?.is_live === false) return;
    const id = stream?.id;
    // Kick sends the UTC start time without an offset.
    const startedAt = Date.parse(twitch ? stream?.createdAt : stream?.start_time?.replace(' ', 'T') + 'Z');
    if ((twitch ? stream?.type !== 'live' : stream?.is_live !== true)
        || !/^\d{1,24}$/.test(String(id)) || !Number.isFinite(startedAt)) {
        throw new Error('Invalid broadcast data.');
    }
    const game = twitch ? stream.game?.displayName : stream.categories?.[0]?.name;
    const title = twitch ? stream.title : stream.session_title;
    return {
        group, platform, startedAt, key: `${platform}/${login}/${id}`,
        url: `https://${twitch ? 'www.twitch.tv' : 'kick.com'}/${login}`,
        title: typeof title === 'string' ? title : '',
        game: typeof game === 'string' ? game : '',
    };
}

// Use one public IVR lookup for Twitch. A missing account or a failed provider
// must not hide a live result from another account or reset its history.
export async function liveStreams(targets: Target[], get: Request = request, warn = report): Promise<Broadcast[]> {
    const logins = targets.map(t => t.twitch.toLowerCase());
    const twitch = get('https://api.ivr.fi/v2/twitch/user?login=' + logins.join(',')).catch(error => {
        warn(`Twitch lookup failed (${error.message}).`);
        return null;
    });
    const results = await Promise.all(targets.flatMap(({ twitch: group, kick }, index) => {
        const login = logins[index];
        const lookups = [twitch.then(users => {
            if (users === null) return;
            const user = users.find((u: any) => u?.login === login);
            return broadcast(group, 'Twitch', login, user?.stream);
        }).catch(error => warnAndSkip('Twitch', login, error))];
        if (kick) {
            const slug = kick.toLowerCase();
            lookups.push(get('https://kick.com/api/v2/channels/' + slug).then(channel => {
                if (channel?.slug !== slug) throw new Error('Unexpected channel.');
                return broadcast(group, 'Kick', slug, channel.livestream);
            }).catch(error => warnAndSkip('Kick', slug, error)));
        }
        return lookups;
    }));
    return results.filter((s): s is Broadcast => !!s);

    function warnAndSkip(platform: string, name: string, error: Error) {
        warn(`${platform} lookup for ${name} failed (${error.message}).`);
        return undefined;
    }
}

export function streamMessage(live: Broadcast[], userId: string): MessageCreateOptions {
    if (!snowflake(userId)) throw new Error('Invalid stream recipient.');
    const first = live[0];
    const platforms = live.map(s => s.platform).join(' and ');
    const clean = (value: string, limit: number) => {
        const text = value.replace(/[\r\n\t]+/g, ' ').trim();
        if (text.length <= limit) return text;
        return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
    };
    return {
        content: `<@${userId}> 🔴 **${first.group}** is live on ${platforms}!`,
        allowedMentions: { parse: [], users: [userId] },
        nonce: createHash('sha256').update(first.key).digest('hex').slice(0, 24),
        enforceNonce: true,
        embeds: [{
            color: first.platform === 'Twitch' ? 0x9146ff : 0x53fc18,
            title: clean(first.title, 256) || 'Watch live',
            url: first.url,
            footer: { text: clean(first.game, 160) || platforms },
            timestamp: new Date(first.startedAt).toISOString(),
        }],
        components: [{
            type: ComponentType.ActionRow,
            components: live.map(s => ({
                type: ComponentType.Button, style: ButtonStyle.Link, label: `Watch on ${s.platform}`, url: s.url,
            })),
        }],
    };
}

export async function deliverStreams(state: State, live: Broadcast[], userId: string,
    send: (message: MessageCreateOptions) => Promise<unknown>, save: (state: State) => Promise<void>, warn = report) {
    for (const group of new Set(live.map(s => s.group))) {
        const streams = live.filter(s => s.group === group);
        const previous = state.seen.filter(s => s.group === group);
        const fresh = streams.filter(s => !previous.some(old => old.key === s.key));
        if (!fresh.length) continue;
        // A second platform joining an existing broadcast or a quick reconnect
        // belongs to the same session, even across restarts or a missed poll.
        const notify = fresh.length === streams.length && fresh.every(s => s.startedAt >= state.armedAt
            && !previous.some(old => Math.abs(s.startedAt - old.startedAt) < 5 * 60_000));
        if (notify) {
            try {
                await send(streamMessage(streams, userId));
            } catch (error) {
                warn(`Could not notify for ${group} (${(error as Error).message}). Retrying while live.`);
                continue;
            }
        }
        state.seen = [...state.seen, ...fresh.map(({ key, group, startedAt }) => ({ key, group, startedAt }))].slice(-100);
        await save(state);
    }
}

async function readOptional(path: string) {
    try {
        return await fs.readFile(path, 'utf8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
}

export async function openStreamWatch(client: Client, userId: string, path: string, get: Request = request) {
    const data = await readOptional(path);
    if (data === undefined) return;
    const settings = streamSettings(JSON.parse(data));
    if (settings.botUserId !== client.user?.id) return;
    if (!snowflake(userId)) throw new Error('Missing operator ID.');

    const statePath = path + '.state.json';
    const previous = await readOptional(statePath);
    const state: State = previous === undefined ? { armedAt: Date.now(), seen: [] } : JSON.parse(previous);
    if (!Number.isFinite(state?.armedAt) || !Array.isArray(state.seen)
        || state.seen.some(s => !s?.key || !s.group || !Number.isFinite(s.startedAt))) throw new Error('Invalid stream history.');
    let dirty = previous === undefined;
    const save = async () => {
        dirty = true;
        await fs.writeFile(statePath + '.tmp', JSON.stringify(state), { mode: 0o600 });
        await fs.rename(statePath + '.tmp', statePath);
        dirty = false;
    };
    let ready = false;
    return async () => {
        if (dirty) await save();
        if (!client.isReady()) return;
        const channel = await client.channels.fetch(settings.channelId);
        if (channel?.type !== ChannelType.GuildText || !channel.permissionsFor(client.user)?.has([
            PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
        ])) throw new Error('Cannot post to the configured text channel.');
        const live = await liveStreams(settings.targets, get);
        await deliverStreams(state, live, userId, message => channel.send(message), save);
        if (!ready) {
            console.log(`[Stream watch] Ready for ${settings.targets.length} targets. ${live.length} live feeds. Polling every 60s.`);
            ready = true;
        }
    };
}

const started = new WeakSet<Client>();
export function startStreamWatch(client: Client, userId: string): void {
    if (started.has(client)) return;
    started.add(client);
    const path = process.env.STREAM_WATCH_CONFIG_FILE || join(homedir(), '.config', 'dave-stream-watch.json');
    void openStreamWatch(client, userId, path).then(watch => {
        if (!watch) return;
        const poll = async () => {
            try {
                await watch();
            } catch (error) {
                report(`Poll failed (${(error as Error).message}).`);
            } finally {
                setTimeout(() => void poll(), 60_000).unref();
            }
        };
        void poll();
    }).catch(error => report(`Setup failed (${error.message}).`));
}
