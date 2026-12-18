import { canProcessMessage } from './Privacy.js';
import { isTweetPreviewFile, tweetPreviewImages } from './TwitterVideo.js';
import {
    Client,
    Guild,
    Message,
    MessageReaction,
    TextChannel,
    escapeMarkdown,
} from 'discord.js';

export { trySendTyping, withTyping } from './Typing.js';

import moment from 'moment';

import { RGB } from './Types.js';
import { config } from './Config.js';

const SLUGS_GUILD = '891069801173237800';

const SlugRoles = {
    SLUG_HOLDER: "957503404404527144",
    SLUG_GANG: "961026739704844308",
    SLUG_BOSS: "891077439277645884",
}

/* If we're running in the slugs server, this user must be a burner or holder */
export function slugUserGate(message: Message): { canAccess: boolean, error?: string } {
    if (!message.guild) {
        return {
            canAccess: true,
            error: undefined,
        };
    }

    if (message.guild.id !== SLUGS_GUILD) {
        return {
            canAccess: true,
            error: undefined,
        };
    }

    if (!message.member) {
        return {
            canAccess: true,
            error: undefined,
        };
    }

    const specialUsers = [
        '523335703913037837',
    ];

    if (specialUsers.includes(message.author.id)) {
        return {
            canAccess: true,
            error: undefined,
        };
    }

    const canAccess = Object.values(SlugRoles).some((id) => message.member!.roles.cache.has(id));

    if (!canAccess) {
        return {
            canAccess: false,
            error: `Sorry, this command is usable for slug holders or burners only. [Buy Sol Slugs!](https://www.tensor.trade/trade/sol_slugs)`,
        };
    }

    return {
        canAccess: true,
        error: undefined,
    };
}

export function numberWithCommas(s: string) {
    return s.replace(/\B(?<!\.\d*)(?=(\d{3})+(?!\d))/g, ",");
}

const compactNumberFormat = new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumSignificantDigits: 3,
});

/* Shortens counts for embeds, e.g. 2885599 -> 2.89M, 449262 -> 449K. Values
 * below 1000 are unchanged. Unlike formatLargeNumber, this abbreviates
 * thousands and uses suffixes rather than words. */
export function formatCompactNumber(value: number): string {
    if (!Number.isFinite(value)) {
        return '0';
    }

    return compactNumberFormat.format(value);
}

export function pluralize(count: number, singular: string, plural: string = `${singular}s`): string {
    return count === 1 ? singular : plural;
}

/* Two decimal places, with a floor so sub-cent spend doesn't display as
 * $0.00. */
export function formatUsdCost(value: number): string {
    if (!Number.isFinite(value) || value <= 0) {
        return '$0.00';
    }

    if (value < 0.01) {
        return '<$0.01';
    }

    return `$${value.toFixed(2)}`;
}

export function chunk(arr: string, len: number) {
    const chunks = [];
    let i = 0;
    const n = arr.length;

    while (i < n) {
        chunks.push(arr.slice(i, i += len));
    }

    return chunks;
}

export function capitalize(str: string): string {
    return str && str[0].toUpperCase() + str.slice(1);
}

export function capitalizeAllWords(str: string): string {
    return str.split(' ').map(capitalize).join(' ');
}

export async function sleep(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export function haveRole(msg: Message, role: string): boolean {
    if (!msg.member) {
        return false;
    }

    return msg.member.roles.cache.some((r) => r.name === role);
}

// convert a hex value (#212233) to an RGB object ({ r: 33, g: 34, b: 51 })
export function hexToRGB(hex: string): RGB {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16),
    } : {r: 0, g: 0, b: 0};
}

// convert an RGB object ({ r: 31, g: 127, b: 255 }) to a hex value (#207fff)
export function rgbToHex(rgb: RGB): string {
    return `#${componentToHex(rgb.r)}${componentToHex(rgb.g)}${componentToHex(rgb.b)}`;
}

function componentToHex(c: number) {
    const hex = c.toString(16);
    return hex.length === 1 ? `0${hex}` : hex;
}

export function pickRandomItem<T>(items: T[]): T {
    return items[Math.floor(Math.random() * items.length)];
}

export function shuffleArray(array: any[]) {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
}

export function canAccessCommand(msg: Message, react: boolean): boolean {
    if (config.privilegedChannels.includes(msg.channel.id)) {
        return true;
    }

    if (msg.author.id === config.god) {
        return true;
    }

    if (react) {
        tryReactMessage(msg, '❌');
    }

    return false;
}

export async function getUsername(id: string, guild: Guild | null | undefined, client?: Client): Promise<string> {
    if (guild) {
        try {
            const member = await guild.members.fetch(id);

            if (member) {
                return member.displayName;
            }
        } catch (err) {
            /* Not a member of this guild, fall through to global lookup */
        }
    }

    /* Fetch the user globally - works even if they don't share a server
     * with the bot. Pings don't resolve in embeds, so this is preferable. */
    try {
        const discordClient = guild?.client ?? client;

        if (discordClient) {
            const user = await discordClient.users.fetch(id);

            if (user) {
                return user.displayName;
            }
        }
    } catch (err) {
        /* Unknown user, fall back to a ping */
    }

    return `<@${id}>`;
}

