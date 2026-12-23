import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type PlanProvider = 'openai' | 'anthropic';
export type PlanPart = { type: 'text'; text: string } | {
    type: 'image'; source: { type: 'base64'; media_type: string; data: string };
};
export interface PlanRequest {
    model: string;
    task: 'chat' | 'image' | 'text';
    instructions: string;
    content: PlanPart[];
    effort?: 'low' | 'medium' | 'high';
    schema?: Record<string, unknown>;
    size?: string;
    transparent?: boolean;
}
export interface PlanResult {
    text: string;
    png?: string;
    usage: {
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens: number;
        cacheWriteTokens: number;
        webSearches: number;
    };
}
export type PlanCall = (job: PlanRequest, signal?: AbortSignal) => Promise<PlanResult>;
export type PersonalPlan = Partial<Record<PlanProvider, PlanCall>>;

// The only messages the workstation may send back on failure. Do not display CLI logs,
// local paths, Discord input, configuration, or provider diagnostics in a public reply.
const errors = {
    offline: 'The personal plan worker is offline. No API retry was made.',
    busy: 'The personal plan worker is busy. Try again shortly.',
    auth: 'The personal plan needs a subscription login on the worker computer.',
    quota: 'The personal plan has reached its usage limit. Try again after it resets.',
    cancelled: 'The personal plan request was cancelled or timed out.',
    invalid: 'The personal plan could not accept this request.',
    failed: 'The personal plan did not complete this request. No API retry was made.',
};
export class PlanError extends Error {
    constructor(readonly code: keyof typeof errors) {
        super(errors[code]);
        this.name = 'PlanError';
    }
}

export const planFolder = join(homedir(), '.config', 'dave-plan');
const maxResponse = 36 * 1024 * 1024;
const maxRequest = 96 * 1024 * 1024;

// Only a private Unix socket is reachable from the bot. No account secrets travel over SSH.
export function planCall(provider: PlanProvider, socketPath: string): PlanCall {
    return (job, signal) => new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new PlanError('cancelled'));
        const body = Buffer.from(JSON.stringify({ ...job, provider }));
        if (body.length > maxRequest) return reject(new PlanError('invalid'));
        const req = request({
            socketPath, path: '/v1/run', method: 'POST', agent: false,
            headers: { 'Content-Type': 'application/json', 'Content-Length': body.length },
        });
        const cancel = () => req.destroy(new PlanError('cancelled'));
        const timeout = setTimeout(cancel, 600_000);
        signal?.addEventListener('abort', cancel, { once: true });
        req.on('close', () => {
            clearTimeout(timeout);
            signal?.removeEventListener('abort', cancel);
        });
        req.on('error', error => reject(error instanceof PlanError ? error : new PlanError('offline')));
        req.on('response', async res => {
            try {
                const chunks: Buffer[] = [];
                let size = 0;
                for await (const chunk of res) {
                    size += chunk.length;
                    if (size > maxResponse) throw new PlanError('failed');
                    chunks.push(chunk);
                }
                const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                if (res.statusCode !== 200) {
                    throw new PlanError(typeof result?.error === 'string'
                        && Object.prototype.hasOwnProperty.call(errors, result.error) ? result.error : 'failed');
                }
                if (!result?.usage || typeof result.text !== 'string'
                    || (result.png !== undefined && typeof result.png !== 'string')
                    || (!result.text.trim() && !result.png)
                    || (job.task === 'image' && !result.png)) throw new PlanError('failed');
                resolve(result);
            } catch (error) {
                reject(error instanceof PlanError ? error : new PlanError('failed'));
            }
        });
        req.end(body);
    });
}

// Read once at startup. A disconnected workstation must never change routing back to API billing.
export function loadPersonalPlan(folder = planFolder): PersonalPlan | undefined {
    let raw: string;
    try { raw = readFileSync(join(folder, 'providers.json'), 'utf8'); }
    catch (error: any) {
        if (error.code === 'ENOENT') return undefined;
        throw error;
    }
    const providers = JSON.parse(raw);
    if (!Array.isArray(providers) || !providers.length || !providers.every(p => p === 'openai' || p === 'anthropic')) {
        throw new Error('Invalid personal plan providers.json. Choose openai and/or anthropic.');
    }
    const socket = join(folder, 'worker.sock');
    return Object.fromEntries(providers.map(provider => [provider, planCall(provider, socket)]));
}

const personalPlan = loadPersonalPlan();
export function planForOwner(
    owner: string, requester: string, platform = 'discord', plan = personalPlan,
): PersonalPlan | undefined {
    return platform === 'discord' && /^[0-9]{15,21}$/.test(owner) && owner === requester ? plan : undefined;
}
