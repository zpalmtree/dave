import { createHash } from 'crypto';
import { requestedVideoDurationSeconds } from './VideoProtocol.js';

// Version 3 workers can plan, compose opening images, and review locally.
export const VIDEO_RECOVERY_VERSION = 3;
export const VIDEO_RECOVERY_MAX_FAILURES = 3;
export const VIDEO_RECOVERY_MAX_RENDER_ATTEMPTS = 2;

/** Persisted budgets survive reconnects and broker/worker restarts. */
export function recoveryLimitReached(state: any): boolean {
    return Number(state?.waits || 0) >= VIDEO_RECOVERY_MAX_FAILURES
        || Object.values(state?.checkpoint?.scenes || {}).some((scene: any) =>
            !scene.video_accepted && !scene.pending_video && !scene.render_interrupted
            && (Number(scene.cycles || 0) > 0
                || Number(scene.video_attempts || 0) >= VIDEO_RECOVERY_MAX_RENDER_ATTEMPTS));
}
export interface VideoRecoveryContract {
    version: 1;
    prompt: string;
    analysis: Record<string, any>;
    segments: any[];
    notice: string;
    use_source_images: boolean;
    source_reference_required?: boolean;
    original_first_frame?: boolean;
    /** Set when the frontier planner rejected the request and local Qwen planned it. */
    planner?: 'local';
    local_reason?: string;
}

