import { AsyncLocalStorage } from 'node:async_hooks';

import { Database } from 'sqlite3';
import { Message } from 'discord.js';
import moment from 'moment';

import { insertQuery } from './Database.js';

export interface TokenSpendContext {
    userId: string;
    channelId: string;
    guildId: string | null;
    command: string;
}

/* Token counts for a single AI API call. `inputTokens` must EXCLUDE cached
 * tokens - providers that report cached tokens as part of their input count
 * (OpenAI, Gemini, xAI) should subtract them before recording. */
export interface TokenSpendUsage {
    model: string;
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    images?: number;
    webSearches?: number;
    audioSeconds?: number;
    /* Exact USD cost reported by the provider. Takes precedence over the
     * pricing table estimate when present. */
    costOverride?: number;
}

export interface ExternalTokenSpendMetadata {
    eventId: string;
    sourceJobId: string;
    stage: string;
    attempt: number;
    serviceTier: string | null;
    outcome: string;
}

/* USD prices. Token prices are per million tokens; images, web searches, and
 * audio minutes are priced per unit. Prices are current as of September 2026.
 * Models missing from this table still have their usage recorded at $0. */
export interface ModelPricing {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
    perImage?: number;
    perWebSearch?: number;
    perAudioMinute?: number;
}

const MODEL_PRICING: Record<string, ModelPricing> = {
    'claude-fable-5-2': {
        input: 8,
        output: 40,
        cacheRead: 0.2,
        cacheWrite: 10,
        perWebSearch: 0.01,
    },
    'claude-opus-5-5': {
        input: 4,
        output: 20,
        cacheRead: 0.2,
        cacheWrite: 5,
        perWebSearch: 0.01,
    },
    'claude-opus-5': {
        input: 5,
        output: 25,
        cacheRead: 0.5,
        cacheWrite: 6.25,
        perWebSearch: 0.01,
    },
    /* Retained for historical/default fallback responses. */
    'claude-fable-5': {
        input: 10,
        output: 50,
        cacheRead: 1,
        cacheWrite: 12.5,
        perWebSearch: 0.01,
    },
    'claude-opus-4-8': {
        input: 5,
        output: 25,
        cacheRead: 0.5,
        cacheWrite: 6.25,
        perWebSearch: 0.01,
    },
    'gpt-5.6-sol': {
        input: 4,
        output: 20,
        cacheRead: 0.4,
        /* image_generation tool output, medium quality estimate */
        perImage: 0.04,
    },
    'gpt-6.2-sol': {
        input: 2,
        output: 10,
        cacheRead: 0.1,
        cacheWrite: 2.5,
        /* GPT Image 2.6 kept GPT Image 2.5's rates. */
        perImage: 0.04,
    },
    'gpt-6-sol': {
        input: 2,
        output: 10,
        cacheRead: 0.2,
        cacheWrite: 2.5,
        /* Same image_generation tool output estimate as GPT-5.6 Sol. */
        perImage: 0.04,
    },
    'gpt-transcribe': {
        input: 0,
        output: 0,
        perAudioMinute: 0.0045,
    },
    'grok-4.7': {
        input: 2,
        output: 6,
        cacheRead: 0.5,
    },
    'grok-4.6': {
        input: 2,
        output: 6,
        cacheRead: 0.5,
    },
    'grok-4.5': {
        input: 2,
        output: 6,
        cacheRead: 0.3,
    },
    'grok-imagine-image': {
        input: 0,
        output: 0,
        perImage: 0.02,
    },
    'grok-imagine-image-2.0': {
        input: 0,
        output: 0,
        /* 1K medium quality */
        perImage: 0.06,
    },
    /* Gemini 4 list price from December 1, 2026. */
    'gemini-4-carbon': {
        input: 4,
        output: 20,
        cacheRead: 0.4,
    },
    'gemini-3.8-flash': {
        /* Introductory pricing through December 31, 2026. */
        input: 0.75,
        output: 3.75,
        cacheRead: 0.075,
    },
    'gemini-3.7-flash': {
        /* Introductory pricing through December 31, 2026. */
        input: 0.75,
        output: 3.75,
        cacheRead: 0.075,
    },
    'gemini-3.5-flash-lite': {
        input: 0.30,
        output: 2.50,
        cacheRead: 0.03,
    },
    // Nano Banana 3 kept 2.1's 1K-4K prices; Discord requests 1K output.
    'gemini-nano-banana-3': {
        input: 1.5,
        output: 7.5,
        perImage: 0.0336,
    },
    // Nano Banana 2.1; video keyframes request 1K output.
    'gemini-nano-banana-2.1': {
        input: 1.5,
        output: 7.5,
        perImage: 0.0336,
    },
    'gemini-3-pro-image': {
        input: 2,
        output: 12,
        perImage: 0.12,
    },
};

const ONE_MILLION = 1_000_000;