export function roundToNPlaces(num: number, places: number) {
    const x = Math.pow(10, places);

    return Math.round((num + Number.EPSILON) * x) / x;
}

const LARGE_NUMBER_NAMES = [
    'million',
    'billion',
    'trillion',
    'quadrillion',
    'quintillion',
    'sextillion',
    'septillion',
    'octillion',
    'nonillion',
];

export function formatLargeNumber(num: number): string {
    let unit = 1_000_000;

    if (num < unit) {
        return num.toString();
    }

    for (const name of LARGE_NUMBER_NAMES) {
        if (num < unit * 1000) {
            return `${roundToNPlaces(num / unit, 2)} ${name}`;
        }

        unit *= 1000;
    }

    /* Whatever, who the fuck even knows the names of numbers this big. */
    return num.toString();
}

export async function tryDeleteMessage(msg: Message) {
    try {
        await msg.delete();
    } catch (err) {
        console.log(`Failed to delete message ${msg.id}, ${(err as any).toString()}, ${(err as any).stack}`);
    }
}

export async function tryReactMessage(msg: Message, reaction: string) {
    try {
        await msg.react(reaction);
    } catch (err) {
        console.log(`Failed to react with ${reaction} to message ${msg.id}, ${(err as any).toString()}, ${(err as any).stack}`);
    }
}

/* Replies to the users mentioned in msg, or posts in the channel if nobody
 * was mentioned. */
export async function replyWithMention(msg: Message, reply: string): Promise<void> {
    if (msg.mentions.users.size > 0) {
        const usersMentioned = [...msg.mentions.users.keys()].map((id) => `<@${id}>`).join(' ');
        await msg.reply(`${usersMentioned} ${reply}`);
    } else {
        await (msg.channel as TextChannel).send(reply);
    }
}

export async function tryDeleteReaction(reaction: MessageReaction, id: string) {
    try {
        await reaction.users.remove(id);
    } catch (err) {
        console.log(`Failed to remove reaction ${reaction.emoji.name} for ${id}, ${(err as any).toString()}, ${(err as any).stack}`);
    }
}

/* Prefixes an AI chat system prompt with today's date and the requester's
 * name. */
export function createSystemPrompt(prompt: string, username: string): string {
    const now = new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    });
    return `The current date is ${now}. The person interacting with you is named ${username}. ${prompt}`;
}

export function escapeDiscordMarkdown(text: string) {
    return escapeMarkdown(
        text,
        {
            codeBlock: true,
            inlineCode: true,
            bold: true,
            italic: true,
            underline: true,
            strikethrough: true,
            spoiler: true,
            codeBlockContent: true,
            inlineCodeContent: true,
            escape: true,
            heading: true,
            bulletedList: true,
            numberedList: true,
            maskedLink: true,
        },
    );
}

export function truncateResponse(msg: string, limit: number = 1999): string {
    return msg.slice(0, limit);
}

/**
 * Splits a message into multiple parts if it exceeds the Discord character limit
 * @param message The message to split
 * @param limit The character limit per message (default: 1999)
 * @returns An array of message parts
 */
export function splitMessage(message: string, limit: number = 1999): string[] {
    if (!message) return [];
    if (message.length <= limit) return [message];

    const parts: string[] = [];
    let currentIndex = 0;

    while (currentIndex < message.length) {
        // Find a good split point (at a newline, space, or punctuation if possible)
        let endIndex = currentIndex + limit;
        
        if (endIndex >= message.length) {
            // Last part
            parts.push(message.slice(currentIndex));
            break;
        }
        
        // Look for a better split point by moving backward from the limit
        let splitIndex = endIndex;
        
        // Try to find a newline first
        const newlineIndex = message.lastIndexOf('\n', endIndex);
        if (newlineIndex > currentIndex && newlineIndex > endIndex - 100) {
            splitIndex = newlineIndex + 1; // Include the newline in the first part
        } else {
            // Then try to find a space
            const spaceIndex = message.lastIndexOf(' ', endIndex);
            if (spaceIndex > currentIndex && spaceIndex > endIndex - 30) {
                splitIndex = spaceIndex + 1; // Include the space in the first part
            } else {
                // If no good natural break found, look for punctuation
                for (let i = endIndex; i > endIndex - 30 && i > currentIndex; i--) {
                    const char = message[i];
                    if ('.!?,;:)]}'.includes(char)) {
                        splitIndex = i + 1;
                        break;
                    }
                }
            }
        }
        
        // Add this part
        parts.push(message.slice(currentIndex, splitIndex));
        currentIndex = splitIndex;
    }

    return parts;
}

