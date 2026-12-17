import { Message, MessageFlags, PermissionsBitField, TextChannel, MessageReaction, User, type MessageCreateOptions } from 'discord.js';

import { canProcessMessage } from './Privacy.js';
import { runWithTokenSpendContext } from './TokenSpend.js';
import type { CaptionOptions } from './TweetCaption.js';
import { discordTweetPreview, uproarTweetPreview, tweetLinks, type TweetLink } from './TweetTranslation.js';
import { sleep, tryDeleteMessage, tryReactMessage } from './Utilities.js';

type Preview = (links: TweetLink[], allowEmbeds: boolean, captions?: CaptionOptions) => Promise<MessageCreateOptions | null>;

const discordPreview: Preview = (links, allowEmbeds, captions) =>
    discordTweetPreview(links, undefined, undefined, allowEmbeds, captions);

export async function convertTwitterLinks(msg: Message, preview?: Preview): Promise<void> {
    const links = tweetLinks(msg.content);
    if (!links.length) return;
    const permissions = msg.guild?.members.me?.permissionsIn(msg.channel as TextChannel);
    if (!permissions?.has(PermissionsBitField.Flags.SendMessages)) return;

    let suppression: Promise<boolean> | undefined;
    let delivered = false;
    try {
        const fallback = links.map(link => link.url).join('\n');
        if (fallback.length > 2000 || !canProcessMessage(msg)) return;
        const uproar = 'platform' in msg && msg.platform === 'uproar';
        const render: Preview = preview ?? (uproar ? links => uproarTweetPreview(links) : discordPreview);
        const allowEmbeds = permissions.has(PermissionsBitField.Flags.EmbedLinks);
        const captions = !uproar && permissions.has(PermissionsBitField.Flags.AttachFiles)
            ? { theme: 'dark' as const } : undefined;
        // Race Discord's automatic preview without holding up lookup or delivery.
        // Never undo a flag that the sender already set.
        if (!uproar && permissions.has(PermissionsBitField.Flags.ManageMessages)
            && !msg.flags?.has(MessageFlags.SuppressEmbeds)) {
            suppression = msg.suppressEmbeds(true).then(() => true, () => false);
        }
        const payload = msg.author.bot ? null : await runWithTokenSpendContext(msg, 'tweet-translation', () => render(links, allowEmbeds, captions))
            .catch(() => null);
        if (!canProcessMessage(msg)) return;
        const channel = msg.channel as TextChannel;
        const sentMsg = await channel.send(payload ?? fallback).catch(error => {
            if (payload && error?.code === 50035) return channel.send(fallback);
            throw error;
        });
        delivered = true;
        const filter = (reaction: MessageReaction, user: User) => reaction.emoji.name === '❌' && user.id === msg.author.id;
        const collector = sentMsg.createReactionCollector({ filter, time: 60000, max: 1 });
        collector.on('collect', () => tryDeleteMessage(sentMsg));

        // On Discord the sender can still add ❌ manually without a permanent reaction row.
        if (uproar) await tryReactMessage(sentMsg, '❌');
    } catch (err) {
        console.warn('[Twitter] Could not post link preview', err instanceof Error ? err.name : 'unknown error');
    } finally {
        if (suppression) {
            // A failed send or privacy change can beat the initial edit.
            const hidden = await suppression;
            if (delivered) {
                // Discord can load the original embed after the first suppression.
                await sleep(2000);
                await msg.suppressEmbeds(true).catch(() => {});
            } else if (hidden) {
                await msg.suppressEmbeds(false).catch(() => {});
            }
        }
    }
}