export function recoveryHash(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function normalizedRecoverySpeech(value: unknown): string {
    return String(value || '').normalize('NFKC').toLowerCase()
        // Spanish spelling marks may be supplied by the planner or transcriber.
        // Fold vowel accents only: distinct letters such as ñ must still match.
        .replace(/[áéíóúü]/g, vowel => vowel.normalize('NFD')[0])
        .replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
}

export function recoveryDialogue(plan: any): any[] {
    return (plan?.segments || []).flatMap((segment: any) =>
        (segment.shots || []).flatMap((shot: any) => shot.dialogue || []));
}

export class UnapprovedLocalRecoveryPlanError extends Error {}

/** A policy refusal may replace requested speech with placeholders or a rewritten line.
 * Only its verbatim text actually present in the request can bind local fulfillment.
 * The local analysis and fidelity check remain responsible for the complete request.
 */
function localRecoveryDialogueAnalysis(analysis: any, prompt: string): any {
    const handling = analysis?.frontier_handling;
    if (handling?.disposition !== 'reject' || handling?.reason_code !== 'provider_policy') return analysis;
    const brief = ` ${normalizedRecoverySpeech(prompt)} `;
    const lines = (analysis.dialogue_contract?.lines || []).filter((line: any) => {
        const text = normalizedRecoverySpeech(line?.text);
        return line?.verbatim && text && brief.includes(` ${text} `);
    });
    return { dialogue_contract: { mode: lines.length ? 'verbatim' : 'none', lines } };
}

function requireProtectedRecoveryDialogue(plan: any, analyses: any[], prompt: string): void {
    const actual = normalizedRecoverySpeech(recoveryDialogue(videoPlanBeforeDurationCut(plan)).map(line => line.text).join(' '));
    for (const analysis of analyses) {
        const contract = localRecoveryDialogueAnalysis(analysis, prompt)?.dialogue_contract;
        if (!contract || contract.mode === 'none') continue;
        if (!actual) throw new UnapprovedLocalRecoveryPlanError('Required dialogue is missing from the local screenplay.');
        let cursor = 0;
        for (const line of contract.lines || []) {
            if (!line?.verbatim) continue;
            const required = normalizedRecoverySpeech(line.text);
            const index = actual.indexOf(required, cursor);
            if (required && index < 0) {
                throw new UnapprovedLocalRecoveryPlanError('Approved dialogue was lost during local planning.');
            }
            cursor = index + required.length;
        }
    }
}

/** A silent physical beat between two lines of one shot (dialogue.beat_before). */
export const VIDEO_DIALOGUE_BEAT_SECONDS = 0.6;
const DIALOGUE_BEAT_MAX_CHARACTERS = 200;

/**
 * The beat performed before a later line in its shot, or ''. Matches
 * video_gen.dialogue_beat: a beat before a shot's first line belongs in shot.visual,
 * and one that quotes wording would be voiced, so both are ignored.
 */
export function dialogueBeat(line: any, indexInShot: number): string {
    if (indexInShot <= 0) return '';
    const beat = String(line?.beat_before || '').replace(/\s+/g, ' ').trim().replace(/[.;,:]+$/, '');
    if (!beat || /["\u201c\u201d<>]/.test(beat)) return '';
    return beat.slice(0, DIALOGUE_BEAT_MAX_CHARACTERS).trimEnd();
}

function shotBeats(lines: any[]): number {
    return lines.filter((line, index) => String(line?.text || '').trim() && dialogueBeat(line, index)).length;
}

function speechSeconds(lines: any[], beats = shotBeats(lines)): number {
    // Keep this estimate in sync with video_gen.dialogue_floor_seconds. The
    // renderer validates approved plans too, including their final cut points.
    // `lines` is one shot's dialogue unless the caller counts beats per shot.
    const spoken = lines.filter(line => String(line.text || '').trim());
    if (!spoken.length) return 0;
    return beats * VIDEO_DIALOGUE_BEAT_SECONDS + spoken.reduce((total, line) => {
        const text = String(line.text);
        const fast = /\b(?:fast|rapid|double[- ]?time|rap|rapping)\b/i.test(String(line.delivery || ''));
        return total + (text.match(/[\p{L}\p{N}_][\p{L}\p{N}_'-]*/gu) || []).length / ((fast ? 220 : 140) / 60)
            + (text.match(/[,;]/g) || []).length * (fast ? 0.12 : 0.25)
            // A run such as "..." or "?!" is one pause, not one per mark.
            + (text.match(/[.!?\u2026]+/g) || []).length * (fast ? 0.20 : 0.45);
    }, 1.25 + Math.max(0, spoken.length - 1) * 0.4);
}

function segmentSpeechSeconds(shots: any[]): number {
    return speechSeconds(shots.flatMap((shot: any) => shot.dialogue || []),
        shots.reduce((total: number, shot: any) => total + shotBeats(shot.dialogue || []), 0));
}

export function videoDialogueFloorSeconds(segment: any): number {
    return segmentSpeechSeconds(segment?.shots || []);
}

/** A shot's physical place, or '' when the planner gave none (older and fallback plans). */
function shotLocation(shot: any): string {
    return String(shot?.location || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function locationChanges(shots: any[]): boolean {
    const places = shots.map(shotLocation).filter(Boolean);
    return places.some(place => place !== places[0]);
}

/** Words that open a new clause, used as fallback split points for an unpunctuated line. */
const CLAUSE_OPENERS = /^(?:so|and|but|because|cause|cuz|'cause|that|which|who|when|while|until|then|or|if|since|like)$/i;

const STAGING_BLOCK = /\s*Dialogue staging: [\s\S]*? End dialogue staging\./g;

const CONTINUATION_HOLD = 'The same take continues from the previous moment in the same framing, pose, and setting: '
    + 'the speaker keeps talking with synchronized mouth movement and small natural head and hand movement.';

function visualStaging(visual: string): string {
    return (visual.match(STAGING_BLOCK) || []).map(block => block.trim()).join(' ');
}

function withVisualStaging(visual: string, staging: string): string {
    return staging ? `${visual} ${staging}` : visual;
}

/**
 * Share a shot's visual sentences across the pieces of its split dialogue, in order and in
 * proportion to each piece's speech, so the action plays out once across the pieces. The first
 * piece always keeps the opening sentence; a piece left with no sentence gets ''. Generated
 * dialogue staging is removed here and re-attached to every piece by the caller.
 */
function distributeVisual(visual: string, weights: number[]): string[] {
    const sentences = visual.replace(STAGING_BLOCK, '').trim()
        .split(/(?<=[.!?])\s+(?=[\p{Lu}"'“(])/u).filter(Boolean);
    const total = weights.reduce((sum, weight) => sum + weight, 0) || weights.length;
    const result: string[] = [];
    let start = 0;
    let cumulative = 0;
    for (const [index, weight] of weights.entries()) {
        cumulative += weight || (total / weights.length);
        const end = index === weights.length - 1 ? sentences.length
            : Math.min(sentences.length, Math.max(start + (index === 0 ? 1 : 0),
                Math.round(sentences.length * cumulative / total)));
        result.push(sentences.slice(start, end).join(' '));
        start = end;
    }
    return result;
}

/**
 * Allocate legal render windows without deleting dialogue or story beats. A change of
 * shot location also starts a new scene: H3 invents an unanchored in-clip location from
 * text alone and drifts toward cartoon rendering, while a new scene gets its own opening.
 */
export function repairVideoTiming(plan: any, maximum: number, minimum: number): void {
    if (!Array.isArray(plan?.segments)) return;
    const repaired: any[] = [];
    const oldIndexes: number[] = [];
    for (const [originalIndex, original] of plan.segments.entries()) {
        if (!Array.isArray(original?.shots) || !original.shots.length) continue;
        oldIndexes[originalIndex] = repaired.length + 1;
        const segmentSpeech = segmentSpeechSeconds(original.shots);
        const relocated = locationChanges(original.shots);
        if (!relocated && original.shots.length <= 4 && Number(original.target_seconds) >= minimum
            && Number(original.target_seconds) <= maximum && segmentSpeech <= Number(original.target_seconds)
            && segmentSpeech <= Number(original.output_seconds ?? original.target_seconds)
            && original.shots.every((shot: any) => speechSeconds(shot.dialogue || []) <= Number(shot.duration_seconds))) {
            repaired.push(original);
            continue;
        }
        const pieces: any[] = [];
        const authoredCuts = new Set<any>();
        for (const [shotIndex, shot] of original.shots.entries()) {
            const lines = Array.isArray(shot.dialogue) ? shot.dialogue : [];
            const batches: any[][] = [[]];
            for (const line of lines) {
                let words = String(line.text || '').trim().split(/\s+/).filter(Boolean);
                const parts: any[] = [];
                const fits = (slice: string[]) => speechSeconds([{ ...line,
                    text: slice.join(' '), spoken_text: undefined }]) <= maximum - 0.5;
                const greedy = (from: string[]) => {
                    let count = 1;
                    while (count < from.length && fits(from.slice(0, count + 1))) count++;
                    return count;
                };
                while (words.length) {
                    let count = greedy(words);
                    if (count < words.length) {
                        // Never delete words to satisfy the renderer's duration limit. Balance the
                        // pieces instead of packing the first one full: greedy packing left
                        // f58476ba's final word "year" alone in a padded 5.5 s scene.
                        let needed = 0;
                        for (let rest = words; rest.length; rest = rest.slice(greedy(rest))) needed++;
                        const even = Math.ceil(words.length / needed);
                        const low = Math.max(1, Math.ceil(even * 0.6));
                        const high = Math.min(count, Math.ceil(even * 1.4));
                        const rank = (boundary: number) => /[.!?;,:]$/.test(words[boundary - 1]) ? 0
                            : CLAUSE_OPENERS.test(words[boundary] || '') ? 1 : 2;
                        let best = Math.min(count, even);
                        for (let boundary = low; boundary <= high; boundary++) {
                            const better = rank(boundary) - rank(best)
                                || Math.abs(boundary - even) - Math.abs(best - even);
                            if (better < 0) best = boundary;
                        }
                        count = best;
                    }
                    const part = { ...line, text: words.slice(0, count).join(' ') };
                    if (part.text !== line.text) delete part.spoken_text;
                    if (parts.length) delete part.beat_before;
                    parts.push(part);
                    words = words.slice(count);
                }
                for (const part of parts) {
                    const batch = batches[batches.length - 1];
                    if (batch.length && speechSeconds([...batch, part]) > maximum - 0.5) batches.push([]);
                    batches[batches.length - 1].push(part);
                }
            }
            const visuals = typeof shot.visual === 'string' && batches.length > 1
                ? distributeVisual(shot.visual, batches.map(batch => speechSeconds(batch)))
                : null;
            for (const [batchIndex, batch] of batches.entries()) {
                const authored = Number(shot.duration_seconds) || minimum;
                const seconds = Math.max(0.5, Math.min(maximum, authored / batches.length), speechSeconds(batch));
                const cleanedBatch = batchIndex > 0 && batch[0]?.beat_before !== undefined
                    ? [{ ...batch[0], beat_before: undefined }, ...batch.slice(1)]
                    : batch;
                if (cleanedBatch[0] && cleanedBatch[0].beat_before === undefined) delete cleanedBatch[0].beat_before;
                let visual = visuals ? visuals[batchIndex] : shot.visual;
                if (batchIndex > 0 && typeof visual === 'string') {
                    const stripped = visual
                        .replace(/^\s*(?:Opens?|Begins?|Starts?)\s+(?:on|from)\s+the\s+(?:exact\s+)?(?:supplied|reference|opening|source)\s+(?:frame|image)\.\s*/i, '')
                        .replace(/^\s*From\s+00:00\.000\s+(?:to|until)\s+00:00\.\d+\s+[^.]+\.\s*(?:Then,?\s*)?/i, '')
                        .trim();
                    // A later piece continues from the previous piece's final frame, so it gets
                    // only its share of the shot's action; repeating the whole visual made the
                    // renderer replay the opening reveal (f58476ba).
                    visual = withVisualStaging(stripped
                        ? `The same take continues: ${stripped.replace(/^(\p{Ll})/u, ch => ch.toLocaleUpperCase())}`
                        : CONTINUATION_HOLD, visualStaging(shot.visual));
                } else if (visuals && typeof visual === 'string') {
                    visual = withVisualStaging(visual, visualStaging(shot.visual));
                }
                const piece = { ...shot, visual, duration_seconds: Math.min(maximum, seconds), dialogue: cleanedBatch };
                // Only the first piece still starts where the authored shot does.
                if (batchIndex > 0) delete piece.starting_pose;
                if (shotIndex > 0 && batchIndex === 0
                    && (shot.camera_transition !== 'continuous'
                        || shotLocation(shot) !== shotLocation(original.shots[shotIndex - 1]))) authoredCuts.add(piece);
                pieces.push(piece);
            }
        }
        let shots: any[] = [];
        const flush = () => {
            if (!shots.length) return;
            const authored = shots.reduce((sum, shot) => sum + shot.duration_seconds, 0);
            const target = Math.max(minimum, authored);
            const result = { ...original, shots, target_seconds: target };
            delete result.output_seconds;
            const first = repaired.length + 1 === oldIndexes[originalIndex];
            if (relocated) {
                // Render at least the minimum, but keep a short relocated beat short in the cut.
                if (authored < target) result.output_seconds = Math.max(0.5, authored);
                if (!first) result.overlay_label = 'N/A';
            }
            result.transition = repaired.length === 0 ? 'start'
                : first ? original.transition
                    : authoredCuts.has(shots[0]) ? 'cut' : 'continue';
            repaired.push(result);
            shots = [];
        };
        for (const piece of pieces) {
            if (shots.length && (shots.length >= 4
                || (relocated && shotLocation(piece)
                    && shotLocation(piece) !== (shots.map(shotLocation).find(Boolean) || shotLocation(piece)))
                || shots.reduce((sum, shot) => sum + shot.duration_seconds, 0) + piece.duration_seconds > maximum)) flush();
            shots.push(piece);
        }
        flush();
    }
    plan.segments = repaired;
    if (Array.isArray(plan.segment_keyframes)) {
        plan.segment_keyframes = plan.segment_keyframes.map((frame: any) => ({
            ...frame, segment_index: oldIndexes[Number(frame.segment_index) - 1],
        })).filter((frame: any) => frame.segment_index > 1);
    }
}

export const H3_SEGMENT_SPLIT_THRESHOLD_SECONDS = 11;

/**
 * Split H3 segments longer than the threshold at their most balanced shot boundary, recursively,
 * keeping every piece at or above the minimum. H3 sampling cost per frame grows with segment
 * length, so this cut render GPU 15% on the plans it changed, with the same footage, dialogue
 * and story (segment-split A/B, 2026-11-04). An authored camera cut opens a new scene with its
 * own opening image; a continuous camera move continues from the previous final frame.
 */
export function splitLongVideoSegments(plan: any, threshold = H3_SEGMENT_SPLIT_THRESHOLD_SECONDS, minimum = 5): number {
    if (!Array.isArray(plan?.segments)) return 0;
    const tolerance = 1e-6;
    const shotSeconds = (shots: any[]) => shots.reduce((sum, shot) => sum + Number(shot.duration_seconds), 0);
    const splitOnce = (segment: any): any[] | null => {
        const shots: any[] = Array.isArray(segment.shots) ? segment.shots : [];
        const target = Number(segment.target_seconds);
        let best: { index: number; left: number; right: number; worst: number } | null = null;
        for (let index = 1; index < shots.length; index++) {
            const left = shotSeconds(shots.slice(0, index));
            const right = target - left;
            if (left + tolerance < minimum || right + tolerance < minimum) continue;
            const worst = Math.max(left, right);
            if (!best || worst < best.worst - tolerance) best = { index, left, right, worst };
        }
        if (!best) return null;
        const hasOutput = segment.output_seconds !== undefined && segment.output_seconds !== null;
        const trimmed = hasOutput ? target - Number(segment.output_seconds) : 0;
        // Any trim belongs to the end of the original segment, so it moves to the last piece.
        if (trimmed > tolerance && best.right - trimmed < 0.5) return null;
        const first = { ...segment, shots: shots.slice(0, best.index), target_seconds: best.left };
        const second = { ...segment, shots: shots.slice(best.index), target_seconds: best.right,
            transition: shots[best.index].camera_transition === 'continuous' ? 'continue' : 'cut' };
        if (hasOutput) {
            first.output_seconds = best.left;
            second.output_seconds = best.right - trimmed;
        } else {
            delete first.output_seconds;
            delete second.output_seconds;
        }
        if (second.overlay_label !== undefined) second.overlay_label = 'N/A';
        return [first, second];
    };
    const segments: any[] = [];
    const oldIndexes: number[] = [];
    let splits = 0;
    const visit = (segment: any) => {
        const pieces = Number(segment.target_seconds) > threshold + tolerance ? splitOnce(segment) : null;
        if (!pieces) {
            segments.push(segment);
            return;
        }
        splits++;
        pieces.forEach(visit);
    };
    for (const [originalIndex, segment] of plan.segments.entries()) {
        oldIndexes[originalIndex] = segments.length + 1;
        visit(segment);
    }
    if (!splits) return 0;
    segments[0].transition = 'start';
    plan.segments = segments;
    if (Array.isArray(plan.segment_keyframes)) {
        plan.segment_keyframes = plan.segment_keyframes.map((frame: any) => ({
            ...frame, segment_index: oldIndexes[Number(frame.segment_index) - 1],
        })).filter((frame: any) => frame.segment_index > 1);
    }
    plan.runtime_segment_split_count = splits;
    return splits;
}

export const VIDEO_AUTOMATIC_LIMIT_SECONDS = 120;

/** Keep complete opening segments; preserve the omitted tail for fidelity checks and diagnostics. */
export function truncateAutomaticVideoPlan(plan: any, requestedSeconds?: number | null): void {
    if (requestedSeconds != null || plan.duration_truncation) return;
    const segments = plan.segments || [];
    let seconds = 0;
    let count = 0;
    for (const segment of segments) {
        const target = Number(segment.target_seconds);
        if (!Number.isFinite(target) || target <= 0) throw new Error('Invalid screenplay duration.');
        if (seconds + target > VIDEO_AUTOMATIC_LIMIT_SECONDS + 1e-6) break;
        seconds += target;
        count++;
    }
    if (count === segments.length) return;
    if (!count) throw new Error('No complete screenplay segment fits the automatic duration limit.');
    const retained = segments.slice(0, count);
    plan.duration_truncation = {
        retained_sha256: recoveryHash(retained),
        omitted_segments: segments.slice(count),
        original_segment_keyframes: plan.segment_keyframes,
    };
    plan.segments = retained;
    if (Array.isArray(plan.segment_keyframes)) {
        plan.segment_keyframes = plan.segment_keyframes.filter((frame: any) => frame.segment_index <= count);
    }
    delete plan.recovery_extended;
    plan.generation_notice = [String(plan.generation_notice || '').trim(),
        `This video keeps the first ${Number(seconds.toFixed(1))} seconds of planned footage; `
        + `the rest of the story was omitted to fit the ${VIDEO_AUTOMATIC_LIMIT_SECONDS}-second limit.`,
    ].filter(Boolean).join(' ');
}

/** Reconstruct only a verified, unchanged opening cut, never an arbitrary missing-dialogue waiver. */
export function videoPlanBeforeDurationCut(plan: any): any {
    const cut = plan?.duration_truncation;
    if (!cut) return plan;
    const seconds = (plan.segments || []).reduce((sum: number, segment: any) => sum + Number(segment.target_seconds), 0);
    const omitted = cut.omitted_segments;
    if (!Array.isArray(omitted) || !omitted.length || !plan.segments?.length
        || cut.retained_sha256 !== recoveryHash(plan.segments)
        || !Number.isFinite(seconds) || seconds <= 0 || seconds > VIDEO_AUTOMATIC_LIMIT_SECONDS + 1e-6
        || !(seconds + Number(omitted[0].target_seconds) > VIDEO_AUTOMATIC_LIMIT_SECONDS + 1e-6)) {
        throw new UnapprovedLocalRecoveryPlanError('The duration-limited screenplay is not an unchanged opening sequence.');
    }
    const original = { ...plan, segments: [...plan.segments, ...omitted],
        segment_keyframes: cut.original_segment_keyframes };
    delete original.duration_truncation;
    return original;
}

/** Approval cannot silently authorize omitted content or a different runtime. */
export function requireRecoveryPlanningPolicy(plan: any, requestedSeconds?: number | null): void {
    videoPlanBeforeDurationCut(plan);
    if (plan?.duration_truncation && requestedSeconds != null) {
        throw new UnapprovedLocalRecoveryPlanError('An explicit runtime cannot use an automatic duration cutoff.');
    }
    if (plan?.best_effort_truncated) {
        throw new UnapprovedLocalRecoveryPlanError('The screenplay was truncated; preserve every requested scene and line before rendering.');
    }
    if (requestedSeconds == null) return;
    const total = (plan?.segments || []).reduce((sum: number, segment: any) =>
        sum + Number(segment.output_seconds ?? segment.target_seconds), 0);
    if (!Number.isFinite(total) || Math.abs(total - requestedSeconds) > 0.05) {
        throw new UnapprovedLocalRecoveryPlanError(
            `Duration conflict: this screenplay delivers ${total.toFixed(2)}s, but the requested runtime is ${requestedSeconds}s. `
            + 'Preserve every requested scene and line and replan within the runtime; a longer video needs authorization.');
    }
}

export function approvedRecoveryContract(plan: any, prompt: string, notice = '', useSources = true): VideoRecoveryContract {
    requireRecoveryPlanningPolicy(plan, requestedVideoDurationSeconds(prompt));
    const analysis = plan?.prompt_analysis;
    if (!analysis || analysis.frontier_handling?.disposition !== 'fulfill') {
        throw new Error('Waiting for an approved story before rendering.');
    }
    if (!Array.isArray(plan.segments) || !plan.segments.length || plan.quality_gate_bypassed) {
        throw new Error('Waiting for a screenplay that preserves the approved story.');
    }
    const actual = normalizedRecoverySpeech(recoveryDialogue(videoPlanBeforeDurationCut(plan)).map(line => line.text).join(' '));
    let cursor = 0;
    for (const line of analysis.dialogue_contract?.lines || []) {
        if (!line.verbatim) continue;
        const required = normalizedRecoverySpeech(line.text);
        const index = actual.indexOf(required, cursor);
        if (required && index < 0) throw new Error('Approved dialogue was lost during planning.');
        cursor = index + required.length;
    }
    if (analysis.dialogue_contract?.mode !== 'none' && !actual) throw new Error('Required dialogue is missing.');
    return JSON.parse(JSON.stringify({
        version: 1, prompt, analysis, segments: plan.segments, notice, use_source_images: useSources,
    }));
}

/**
 * The local planner sometimes marks a segment that keeps the same shot as a hard cut.
 * Such a segment should open on the previous clip's last frame rather than on a newly
 * generated image of the same framing, which loses the source's look.
 */
export function continueUnbrokenLocalSegments(plan: any): void {
    for (const [index, segment] of (Array.isArray(plan?.segments) ? plan.segments : []).entries()) {
        if (index === 0 || segment?.transition !== 'cut') continue;
        const opening = String(segment.shots?.[0]?.visual || '').split(/(?<=[.!?])\s/)[0];
        if (/\b(?:remains?|is still|stays?|continues?)\b/i.test(opening)
            && !/\b(?:cuts?|new|elsewhere|meanwhile|later|another|different|flashback)\b/i.test(opening)) {
            segment.transition = 'continue';
        }
    }
}

/**
 * A frontier rejection hands planning to the desktop's local Qwen. Its screenplay
 * becomes the contract; the rejected frontier content decision no longer applies.
 */
export function approvedLocalRecoveryContract(plan: any, prompt: string, reason: string,
    notice = '', useSources = true, frontierAnalysis?: any): VideoRecoveryContract {
    if (!Array.isArray(plan?.segments) || !plan.segments.length
        || plan.segments.some((segment: any) => !Array.isArray(segment?.shots) || !segment.shots.length)) {
        throw new UnapprovedLocalRecoveryPlanError('The local screenplay has no renderable scenes.');
    }
    requireRecoveryPlanningPolicy(plan, requestedVideoDurationSeconds(prompt));
    if (plan.quality_gate_bypassed) {
        const issues = (Array.isArray(plan.quality_gate_issues) ? plan.quality_gate_issues : [])
            .slice(0, 4).map((issue: any) => String(issue).replace(/\s+/g, ' ').slice(0, 400)).join('; ');
        const attempts = Number(plan.planner?.screenplay_attempts);
        throw new UnapprovedLocalRecoveryPlanError('The local screenplay failed its quality gate'
            + (Number.isInteger(attempts) && attempts > 0 ? ` after ${attempts} screenplay attempts` : '')
            + (issues ? `: ${issues}.` : '.') + ' No video was rendered.');
    }
    requireProtectedRecoveryDialogue(plan, [frontierAnalysis, plan.prompt_analysis, plan.semantic_analysis], prompt);
    let linkedScenes = 0;
    for (const segment of plan.segments) {
        linkedScenes = segment.transition === 'continue' ? linkedScenes + 1 : 1;
        if (linkedScenes > 4) {
            throw new UnapprovedLocalRecoveryPlanError(
                'The local screenplay needs a fresh shot after four linked scenes to prevent visual drift.');
        }
    }
    return JSON.parse(JSON.stringify({
        version: 1, prompt, analysis: plan.prompt_analysis || plan.semantic_analysis || {},
        segments: plan.segments, notice, use_source_images: useSources, planner: 'local', local_reason: reason,
    }));
}