const tokenSpendStorage = new AsyncLocalStorage<TokenSpendContext>();

let tokenSpendDb: Database | undefined;

export function initTokenSpend(db: Database): void {
    tokenSpendDb = db;
}

export async function runWithTokenSpendContext<T>(
    msg: Message,
    command: string,
    callback: () => Promise<T> | T,
): Promise<T> {
    const context: TokenSpendContext = {
        userId: msg.author.id,
        channelId: msg.channel.id,
        guildId: msg.guild?.id ?? null,
        command,
    };

    return tokenSpendStorage.run(context, async () => callback());
}

/* API responses report resolved model ids that may carry a version suffix,
 * e.g. 'grok-4.6-2026-08-01' or another dated snapshot. Match on the longest pricing
 * key the reported model starts with. */
export function resolveModelPricing(model: string): ModelPricing | undefined {
    let bestKey: string | undefined;

    for (const key of Object.keys(MODEL_PRICING)) {
        if (model.startsWith(key) && (!bestKey || key.length > bestKey.length)) {
            bestKey = key;
        }
    }

    return bestKey !== undefined
        ? MODEL_PRICING[bestKey]
        : undefined;
}

export function estimateTokenSpendCost(usage: TokenSpendUsage): number {
    if (usage.costOverride !== undefined) {
        return usage.costOverride;
    }

    const pricing = resolveModelPricing(usage.model);

    if (!pricing) {
        return 0;
    }

    const inputCost = (usage.inputTokens ?? 0) * pricing.input / ONE_MILLION;
    const outputCost = (usage.outputTokens ?? 0) * pricing.output / ONE_MILLION;
    const cacheReadCost = (usage.cacheReadTokens ?? 0) * (pricing.cacheRead ?? pricing.input) / ONE_MILLION;
    const cacheWriteCost = (usage.cacheWriteTokens ?? 0) * (pricing.cacheWrite ?? pricing.input) / ONE_MILLION;
    const imageCost = (usage.images ?? 0) * (pricing.perImage ?? 0);
    const webSearchCost = (usage.webSearches ?? 0) * (pricing.perWebSearch ?? 0);
    const audioCost = (usage.audioSeconds ?? 0) / 60 * (pricing.perAudioMinute ?? 0);

    return inputCost + outputCost + cacheReadCost + cacheWriteCost + imageCost + webSearchCost + audioCost;
}

/* Record the token usage of a single AI API call. Attribution (user, channel,
 * command) comes from the context set up when the command was dispatched.
 * Fire and forget - failures are logged, never thrown. */
export function recordTokenSpend(usage: TokenSpendUsage): void {
    const context = tokenSpendStorage.getStore();

    if (!context) {
        console.warn(`[TokenSpend] No command context for ${usage.model} usage, skipping record`);
        return;
    }

    if (!tokenSpendDb) {
        console.warn(`[TokenSpend] Database not initialized, skipping record`);
        return;
    }

    void insertTokenSpend(context, usage).catch((err) => {
        console.warn(`[TokenSpend] Failed to record usage: ${(err as any).toString()}`);
    });
}

async function insertTokenSpend(
    context: TokenSpendContext,
    usage: TokenSpendUsage,
    external?: ExternalTokenSpendMetadata,
): Promise<void> {
    if (!tokenSpendDb) throw new Error('Token-spend database is not initialized.');
    await insertQuery(
        `INSERT INTO token_usage
            (user_id, channel_id, guild_id, command, model, input_tokens,
             output_tokens, cache_read_tokens, cache_write_tokens, images, web_searches,
             cost, external_event_id, source_job_id, stage, attempt, service_tier, outcome, timestamp)
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        tokenSpendDb,
        [
            context.userId,
            context.channelId,
            context.guildId,
            context.command,
            usage.model,
            usage.inputTokens ?? 0,
            usage.outputTokens ?? 0,
            usage.cacheReadTokens ?? 0,
            usage.cacheWriteTokens ?? 0,
            usage.images ?? 0,
            usage.webSearches ?? 0,
            estimateTokenSpendCost(usage),
            external?.eventId ?? null,
            external?.sourceJobId ?? null,
            external?.stage ?? null,
            external?.attempt ?? null,
            external?.serviceTier ?? null,
            external?.outcome ?? null,
            moment.utc().format('YYYY-MM-DD HH:mm:ss'),
        ],
    );
}

export async function recordExternalTokenSpend(
    context: TokenSpendContext,
    usage: TokenSpendUsage,
    metadata: ExternalTokenSpendMetadata,
): Promise<void> {
    if (!tokenSpendDb) throw new Error('Token-spend database is not initialized.');
    try {
        await insertTokenSpend(context, usage, metadata);
    } catch (error: any) {
        if (/UNIQUE constraint failed: token_usage\.external_event_id/.test(String(error?.message || error))) {
            return;
        }
        throw error;
    }
}
