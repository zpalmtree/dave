import { Message, PermissionsBitField, TextChannel, MessageReaction, User, type MessageCreateOptions } from 'discord.js';

import { canProcessMessage } from './Privacy.js';
import { runWithTokenSpendContext } from './TokenSpend.js';
import type { CaptionOptions } from './TweetCaption.js';
import { discordTweetPreview, uproarTweetPreview, tweetLinks, type TweetLink } from './TweetTranslation.js';
import { sleep, tryDeleteMessage, tryReactMessage } from './Utilities.js';

const CAPTION_TRIAL_GUILD = '483470443001413673';
type Preview = (links: TweetLink[], allowEmbeds: boolean, captions?: CaptionOptions) => Promise<MessageCreateOptions | null>;

const discordPreview: Preview = (links, allowEmbeds, captions) =>
    discordTweetPreview(links, undefined, undefined, allowEmbeds, captions);

export async function convertTwitterLinks(msg: Message, preview?: Preview): Promise<void> {
    const links = tweetLinks(msg.content);
    if (!links.length) return;
    const permissions = msg.guild?.members.me?.permissionsIn(msg.channel as TextChannel);
    if (!permissions?.has(PermissionsBitField.Flags.SendMessages)) return;

    try {
        const fallback = links.map(link => link.url).join('\n');
        if (fallback.length > 2000 || !canProcessMessage(msg)) return;
        const uproar = 'platform' in msg && msg.platform === 'uproar';
        const render: Preview = preview ?? (uproar ? links => uproarTweetPreview(links) : discordPreview);
        const allowEmbeds = permissions.has(PermissionsBitField.Flags.EmbedLinks);
        const captions = !uproar && msg.guild?.id === CAPTION_TRIAL_GUILD && permissions.has(PermissionsBitField.Flags.AttachFiles)
            ? { theme: 'discord' as const } : undefined;
        const payload = msg.author.bot ? null : await runWithTokenSpendContext(msg, 'tweet-translation', () => render(links, allowEmbeds, captions))
            .catch(() => null);
        if (!canProcessMessage(msg)) return;
        const channel = msg.channel as TextChannel;
        // Send once, so a native unfurl cannot appear above the card during translation.
        const sentMsg = await channel.send(payload ?? fallback).catch(error => {
            if (payload && error?.code === 50035) return channel.send(fallback);
            throw error;
        });
        const filter = (reaction: MessageReaction, user: User) => reaction.emoji.name === '❌' && user.id === msg.author.id;
        const collector = sentMsg.createReactionCollector({ filter, time: 60000, max: 1 });
        collector.on('collect', () => tryDeleteMessage(sentMsg));

        await Promise.all([msg.suppressEmbeds(true).catch(() => {}), tryReactMessage(sentMsg, '❌')]);
        await sleep(2000);
        // Discord can load the original embed after the first suppression.
        await msg.suppressEmbeds(true).catch(() => {});
    } catch (err) {
        console.warn('[Twitter] Could not post link preview', err instanceof Error ? err.name : 'unknown error');
    }
}
