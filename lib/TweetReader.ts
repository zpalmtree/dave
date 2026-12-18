import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, type Interaction, MediaGalleryBuilder, MessageFlags,
    SeparatorBuilder, TextDisplayBuilder,
    type APIMessageTopLevelComponent,
} from 'discord.js';
import fetch from 'node-fetch';

import { isPrivacyOptedOut } from './Privacy.js';
import { tweetAlbumItems, tweetReaderSections } from './TweetTranslation.js';

// Leave space for the byline and page counter. Keep paragraph breaks where
// possible, and never split a surrogate pair or a Markdown escape.
function chunks(text: string) {
    const out = [];
    while (text.length > 3500) {
        let end = text.lastIndexOf('\n', 3500);
        if (end < 2400) end = text.lastIndexOf(' ', 3500);
        if (end < 2400) end = 3500;
        if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
        if ((text.slice(0, end).match(/\\+$/)?.[0].length ?? 0) % 2) end--;
        out.push(text.slice(0, end));
        text = text.slice(end);
    }
    out.push(text);
    return out;
}

export async function tweetReaderPages(id: string, request = fetch) {
    const sections = await tweetReaderSections(id, request);
    if (!sections) return null;
    const pages: APIMessageTopLevelComponent[][] = [[]];
    let used = 0;
    for (const {heading, body, galleries} of sections) {
        const paragraphs = chunks(body);
        for (const [i, chunk] of paragraphs.entries()) {
            const text = [heading, chunk].filter(Boolean).join('\n');
            if (i > 0 || used + text.length > 3900) {
                pages.push([]);
                used = 0;
            }
            const current = pages[pages.length - 1];
            if (used) current.push(new SeparatorBuilder().setDivider(true).toJSON());
            current.push(new TextDisplayBuilder().setContent(text).toJSON());
            used += text.length;
            if (i === paragraphs.length - 1) current.push(...galleries);
        }
    }
    if (pages.length === 1) return pages;
    for (const [page, components] of pages.entries()) {
        const button = (label: string, n: number) => new ButtonBuilder().setLabel(label)
            .setStyle(ButtonStyle.Secondary).setCustomId('tweet:page:' + id + ':' + n);
        const row = new ActionRowBuilder<ButtonBuilder>();
        if (page) row.addComponents(button('Previous', page - 1));
        if (page + 1 < pages.length) row.addComponents(button('Next', page + 1));
        components.push(new TextDisplayBuilder().setContent('-# Page ' + (page + 1) + ' of ' + pages.length).toJSON(), row.toJSON());
    }
    return pages;
}

export async function tweetAlbumPages(id: string, request = fetch) {
    const items = await tweetAlbumItems(id, request);
    if (!items) return null;
    return items.map((item, i) => {
        const turn = (label: string, page: number) => new ButtonBuilder()
            .setStyle(ButtonStyle.Secondary).setLabel(label)
            .setDisabled(page < 0 || page >= items.length)
            .setCustomId('tweet:photo:' + id + ':' + page);
        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            turn('Previous', i - 1), turn('Next', i + 1),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Open original').setURL(item.data.media!.url),
        );
        return [
            new TextDisplayBuilder().setContent('Photo ' + (i + 1) + ' of ' + items.length).toJSON(),
            new MediaGalleryBuilder().addItems(item).toJSON(),
            row.toJSON(),
        ];
    });
}

export async function handleTweetReader(interaction: Interaction, request = fetch) {
    if (!interaction.isButton()) return false;
    const open = /^tweet:read:(\d{1,20})$/.exec(interaction.customId);
    const album = /^tweet:album:(\d{1,20}):[0-3]$/.exec(interaction.customId);
    const turn = /^tweet:(page|photo):(\d{1,20}):(\d{1,4})$/.exec(interaction.customId);
    const id = open?.[1] ?? album?.[1] ?? turn?.[2];
    if (!id || (turn && !interaction.message.flags.has(MessageFlags.Ephemeral))) return false;
    if (isPrivacyOptedOut(interaction.user.id)) {
        await interaction.reply({ flags: MessageFlags.Ephemeral, content: 'Your privacy opt-out is active.' });
        return true;
    }
    if (turn) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const photos = album || turn?.[1] === 'photo';
    const load = photos ? tweetAlbumPages : tweetReaderPages;
    const pages = await load(id, request).catch(() => null);
    const components = pages?.[turn ? Number(turn[3]) : 0];
    if (components && !isPrivacyOptedOut(interaction.user.id)) {
        const reply = { flags: MessageFlags.IsComponentsV2 as const, components, allowedMentions: { parse: [] as never[] } };
        try {
            await interaction.editReply(reply);
        } catch (error) {
            if ((error as {code?: number}).code !== 50035) throw error;
            // Keep the text readable even if Discord rejects a remote attachment.
            const text = components.filter(c => c.type !== ComponentType.MediaGallery);
            if (text.length === components.length) throw error;
            await interaction.editReply({ ...reply, components: text });
        }
        return true;
    }
    const content = photos ? 'This album is unavailable right now. Try again from the original card.'
        : 'This post is unavailable right now. Try again from the original card.';
    if (turn) await interaction.followUp({ flags: MessageFlags.Ephemeral, content });
    else await interaction.editReply({ content });
    return true;
}
