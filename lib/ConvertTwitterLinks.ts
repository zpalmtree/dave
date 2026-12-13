import { Message, PermissionsBitField, TextChannel, MessageReaction, User } from 'discord.js';

import { canProcessMessage } from './Privacy.js';
import { runWithTokenSpendContext } from './TokenSpend.js';
import { translatedPreview, tweetLinks } from './TweetTranslation.js';
import { sleep, tryDeleteMessage, tryReactMessage } from './Utilities.js';

export async function convertTwitterLinks(msg: Message, preview = translatedPreview): Promise<void> {
    const links = tweetLinks(msg.content);
    if (!links.length || !msg.guild?.members.me?.permissionsIn(msg.channel as TextChannel).has(PermissionsBitField.Flags.SendMessages)) {
        return;
    }

    try {
        const content = links.map(link => link.url).join('\n');
        if (content.length > 2000) return;
        const sentMsg = await (msg.channel as TextChannel).send(content);
        const suppress = async () => {
            await msg.suppressEmbeds(true).catch(() => {});
            await sleep(2000);
            // Discord can load the original embed after the first suppression.
            await msg.suppressEmbeds(true).catch(() => {});
        };

        let removed = false;
        const filter = (reaction: MessageReaction, user: User) => reaction.emoji.name === '❌' && user.id === msg.author.id;
        const collector = sentMsg.createReactionCollector({ filter, time: 60000, max: 1 });
        collector.on('collect', async () => {
            removed = true;
            await tryDeleteMessage(sentMsg);
        });

        const addTranslation = async () => {
            if (msg.author.bot || !canProcessMessage(msg)) return;
            const translated = await runWithTokenSpendContext(msg, 'tweet-translation', () => preview(links));
            if (translated && !removed && canProcessMessage(msg)) {
                await sentMsg.edit({ content: translated, allowedMentions: { parse: [] } });
            }
        };
        await Promise.all([suppress(), tryReactMessage(sentMsg, '❌'), addTranslation()]);
    } catch (err) {
        console.warn('[Twitter] Could not update link preview', err instanceof Error ? err.name : 'unknown error');
    }
}