/**
 * Replies to a message with content that may exceed Discord's character limit
 * @param message The message to reply to
 * @param content The content of the reply
 * @param options Additional options for the reply
 * @returns An array of sent reply messages
 */
export async function replyLongMessage(
    message: import('discord.js').Message,
    content: string,
    options: any = {}
): Promise<import('discord.js').Message[]> {
    const parts = splitMessage(content);
    const messages: import('discord.js').Message[] = [];
    
    for (let i = 0; i < parts.length; i++) {
        // Only use reply reference for the first message to avoid multiple notifications
        let replyOptions: any;
        if (i === 0) {
            replyOptions = options;
        } else {
            const { files: _files, attachments: _attachments, ...rest } = options || {};
            replyOptions = {
                ...rest,
                failIfNotExists: false,
            };
        }
        
        const sentMessage = await message.reply({
            ...replyOptions,
            content: parts[i]
        });
        
        messages.push(sentMessage);
    }
    
    return messages;
}

export function extractURLs(messageContent: string): string[] {
    // This regular expression is designed to match most common URLs.
    const urlRegex = /https?:\/\/(www\.)?[-a-zA-Z0-9@:%_+.~#?&//=]{2,256}\.[a-z]{2,6}\b([-a-zA-Z0-9@:%_+.~#?&//=]*)/gi;

    // Use the match method to find all the matches in the given message content.
    const urls = messageContent.match(urlRegex);

    // If there are URLs found, return them; otherwise, return an empty array.
    return urls ? urls : [];
}

export function extractURLsAndValidateExtensions(
    messageContent: string, 
    extensions: string[]
): { validURLs: string[], invalidURLs: string[] } {
    // Join the extensions into a string to insert into the regex pattern
    // URL regex with a group for possible filenames at the end
    const urlRegex = /https?:\/\/(www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_\+.~#?&//=]*)/gi;

    // Iterate over all matches and separate valid from invalid URLs
    const validURLs: string[] = [];
    const invalidURLs: string[] = [];
    let match;

    while ((match = urlRegex.exec(messageContent)) !== null) {
        const url = match[0];

        const extensionRegex = /\/(\w+)\.(\w{3,4})($|\?)/i;

        const extensionMatch = url.match(extensionRegex);

        if (extensionMatch && extensionMatch.length >= 3) {
            const fileExtension = extensionMatch[2].toLowerCase();
            if (extensions.includes(fileExtension)) {
                validURLs.push(url);
            } else {
                invalidURLs.push(url);
            }
        } else {
            // No recognizable file extension - not an image URL
            invalidURLs.push(url);
        }
    }

    return {
        validURLs,
        invalidURLs,
    }
};

export function monthDurationToSeconds(months: string): number {
    const now = moment();
    const futureDate = moment().add(months, 'months');
    return futureDate.unix() - now.unix();
}

export function getImageURLsFromMessage(
    msg: Message,
    repliedMessage?: Message,
    options: { includeEmbeds?: boolean; requireSupportedAttachments?: boolean } = {},
): string[] {
    const urlSet = new Set<string>();
    const supportedExtensions = ['png', 'gif', 'jpg', 'jpeg', 'webp'];
    const supportedMimeTypes = ['image/png', 'image/gif', 'image/jpeg', 'image/webp'];

    function processMessage(message: Message) {
        if (!canProcessMessage(message)) return;
        // Check attachments
        message.attachments.forEach((attachment) => {
            if (isTweetPreviewFile(message, attachment.name)) return;
            const mime = attachment.contentType?.split(';')[0].trim().toLowerCase();
            const extension = attachment.name?.split('.').pop()?.toLowerCase();
            if (mime?.startsWith('image/') && !supportedMimeTypes.includes(mime) && options.requireSupportedAttachments) {
                throw new Error(`Image ${urlSet.size + 1} must be a PNG, JPEG, WebP or GIF file.`);
            }
            if ((mime && supportedMimeTypes.includes(mime)) || (extension && supportedExtensions.includes(extension))) {
                urlSet.add(attachment.url);
            }
        });

        // Link previews are useful for image-only commands, but callers that
        // need browsing should not mistake their artwork for an attached image.
        if (options.includeEmbeds !== false) {
            for (const url of tweetPreviewImages(message)) urlSet.add(url);
            message.embeds.forEach((embed) => {
                if (embed.image?.url) urlSet.add(embed.image.url);
                if (embed.thumbnail?.url) urlSet.add(embed.thumbnail.url);
            });
        }

        // Extract URLs from content
        const { validURLs } = extractURLsAndValidateExtensions(
            message.content,
            supportedExtensions,
        );
        validURLs.forEach((url) => urlSet.add(url));
    }

    processMessage(msg);
    if (repliedMessage) {
        processMessage(repliedMessage);
    }

    return Array.from(urlSet);
}
