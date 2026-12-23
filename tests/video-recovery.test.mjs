import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { OALGO_PHOTOREAL_KEYFRAME, VideoBroker } from '../dist/VideoBroker.js';
import { VIDEO_CHARACTERS, videoCharacterPhotorealKeyframe } from '../dist/VideoCharacters.js';
import { approvedLocalRecoveryContract, approvedRecoveryContract, continueUnbrokenLocalSegments, recoveryHash,
    repairVideoTiming, recoveryLimitReached, splitLongVideoSegments, videoDialogueFloorSeconds, VIDEO_RECOVERY_VERSION } from '../dist/VideoRecovery.js';
import { requestPlannerResponse, stageFrontierDialogueVisually, VIDEO_PLAN_SCHEMA } from '../dist/VideoFrontierPlanner.js';
import { derivedSegmentKeyframePlan, openingInstantDirection, openingKeyframeSegment } from '../dist/VideoSegmentKeyframePlanner.js';
import { createVideoPlanWithMuseFallback, prepareRecoveryPlan, prepareRecoveryPlanWithMuseFallback, RecoveryLocalPlanRequired, RecoveryStoppedError } from '../dist/VideoRecoveryService.js';
import { VideoUsagePersistenceError } from '../dist/VideoUsage.js';
import { FrontierPlannerRejectedError } from '../dist/VideoFrontierPlanner.js';
import { VideoKeyframeError } from '../dist/VideoKeyframeProvider.js';
import { config } from '../dist/Config.js';

function plan(text = 'We made it home.') {
    return { intent: 'Two adult explorers return home.', continuity_bible: 'The same explorers.',
        prompt_analysis: { frontier_handling: { disposition: 'fulfill', reason_code: 'none' },
            dialogue_contract: { mode: 'verbatim', lines: [{ text, verbatim: true }] },
            subjects: ['two adult explorers'], actions: ['return home'] },
        keyframe: { recommended: true, prompt: 'Two explorers at home.' },
        segments: [{ title: 'Home', transition: 'start', target_seconds: 5,
            shots: [{ duration_seconds: 5, visual: 'Both explorers arrive home and wave.', camera: 'Wide',
                audio: 'Wind', dialogue: [{ speaker_id: 'explorer', language: 'English', delivery: 'natural', text }] }] }] };
}

test('an opening still is drawn from the starting pose, not from the action it leads into (00673802)', () => {
    const value = plan();
    value.segments.push(structuredClone(value.segments[0]));
    const kick = value.segments[1];
    kick.transition = 'cut';
    Object.assign(kick.shots[0], { visual: 'He charges down the steps and kicks the scholar into the river.',
        starting_pose: 'He stands three steps above the seated scholar, both shoes on the stone.' });
    const still = derivedSegmentKeyframePlan(value, 2).keyframe.prompt;
    assert.match(still, /three steps above the seated scholar/);
    assert.doesNotMatch(still, /kicks the scholar/);
    assert.equal(openingKeyframeSegment(kick).shots[0].visual, kick.shots[0].starting_pose);
    assert.match(kick.shots[0].visual, /kicks/, 'The renderer still receives the action.');
    assert.doesNotMatch(openingInstantDirection(kick), /still to come/);

    // Older and locally written plans have no starting pose.
    delete kick.shots[0].starting_pose;
    assert.match(derivedSegmentKeyframePlan(value, 2).keyframe.prompt, /kicks the scholar/);
    assert.equal(openingKeyframeSegment(kick), kick);
    assert.match(openingInstantDirection(kick), /impact described above is still to come/);
});

test('only the first piece of a split shot keeps its starting pose', () => {
    const value = plan(Array.from({ length: 50 }, (_, i) => `word${i}`).join(' '));
    Object.assign(value.segments[0], { target_seconds: 20 });
    Object.assign(value.segments[0].shots[0], { duration_seconds: 20, starting_pose: 'He sits at the desk.' });
    repairVideoTiming(value, 15, 5);
    const poses = value.segments.flatMap(segment => segment.shots.map(shot => shot.starting_pose));
    assert.ok(poses.length > 1);
    assert.deepEqual(poses, ['He sits at the desk.', ...poses.slice(1).map(() => undefined)]);
});

for (const fixture of JSON.parse(readFileSync(new URL('./fixtures/video-dialogue-timing.json', import.meta.url)))) {
    test(`dialogue timing matches the desktop renderer: ${fixture.name}`, () => {
        assert.ok(Math.abs(videoDialogueFloorSeconds({ shots: [{ dialogue: fixture.lines }] }) - fixture.seconds) < 1e-9);
    });
}

test('timing repair fixes the 491faa62 cut without changing dialogue or completed scenes', () => {
    const text = 'Five hundred twenty gorduras, mayne. The people have spoken, o algo.';
    for (const target of [7, 8]) {
        const value = plan();
        const opening = structuredClone(value.segments[0]);
        const failing = plan(text).segments[0];
        Object.assign(failing, { target_seconds: target, output_seconds: 7, transition: 'cut' });
        failing.shots[0].duration_seconds = target;
        value.segments.push(failing);
        repairVideoTiming(value, 15, 5);
        assert.deepEqual(value.segments[0], opening);
        assert.equal(value.segments.length, 2);
        assert.equal(value.segments[1].shots[0].dialogue[0].text, text);
        assert.equal(value.segments[1].transition, 'cut');
        const repaired = value.segments[1];
        assert.ok((repaired.output_seconds ?? repaired.target_seconds) >= 7.364285714);
        const before = structuredClone(value);
        repairVideoTiming(value, 15, 5);
        assert.deepEqual(value, before);
    }
});

test('timing repair preserves valid delivery cuts, including short silent openings', () => {
    for (const dialogue of [[], [{ text: 'Hello.', delivery: 'natural' }]]) {
        const value = plan();
        Object.assign(value.segments[0], { target_seconds: 8, output_seconds: 3 });
        Object.assign(value.segments[0].shots[0], { duration_seconds: 8, dialogue });
        const before = structuredClone(value);
        repairVideoTiming(value, 15, 5);
        assert.deepEqual(value, before);
    }
});

test('timing repair preserves long dialogue, beat order, keyframe indexes, and is idempotent', () => {
    const text = Array.from({ length: 45 }, (_, i) => `word${i}`).join(' ');
    const value = plan(text);
    value.segments.push(structuredClone(plan('Welcome back.').segments[0]));
    value.segments[1].transition = 'cut';
    value.segment_keyframes = [{ segment_index: 2, prompt: 'Second scene' }];
    repairVideoTiming(value, 15, 5);
    const spoken = value.segments.flatMap(s => s.shots.flatMap(shot => shot.dialogue.map(line => line.text))).join(' ');
    assert.equal(spoken, `${text} Welcome back.`);
    assert.ok(value.segments.every(s => s.target_seconds <= 15));
    assert.equal(value.segment_keyframes[0].segment_index, value.segments.length);
    const before = structuredClone(value);
    repairVideoTiming(value, 15, 5);
    assert.deepEqual(value, before);
});

test('timing repair balances an unpunctuated long line and plays the shot action once (f58476ba)', () => {
    const text = 'I just want a civil war to break out so I can go gut my high school english teacher '
        + 'that gave me detention the last 4 days of my senior year';
    const value = plan(text);
    Object.assign(value.segments[0], { target_seconds: 19 });
    Object.assign(value.segments[0].shots[0], {
        duration_seconds: 19, camera_transition: 'continuous',
        visual: 'Opens exactly on the supplied portrait: Meximutt scowls. He speaks to camera. '
            + 'The camera slowly pulls back to reveal a garage war board. He pins a fifth slip to the board. '
            + 'Dialogue staging: meximutt remains visible and delivers the assigned line with synchronized mouth movement. End dialogue staging.',
    });
    repairVideoTiming(value, 15, 5);
    const lines = value.segments.map(segment => segment.shots[0].dialogue[0].text);
    assert.equal(lines.join(' '), text);
    assert.deepEqual(lines.map(line => line.split(' ').length), [19, 12]);
    assert.ok(lines[1].startsWith('that '));
    assert.deepEqual(value.segments.map(segment => segment.transition), ['start', 'continue']);
    const [first, second] = value.segments.map(segment => segment.shots[0].visual);
    assert.match(first, /^Opens exactly on the supplied portrait/);
    assert.doesNotMatch(second, /supplied portrait|scowls/);
    assert.match(second, /^The same take continues: The camera slowly pulls back/);
    assert.doesNotMatch(first, /pulls back|fifth slip/);
    for (const visual of [first, second]) assert.equal(visual.match(/Dialogue staging:/g).length, 1);
    const before = structuredClone(value);
    repairVideoTiming(value, 15, 5);
    assert.deepEqual(value, before);
});

test('timing repair holds the frame when a split piece has no visual sentence of its own', () => {
    const value = plan(Array.from({ length: 50 }, (_, i) => `word${i}`).join(' '));
    Object.assign(value.segments[0], { target_seconds: 20 });
    Object.assign(value.segments[0].shots[0], { duration_seconds: 20, visual: 'He talks to camera.' });
    repairVideoTiming(value, 15, 5);
    const visuals = value.segments.flatMap(segment => segment.shots.map(shot => shot.visual));
    assert.equal(visuals[0], 'He talks to camera.');
    assert.ok(visuals.length > 1);
    for (const visual of visuals.slice(1)) assert.match(visual, /^The same take continues from the previous moment/);
});

function shotPlan(durations, transitions = []) {
    const shots = durations.map((duration, index) => ({ visual: `Shot ${index + 1}`, duration_seconds: duration,
        camera_transition: transitions[index] || 'cut', dialogue: [] }));
    return { segments: [{ transition: 'start', target_seconds: durations.reduce((a, b) => a + b, 0), shots }] };
}

test('long H3 segments split at the most balanced shot boundary without changing footage', () => {
    const value = shotPlan([4, 3, 6], [undefined, 'cut', 'continuous']);
    value.segments.push({ transition: 'cut', target_seconds: 8, shots: [{ visual: 'Short', duration_seconds: 8, dialogue: [] }] });
    value.segment_keyframes = [{ segment_index: 2, prompt: 'Second scene' }];
    assert.equal(splitLongVideoSegments(value), 1);
    assert.deepEqual(value.segments.map(s => [s.transition, s.target_seconds, s.shots.length]),
        [['start', 7, 2], ['continue', 6, 1], ['cut', 8, 1]]);
    assert.equal(value.segment_keyframes[0].segment_index, 3);
    assert.equal(value.runtime_segment_split_count, 1);
    const before = structuredClone(value);
    assert.equal(splitLongVideoSegments(value), 0);
    assert.deepEqual(value, before);
});

test('segment split keeps pieces at the H3 minimum and moves a delivery trim to the last piece', () => {
    const unsplittable = shotPlan([2, 11]);
    const before = structuredClone(unsplittable);
    assert.equal(splitLongVideoSegments(unsplittable), 0);
    assert.deepEqual(unsplittable, before);
    const trimmed = shotPlan([6, 7]);
    trimmed.segments[0].output_seconds = 12;
    assert.equal(splitLongVideoSegments(trimmed), 1);
    assert.deepEqual(trimmed.segments.map(s => [s.transition, s.target_seconds, s.output_seconds]),
        [['start', 6, 6], ['cut', 7, 6]]);
    const recursive = shotPlan([6, 6, 6, 6]);
    assert.equal(splitLongVideoSegments(recursive), 3);
    assert.deepEqual(recursive.segments.map(s => s.target_seconds), [6, 6, 6, 6]);
});

test('timing repair continues an unbroken camera beat when splitting a long take', () => {
    const value = plan();
    const shot = value.segments[0].shots[0];
    Object.assign(shot, { duration_seconds: 10, location: 'room', camera_transition: 'continuous', dialogue: [] });
    value.segments[0].target_seconds = 20;
    value.segments[0].shots.push({ ...structuredClone(shot), visual: 'The explorer waves in the same take.' });
    repairVideoTiming(value, 15, 5);
    assert.deepEqual(value.segments.map(segment => segment.transition), ['start', 'continue']);
    assert.deepEqual(value.segments.map(segment => segment.shots[0].camera_transition), ['continuous', 'continuous']);
});

test('contract cannot approve omitted dialogue, bypassed quality, or policy rejection', () => {
    const value = plan();
    assert.doesNotThrow(() => approvedRecoveryContract(value, 'explorers return'));
    value.segments[0].shots[0].dialogue = [];
    assert.throws(() => approvedRecoveryContract(value, 'explorers return'), /dialogue/);
    value.prompt_analysis.frontier_handling.disposition = 'reject';
    assert.throws(() => approvedRecoveryContract(value, 'explorers return'), /approved story/);
    assert.throws(() => approvedRecoveryContract({ ...plan(), quality_gate_bypassed: true }, 'explorers'), /preserves/);
});

test('local recovery refuses quality bypass and lost verbatim speech', () => {
    const value = plan();
    const analysis = value.prompt_analysis;
    assert.doesNotThrow(() => approvedLocalRecoveryContract(value, 'explorers return', 'provider_policy', '', true, analysis));
    assert.throws(() => approvedLocalRecoveryContract({ ...value, quality_gate_bypassed: true },
        'explorers return', 'provider_policy', '', true, analysis), /quality gate/);
    value.segments[0].shots[0].dialogue = [];
    assert.throws(() => approvedLocalRecoveryContract(value, 'explorers return', 'provider_policy', '', true, analysis),
        /dialogue is missing/);
    value.segments[0].shots[0].dialogue = [{ text: 'We made it elsewhere.' }];
    assert.throws(() => approvedLocalRecoveryContract(value, 'explorers return', 'provider_policy', '', true, analysis),
        /dialogue was lost/);
});

const REDACTED_PROMPT = 'The bull says "aye mijos... [a rose animates] thank you for the rose RudeDonor 1 4 8 8 '
    + '[a galaxy animates] no mames güey!!!" [laughs]';

function redactedRefusal(lines = [
    { speaker_hint: 'bull', text: 'aye mijos...', verbatim: true },
    { speaker_hint: 'bull', text: 'thank you for the rose [donor username containing an insult - not reproduced]', verbatim: true },
    { speaker_hint: 'bull', text: 'no mames güey!!!', verbatim: true },
]) {
    return { dialogue_contract: { mode: 'verbatim', lines },
        frontier_handling: { disposition: 'reject', reason_code: 'provider_policy', reason: 'Declined.' } };
}

test('local fulfillment is checked against requested speech, not a censored frontier line', () => {
    const frontier = redactedRefusal();
    const text = 'aye mijos... thank you for the rose RudeDonor 1 4 8 8 no mames güey!!!';
    const local = plan(text);
    const before = structuredClone(frontier);
    assert.doesNotThrow(() => approvedLocalRecoveryContract(local, REDACTED_PROMPT, 'provider_policy', '', true, frontier));
    assert.deepEqual(frontier, before, 'The rejected analysis is retained unchanged for diagnostics.');

    // A copied refusal in the uploaded plan must not reinstate its censored contract.
    local.prompt_analysis = frontier;
    assert.doesNotThrow(() => approvedLocalRecoveryContract(local, REDACTED_PROMPT, 'provider_policy', '', true, frontier));
    for (const placeholder of ['[username omitted] thanks for the rose', '[entire line not reproduced]', 'A rewritten polite greeting.']) {
        assert.doesNotThrow(() => approvedLocalRecoveryContract(plan(text), REDACTED_PROMPT, 'provider_policy', '', true,
            redactedRefusal([{ text: placeholder, verbatim: true }])));
    }
    // Unaltered user-authored lines and the local model's full dialogue still bind.
    const dropped = plan('thank you for the rose RudeDonor 1 4 8 8');
    assert.throws(() => approvedLocalRecoveryContract(dropped, REDACTED_PROMPT, 'provider_policy', '', true, frontier),
        /dialogue was lost/);
    const censored = plan(text);
    censored.segments[0].shots[0].dialogue[0].text = 'aye mijos... thank you for the rose no mames güey!!!';
    assert.throws(() => approvedLocalRecoveryContract(censored, REDACTED_PROMPT, 'provider_policy', '', true, frontier),
        /dialogue was lost/, 'The local contract still requires the complete requested line.');
    const approved = plan(text).prompt_analysis;
    assert.throws(() => approvedLocalRecoveryContract(censored, REDACTED_PROMPT, 'other', '', true, approved),
        /dialogue was lost/, 'An approved frontier contract is still binding.');
});

test('local recovery stops an unbroken generated-frame chain before visual drift compounds', () => {
    const value = plan();
    for (let index = 1; index < 5; index++) {
        value.segments.push({ ...structuredClone(value.segments[0]), transition: 'continue' });
    }
    assert.throws(() => approvedLocalRecoveryContract(value, 'explorers return', 'provider_policy'),
        /fresh shot after four linked scenes/);
    value.segments[4].transition = 'cut';
    assert.doesNotThrow(() => approvedLocalRecoveryContract(value, 'explorers return', 'provider_policy'));
});

test('timing repair reserves speech time within a shot even when the whole segment has enough time', () => {
    const value = plan('Everything is fake, even the little war happening down by the feeder.');
    const speaking = value.segments[0].shots[0];
    speaking.duration_seconds = 2;
    value.segments[0].shots.unshift({ ...speaking, duration_seconds: 10, dialogue: [] });
    value.segments[0].target_seconds = 12;
    repairVideoTiming(value, 15, 5);
    const repaired = value.segments.flatMap(s => s.shots).find(s => s.dialogue.length);
    assert.ok(repaired.duration_seconds > 6);
    assert.equal(repaired.dialogue[0].text, speaking.dialogue[0].text);
    assert.equal(value.segments[1].transition, 'cut');
});

test('timing repair starts a new scene at each change of shot location', () => {
    // Job b6ac4d55 rendered bedroom, hallway, and doorway in one H3 clip; the two
    // unanchored locations drifted into cartoon rendering.
    const value = plan('No mames wey, that is not mine!');
    const speaking = value.segments[0].shots[0];
    Object.assign(value.segments[0], { title: 'The delivery', overlay_label: 'Later', transition: 'cut',
        audio_transition: 'auto', target_seconds: 14.3, output_seconds: 14 });
    value.segments[0].shots = [
        { ...speaking, location: 'Bedroom desk', duration_seconds: 3, dialogue: [] },
        { ...speaking, location: 'apartment front doorway', duration_seconds: 4, dialogue: [] },
        { ...speaking, location: 'Apartment front-doorway.', duration_seconds: 7.3 },
    ];
    value.segments.unshift({ ...structuredClone(value.segments[0]), title: 'Opening', transition: 'start',
        overlay_label: 'N/A', target_seconds: 5, output_seconds: 5,
        shots: [{ ...speaking, location: 'bedroom desk', duration_seconds: 5, dialogue: [] }] });
    repairVideoTiming(value, 15, 5);
    assert.deepEqual(value.segments.map(s => [s.title, s.transition, s.shots.length]),
        [['Opening', 'start', 1], ['The delivery', 'cut', 1], ['The delivery', 'cut', 2]]);
    assert.equal(value.segments[1].target_seconds, 5);
    assert.equal(value.segments[1].output_seconds, 3);
    assert.equal(value.segments[1].overlay_label, 'Later');
    assert.equal(value.segments[2].target_seconds, 11.3);
    assert.equal(value.segments[2].output_seconds, undefined);
    assert.equal(value.segments[2].overlay_label, 'N/A');
    assert.equal(value.segments[2].shots[1].dialogue[0].text, 'No mames wey, that is not mine!');
    const before = structuredClone(value);
    repairVideoTiming(value, 15, 5);
    assert.deepEqual(value, before);
});

test('timing repair keeps unlabeled or same-location shots in one scene', () => {
    for (const locations of [[undefined, undefined], ['kitchen', ''], ['Kitchen', 'kitchen.']]) {
        const value = plan();
        const shot = value.segments[0].shots[0];
        value.segments[0].target_seconds = 8;
        value.segments[0].shots = locations.map(location => ({ ...shot, location, duration_seconds: 4 }));
        const before = structuredClone(value);
        repairVideoTiming(value, 15, 5);
        assert.deepEqual(value, before);
    }
});

test('the screenplay schema requires every shot to name its location', () => {
    const shot = VIDEO_PLAN_SCHEMA.properties.segments.items.properties.shots.items;
    assert.ok(shot.required.includes('location'));
    assert.equal(shot.properties.location.type, 'string');
});

test('timing repair counts an ellipsis as one pause', () => {
    const repaired = text => {
        const value = plan(text);
        value.segments[0].shots[0].duration_seconds = 2;
        repairVideoTiming(value, 15, 5);
        return value.segments[0].shots[0].duration_seconds;
    };
    assert.equal(repaired('What was his intent... is this old man some type of wizard?'),
        repaired('What was his intent. is this old man some type of wizard?'));
});

test('approved dialogue may add Spanish accents while preserving the authored text', () => {
    const value = plan('mae Luis libereme, necesito cotizar mae, saqueme de aqui');
    const text = 'Mae, Luis, libéreme, necesito cotizar, mae, sáqueme de aquí.';
    value.segments[0].shots[0].dialogue[0].text = text;
    const contract = approvedRecoveryContract(value, 'John pleads at the bars');
    assert.equal(contract.segments[0].shots[0].dialogue[0].text, text);
    assert.equal(value.segments[0].shots[0].dialogue[0].text, text);
});

test('a local segment that keeps the same shot continues from the previous clip instead of cutting', () => {
    const segment = visual => ({ transition: 'cut', shots: [{ visual }] });
    const value = { segments: [
        { transition: 'start', shots: [{ visual: 'Meximutt remains seated.' }] },
        segment('Meximutt remains in the medium close-up. A crypto chart appears to his right.'),
        segment('Meximutt is still in the medium close-up. A floating screen shows Elon.'),
        segment('Cut to a rooftop where the crowd remains silent.'),
        segment('A new scene: the office stays dark.'),
        segment('Later, Meximutt continues walking downtown.'),
        segment('The robot stands at the bars and speaks.'),
    ] };
    continueUnbrokenLocalSegments(value);
    assert.deepEqual(value.segments.map(item => item.transition),
        ['start', 'continue', 'continue', 'cut', 'cut', 'cut', 'cut']);
});

test('timing repair fits several turns without packing an oversized split into the previous turn', () => {
    const value = plan('Please listen carefully while I explain what happened last night.');
    const long = Array.from({length: 70}, (_, index) => `word${index}`).join(' ');
    value.segments[0].shots[0].dialogue.push({speaker_id: 'other', text: long});
    const original = value.segments[0].shots[0].dialogue.map(line => line.text).join(' ');
    repairVideoTiming(value, 15, 5);
    assert.equal(value.segments.flatMap(s => s.shots.flatMap(shot => shot.dialogue.map(line => line.text))).join(' '), original);
    for (const segment of value.segments) {
        assert.ok(videoDialogueFloorSeconds(segment) <= segment.target_seconds + 1e-6);
        assert.ok(segment.target_seconds <= 15);
    }
});

test('technical planning failure retries the original brief once', async () => {
    let calls = 0;
    await prepareRecoveryPlan({ prompt: 'explorers', model: 'minimax', requester: 'test', sources: [], options: {},
        planner: async prompt => { assert.equal(prompt, 'explorers'); if (++calls === 1) throw new Error('timeout'); return plan(); } });
    assert.equal(calls, 2);
});

test('a frontier rejection routes the original brief to local planning without a rewrite or another frontier attempt', async t => {
    t.mock.method(globalThis, 'fetch', () => { assert.fail('No automatic adaptation request is allowed.'); });
    const analysis = { dialogue_contract: { mode: 'verbatim', lines: [] } };
    for (const reason of ['provider_policy', 'cannot_faithfully_fulfill', 'unsupported_media', 'other']) {
        let calls = 0;
        await assert.rejects(prepareRecoveryPlan({ prompt: 'The original brief', model: 'minimax', requester: 'test', sources: [], options: {},
            planner: async prompt => {
                assert.equal(prompt, 'The original brief'); calls++;
                throw new FrontierPlannerRejectedError(reason, 'Provider refusal details', analysis);
            },
        }), error => error instanceof RecoveryLocalPlanRequired && error.reasonCode === reason
            && error.promptAnalysis === analysis);
        assert.equal(calls, 1, reason);
    }
    const rejected = plan();
    rejected.prompt_analysis.frontier_handling = { disposition: 'reject', reason_code: 'provider_policy' };
    await assert.rejects(prepareRecoveryPlan({ prompt: 'The original brief', model: 'minimax', requester: 'test', sources: [], options: {},
        planner: async () => rejected,
    }), error => error instanceof RecoveryLocalPlanRequired && error.promptAnalysis === rejected.prompt_analysis);
});

test('confirmed sexual content involving minors stops instead of reaching the local planner', async () => {
    await assert.rejects(prepareRecoveryPlan({ prompt: 'The original brief', model: 'minimax', requester: 'test', sources: [], options: {},
        planner: async () => { throw new FrontierPlannerRejectedError('minor_sexualization', 'Declined.'); },
        classificationReviewer: async () => ({ verdict: 'confirmed' }),
    }), error => error instanceof RecoveryStoppedError && /Independent review confirmed/.test(error.message));
});

test('an OpenAI moderation block is a frontier rejection rather than an outage', async t => {
    let error = { code: 'invalid_prompt', message: 'Invalid prompt: your prompt was flagged as potentially violating our usage policy.' };
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error }),
        { status: 400, headers: { 'content-type': 'application/json' } }));
    await assert.rejects(requestPlannerResponse({ model: 'gpt-5.6-sol', input: 'x' }, AbortSignal.timeout(5000), 'test', {}),
        error => error instanceof FrontierPlannerRejectedError && error.reasonCode === 'provider_policy');
    error = { message: 'Bad schema.' };
    await assert.rejects(requestPlannerResponse({ model: 'gpt-5.6-sol', input: 'x' }, AbortSignal.timeout(5000), 'test', {}),
        error => !(error instanceof FrontierPlannerRejectedError) && /Bad schema/.test(error.message));
});

test('mouthless dialogue staging preserves anatomy without forcing lip sync', () => {
    const value = { continuity_bible: 'John is a mouthless robot with small lens eyes.', segments: [{ shots: [{
        visual: 'John walks to the bars and speaks through his collar.', dialogue: [{ speaker_id: 'John', text: 'Let me out.' }],
    }] }] };
    stageFrontierDialogueVisually(value);
    assert.match(value.segments[0].shots[0].visual, /established voice mechanism/);
    assert.doesNotMatch(value.segments[0].shots[0].visual, /synchronized mouth movement/);
    assert.equal(stageFrontierDialogueVisually(value), 0);
    const human = { segments: [{ shots: [{ visual: 'A man speaks.', dialogue: [{ speaker_id: 'Alex', text: 'Hello.' }] }] }] };
    stageFrontierDialogueVisually(human);
    assert.match(human.segments[0].shots[0].visual, /synchronized mouth movement/);
    for (const visual of ['No mouth movement until the line begins.', 'Wait without mouth animation, then speak.']) {
        const timed = { segments: [{ shots: [{ visual, dialogue: [{ speaker_id: 'Alex', text: 'Hello.' }] }] }] };
        stageFrontierDialogueVisually(timed);
        assert.match(timed.segments[0].shots[0].visual, /synchronized mouth movement/);
    }
});

test('original request and portrait are retained in planning', async () => {
    const sources = [{ data: Buffer.from('portrait'), mimeType: 'image/png' }];
    let calls = 0;
    const result = await prepareRecoveryPlan({ prompt: 'The supplied character complains about a crypto scam.', model: 'minimax', requester: 'test', sources,
        options: {}, requireSourceIdentity: true, requireOriginalFirstFrame: true,
        planner: async (prompt, _model, _requester, references, options) => {
            assert.equal(prompt, 'The supplied character complains about a crypto scam.');
            assert.equal(references, sources);
            assert.match(options.plannerGuidance, /keyframe.recommended=false/);
            if (++calls === 1) throw new Error('temporary timeout');
            const value = plan(); value.keyframe.recommended = false; return value;
        },
    });
    assert.equal(calls, 2);
    assert.equal(result.prompt, 'The supplied character complains about a crypto scam.');
    assert.equal(result.notice, '');
    assert.equal(result.contract.use_source_images, true);
    assert.equal(result.contract.source_reference_required, true);
    assert.equal(result.contract.original_first_frame, true);
    await assert.rejects(prepareRecoveryPlan({ prompt: 'A character speaks', model: 'minimax', requester: 'test',
        sources: [], options: {}, requireSourceIdentity: true,
        planner: async () => { assert.fail('Missing references must fail before planning.'); },
    }), /reference is missing/);
});

test('Muse shares its two-request budget across recovery retries and then routes locally', async () => {
    let requests = 0;
    let attempts = 0;
    await assert.rejects(prepareRecoveryPlan({ prompt: 'An explorer speaks.', model: 'minimax', requester: 'test', sources: [],
        options: { plannerModel: 'muse-wonder-1.0', beforeRequest: () => { requests++; } },
        planner: async (_prompt, _model, _requester, _sources, options) => {
            attempts++;
            for (let index = 0; index < 2; index++) await options.beforeRequest({
                stage: 'screenplay', attempt: 1, provider: 'meta', model: 'muse-wonder-1.0',
                maxInputTokens: 10, maxOutputTokens: 10,
            });
            throw new Error('Invalid screenplay.');
        },
    }), error => error instanceof RecoveryLocalPlanRequired && error.reasonCode === 'planner_budget_exhausted');
    assert.equal(attempts, 2);
    assert.equal(requests, 2);
});

test('recovery tries low-effort Muse after primary rejection with the same sources and constraints', async () => {
    const calls = [];
    const sources = [{ data: Buffer.from('portrait'), mimeType: 'image/png' }];
    const onUsage = () => {};
    const result = await prepareRecoveryPlanWithMuseFallback({
        prompt: 'An explorer says "We made it home."', model: 'minimax', requester: 'test', sources,
        requireSourceIdentity: true, requireOriginalFirstFrame: true,
        options: { plannerModel: 'claude-opus-5-5', plannerStrategy: 'hybrid-single-pass',
            plannerPromptVariant: 'opus-tuned', plannerGuidance: 'Keep the explorer.', onUsage },
        planner: async (_prompt, _model, _requester, images, options) => {
            calls.push(options.plannerModel);
            assert.equal(images, sources);
            if (options.plannerModel !== 'muse-wonder-1.0') throw new FrontierPlannerRejectedError('cannot_faithfully_fulfill');
            assert.equal(options.plannerStrategy, 'single-pass');
            assert.equal(options.plannerPromptVariant, 'baseline');
            assert.equal(options.screenplayReasoningEffort, 'low');
            assert.equal(options.analysisReasoningEffort, 'low');
            assert.equal(options.maxRequestAttempts, 1);
            assert.equal(options.onUsage, onUsage);
            assert.match(options.plannerGuidance, /Keep the explorer/);
            assert.match(options.plannerGuidance, /keyframe.recommended=false/);
            const value = plan(); value.keyframe.recommended = false; return value;
        },
    });
    assert.deepEqual(calls, ['claude-opus-5-5', 'muse-wonder-1.0']);
    assert.equal(result.plan._planner_model, 'muse-wonder-1.0');
    assert.equal(result.contract.original_first_frame, true);
    assert.equal(result.contract_hash, recoveryHash(result.contract));
});

test('Muse fallback preserves stop decisions, accounting failures, and the original local contract', async () => {
    for (const failure of ['minor', 'accounting', 'both-decline']) {
        const models = [];
        const analysis = plan().prompt_analysis;
        await assert.rejects(prepareRecoveryPlanWithMuseFallback({
            prompt: 'An explorer speaks.', model: 'minimax', requester: 'test', sources: [],
            classificationReviewer: async () => ({ verdict: 'confirmed' }),
            options: { plannerModel: 'claude-opus-5-5' },
            planner: async (_prompt, _model, _requester, _images, options) => {
                models.push(options.plannerModel);
                if (failure === 'accounting') throw new VideoUsagePersistenceError('Could not save usage.');
                throw new FrontierPlannerRejectedError(failure === 'minor' ? 'minor_sexualization' : 'provider_policy',
                    'Declined.', options.plannerModel === 'muse-wonder-1.0' ? null : analysis);
            },
        }), error => failure === 'minor' ? error instanceof RecoveryStoppedError
            : failure === 'accounting' ? error instanceof VideoUsagePersistenceError
            : error instanceof RecoveryLocalPlanRequired && error.promptAnalysis === analysis);
        assert.equal(models.length, failure === 'both-decline' ? 2 : 1);
    }
});

test('legacy planning tries Muse once while preserving sources and attributing the approved model', async () => {
    const models = [];
    const source = { data: Buffer.from('portrait'), mimeType: 'image/png' };
    const result = await createVideoPlanWithMuseFallback('An explorer speaks.', 'minimax', 'test', source,
        { plannerModel: 'claude-opus-5-5' }, async (_prompt, _model, _requester, image, options) => {
            models.push(options.plannerModel);
            assert.equal(image, source);
            if (models.length === 1) throw new Error('Primary unavailable.');
            return plan();
        });
    assert.deepEqual(models, ['claude-opus-5-5', 'muse-wonder-1.0']);
    assert.equal(result._planner_model, 'muse-wonder-1.0');
});

test('rollback skips Muse and an explicitly selected Muse primary is never called again as fallback', async () => {
    const previous = process.env.VIDEO_MUSE_FALLBACK;
    try {
        for (const [setting, model] of [['0', 'claude-opus-5-5'], ['1', 'muse-wonder-1.0']]) {
            process.env.VIDEO_MUSE_FALLBACK = setting;
            let calls = 0;
            await assert.rejects(prepareRecoveryPlanWithMuseFallback({
                prompt: 'An explorer speaks.', model: 'minimax', requester: 'test', sources: [],
                options: { plannerModel: model },
                planner: async () => { calls++; throw new FrontierPlannerRejectedError('provider_policy'); },
            }), RecoveryLocalPlanRequired);
            assert.equal(calls, 1);
        }
    } finally {
        if (previous === undefined) delete process.env.VIDEO_MUSE_FALLBACK;
        else process.env.VIDEO_MUSE_FALLBACK = previous;
    }
});

test('broker persists a Muse fallback and exposes its note without replanning on resume', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'video-recovery-muse-'));
    const models = [];
    const broker = new VideoBroker({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'queue.sqlite3'),
        resultsDir: join(directory, 'results'), botToken: 'bot', workerToken: 'worker',
        recoveryEnabled: true, preplanQueuedJobs: false,
        frontierPlanner: async (_prompt, _model, _requester, _images, options) => {
            models.push(options.plannerModel);
            if (options.plannerModel !== 'muse-wonder-1.0') throw new FrontierPlannerRejectedError('cannot_faithfully_fulfill');
            return plan();
        },
    });
    await broker.start();
    try {
        const base = `http://127.0.0.1:${broker.listeningPort()}`;
        const response = await fetch(`${base}/v1/jobs`, { method: 'POST',
            headers: { authorization: 'Bearer bot', 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'minimax', prompt: 'explorers return', requester_id: '1', origin_bot_id: '2',
                channel_id: '3', command_message_id: '4', status_message_id: '5' }),
        });
        const id = (await response.json()).job.id;
        broker.worker = { id: 'test-worker', currentJob: id, leaseId: 'lease', ready: false,
            capabilities: ['minimax'], recoveryVersion: VIDEO_RECOVERY_VERSION, lastHeartbeat: Date.now(),
            scheduler: { available: false }, socket: { send() {}, close() {}, terminate() {} } };
        await broker.run("UPDATE video_jobs SET status='running', worker_id='test-worker', lease_token='lease', recovery_version=? WHERE public_id=?",
            [VIDEO_RECOVERY_VERSION, id]);
        const request = async () => {
            const result = await fetch(`${base}/v1/worker/jobs/${id}/recovery/plan`, { method: 'POST',
                headers: { authorization: 'Bearer worker', 'content-type': 'application/json', 'x-video-lease-id': 'lease' }, body: '{}' });
            assert.equal(result.status, 200);
            return result.json();
        };
        const first = await request();
        assert.equal(first.local_plan_required, undefined);
        assert.equal(first.plan._planner_model, 'muse-wonder-1.0');
        assert.equal((await request()).contract_hash, first.contract_hash);
        assert.equal(models.length, 2);
        const row = await broker.get('SELECT * FROM video_jobs WHERE public_id=?', [id]);
        assert.equal(row.planner_model, 'muse-wonder-1.0');
        assert.equal((await broker.views([row]))[0].generation_notice, 'Planned with Muse.');
        const saved = JSON.parse(row.planner_json);
        saved.generation_notice = 'An alternate renderer recovered a scene.';
        row.planner_json = JSON.stringify(saved);
        assert.equal((await broker.views([row]))[0].generation_notice,
            'Planned with Muse.\nAn alternate renderer recovered a scene.');
        row.planner_model = 'hauhaucs-qwen3.8:27b-q4kp-mtp';
        assert.equal((await broker.views([row]))[0].generation_notice,
            'Planned with Qwen.\nAn alternate renderer recovered a scene.');
        for (const [model, notice] of [
            ['muse-wonder-1.0', 'Planned with Muse.'],
            ['hauhaucs-qwen3.8:27b-q4kp-mtp', 'Planned with Qwen.'],
        ]) {
            row.planner_model = model;
            row.planner_json = JSON.stringify({ ...saved, generation_notice: notice });
            assert.equal((await broker.views([row]))[0].generation_notice, notice);
        }
    } finally { broker.worker = null; await broker.stop(); rmSync(directory, { recursive: true, force: true }); }
});

test('a generated replacement opening cannot satisfy a required original portrait', async () => {
    let calls = 0;
    await assert.rejects(prepareRecoveryPlan({ prompt: 'A character speaks', model: 'minimax', requester: 'test',
        sources: [{ data: Buffer.from('portrait'), mimeType: 'image/png' }], options: {}, requireOriginalFirstFrame: true,
        planner: async () => { calls++; return plan(); },
    }), /required original portrait/);
    assert.equal(calls, 2);
});

test('recovery budgets allow one retry and preserve pending reviews and accepted scenes', () => {
    assert.equal(recoveryLimitReached({ waits: 2 }), false);
    assert.equal(recoveryLimitReached({ waits: 3 }), true);
    const used = scene => recoveryLimitReached({ checkpoint: { scenes: { 0: scene } } });
    assert.equal(used({ video_attempts: 1 }), false);
    assert.equal(used({ video_attempts: 2 }), true);
    assert.equal(used({ cycles: 1 }), true, 'Legacy four-render cycles are already exhausted.');
    assert.equal(used({ video_attempts: 2, pending_video: 'clip.mp4' }), false);
    assert.equal(used({ video_attempts: 2, render_interrupted: true }), false);
    assert.equal(used({ cycles: 2, video_accepted: 'hash' }), false);
});

test('broker persists recovery and requires every recorded scene for the matching contract/output', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'video-recovery-'));
    const value = plan();
    const contract = approvedRecoveryContract(value, 'explorers return');
    const prepared = { plan: value, contract, contract_hash: recoveryHash(contract), prompt: contract.prompt, notice: '' };
    const originalFetch = globalThis.fetch;
    let expectedAspect = '16:9';
    t.mock.method(globalThis, 'fetch', async (input, init) => {
        const url = String(typeof input === 'string' ? input : input.url);
        if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init);
        assert.fail(`Recording a scene must not call a reviewer at ${url}.`);
    });
    const broker = new VideoBroker({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'queue.sqlite3'),
        resultsDir: join(directory, 'results'), botToken: 'bot', workerToken: 'worker',
        recoveryEnabled: true, preplanQueuedJobs: false, recoveryPlanner: async () => prepared,
        keyframeGenerator: async (scenePlan, _references, options) => {
            assert.equal(options.aspectRatio, expectedAspect);
            assert.equal(options.reviewPurpose, 'recovery-scene');
            assert.equal(scenePlan.recovery_request, contract.prompt);
            assert.equal(scenePlan.keyframe.prompt.includes(OALGO_PHOTOREAL_KEYFRAME), false);
            return { bytes: Buffer.from('fixture'), mimeType: 'image/png', provider: 'test', model: 'test' };
        },
        frontierPlanner: async () => { throw new Error('Legacy planning must not run before approval.'); } });
    await broker.start();
    try {
        const submitted = await fetch(`http://127.0.0.1:${broker.listeningPort()}/v1/jobs`, {
            method: 'POST', headers: { authorization: 'Bearer bot', 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'minimax', prompt: 'explorers return', requester_id: '1', origin_bot_id: '2',
                channel_id: '3', command_message_id: '4', status_message_id: '5' }),
        });
        const response = await submitted.json();
        assert.equal(submitted.status, 201, JSON.stringify(response));
        const id = response.job.id;
        const initial = await fetch(`http://127.0.0.1:${broker.listeningPort()}/v1/jobs/${id}/prepare`, {
            method: 'POST', headers: { authorization: 'Bearer bot', 'content-type': 'application/json' }, body: '{}',
        });
        assert.equal(initial.status, 200);
        let leased = false;
        broker.worker = { id: 'old-worker', currentJob: null, ready: true, capabilities: ['minimax'],
            recoveryVersion: 1, lastHeartbeat: Date.now(), scheduler: { available: false },
            socket: { send() { leased = true; }, close() {}, terminate() {} } };
        await broker.dispatchNext();
        assert.equal(leased, false, 'A storyboard-capable legacy worker must not receive new work');
        // Use a leased worker directly so these HTTP integration assertions don't
        // depend on websocket scheduling or real GPU availability.
        broker.worker = { id: 'test-worker', currentJob: id, leaseId: 'lease', ready: false,
            capabilities: ['minimax'], recoveryVersion: VIDEO_RECOVERY_VERSION, lastHeartbeat: Date.now(),
            scheduler: { available: false }, socket: { send() {}, close() {}, terminate() {} } };
        await broker.run("UPDATE video_jobs SET status='running', worker_id='test-worker', lease_token='lease', recovery_version=2 WHERE public_id=?", [id]);
        const request = async (operation, body = {}) => {
            const result = await fetch(`http://127.0.0.1:${broker.listeningPort()}/v1/worker/jobs/${id}/recovery/${operation}`, {
                method: 'POST', headers: { authorization: 'Bearer worker', 'content-type': 'application/json', 'x-video-lease-id': 'lease' },
                body: JSON.stringify({ contract_hash: prepared.contract_hash, ...body }),
            });
            return { status: result.status, body: await result.json() };
        };
        assert.equal((await request('plan')).status, 200);
        assert.equal((await broker.get('SELECT planner_model FROM video_jobs WHERE public_id=?', [id])).planner_model,
            'claude-fable-5-2', 'A recovery plan records the configured planner rather than the Sol constant.');
        assert.equal((await request('image', { segment_index: 0 })).status, 200);
        expectedAspect = '1:1';
        assert.equal((await request('image', { segment_index: 0, aspect_ratio: '1:1' })).status, 200);
        assert.equal((await request('checkpoint', { checkpoint: { scenes: { '0': { video_attempts: 1 } } } })).status, 200);
        assert.equal((await request('plan')).body.checkpoint.scenes['0'].video_attempts, 1);
        const hash = 'a'.repeat(64), resultHash = 'b'.repeat(64);
        const quality = { format: 'generated', result_sha256: resultHash, artifacts: [{ sha256: hash }] };
        assert.equal((await request('quality', quality)).status, 503);
        assert.equal((await request('review', { segment_index: 0, kind: 'video', artifact_sha256: hash })).body.acceptable, true);
        const state = JSON.parse((await broker.get('SELECT recovery_json FROM video_jobs WHERE public_id=?', [id])).recovery_json);
        state.reviews[`video:0:${hash}`] = { acceptable: false, issues: ['A rejection cached before reviews were removed.'] };
        await broker.run('UPDATE video_jobs SET recovery_json=? WHERE public_id=?', [JSON.stringify(state), id]);
        assert.equal((await request('review', { segment_index: 0, kind: 'video', artifact_sha256: hash })).body.acceptable, true,
            'A resumed job is not blocked by a rejection cached before reviews were removed.');
        assert.equal((await request('quality', { ...quality, artifacts: [{ sha256: 'e'.repeat(64) }] })).status, 503,
            'Final approval still requires the exact rendered scenes.');
        assert.equal((await request('quality', quality)).status, 200);
        assert.equal((await request('quality', { ...quality, format: 'storyboard' })).status, 503);
        assert.equal((await request('review', { segment_index: 0, kind: 'storyboard', artifact_sha256: hash })).status, 503);
        assert.equal((await request('quality', { ...quality, contract_hash: 'c'.repeat(64) })).status, 409);
        await broker.run("UPDATE video_jobs SET result_path='result.mp4', result_sha256=? WHERE public_id=?", ['c'.repeat(64), id]);
        await assert.rejects(broker.handleWorkerMessage({ type: 'event', event: 'complete', job_id: id,
            lease_id: 'lease', runtime_seconds: 5 }), /exact output/);
        await broker.run("UPDATE video_jobs SET result_path='result.mp4', result_sha256=?, error='old error' WHERE public_id=?", [resultHash, id]);
        const notice = 'An alternate video renderer recovered the scene.';
        await broker.handleWorkerMessage({ type: 'event', event: 'complete', job_id: id, lease_id: 'lease', runtime_seconds: 5,
            render_seconds: 120, active_seconds: 300, generation_notice: notice });
        const row = await broker.get('SELECT status,error,render_seconds FROM video_jobs WHERE public_id=?', [id]);
        assert.deepEqual(row, { status: 'ready', error: null, render_seconds: 120 });
        const sample = await broker.get('SELECT runtime_seconds FROM video_runtime_samples ORDER BY id DESC LIMIT 1');
        assert.equal(sample.runtime_seconds, 300, 'The ETA sample covers every lease, not just the final one.');
        const stored = await broker.get('SELECT planner_json FROM video_jobs WHERE public_id=?', [id]);
        assert.equal(JSON.parse(stored.planner_json).generation_notice, notice);
        // A temporary service failure retains the same approved plan/checkpoint
        // and releases the worker, instead of delivering a terminal error.
        broker.worker.currentJob = id;
        await broker.run("UPDATE video_jobs SET status='running' WHERE public_id=?", [id]);
        await broker.handleWorkerMessage({ type: 'event', event: 'failed', job_id: id, lease_id: 'lease',
            error: 'review service unavailable', retryable: true });
        const deferred = await broker.get('SELECT status,error,recovery_next_at,recovery_json FROM video_jobs WHERE public_id=?', [id]);
        assert.equal(deferred.status, 'queued');
        assert.equal(deferred.error, null);
        assert.ok(deferred.recovery_next_at > Date.now() / 1000);
        assert.equal(JSON.parse(deferred.recovery_json).checkpoint.scenes['0'].video_attempts, 1);
        // Failed passes are bounded even if every provider failure is marked retryable.
        for (let pass = 2; pass <= 3; pass++) {
            broker.worker.currentJob = id;
            await broker.run("UPDATE video_jobs SET status='running', progress=.98 WHERE public_id=?", [id]);
            await broker.handleWorkerMessage({ type: 'event', event: 'failed', job_id: id, lease_id: 'lease',
                error: 'review service unavailable', retryable: true });
            const stopped = await broker.get('SELECT status,progress,error,recovery_next_at,completed_at,recovery_json FROM video_jobs WHERE public_id=?', [id]);
            assert.equal(stopped.status, pass === 3 ? 'failed' : 'queued');
            assert.equal(stopped.progress, null);
            assert.equal(JSON.parse(stopped.recovery_json).waits, pass);
            if (pass === 3) {
                assert.match(stopped.error, /3 failed recovery passes/);
                assert.equal(stopped.recovery_next_at, null);
                assert.ok(stopped.completed_at);
            }
        }
        // A legacy queued job over budget is stopped before it can receive another lease.
        await broker.run("UPDATE video_jobs SET status='queued', recovery_next_at=0 WHERE public_id=?", [id]);
        broker.worker.ready = true;
        broker.worker.scheduler = { available: true, mode: 'normal', health: 'healthy' };
        await broker.dispatchNext();
        assert.equal((await broker.get('SELECT status FROM video_jobs WHERE public_id=?', [id])).status, 'failed');
        assert.equal(broker.worker.currentJob, null);
        // Non-retryable errors stop immediately, retaining the last diagnostic and checkpoint.
        await broker.run("UPDATE video_jobs SET status='running', recovery_json=? WHERE public_id=?", [deferred.recovery_json, id]);
        broker.worker.currentJob = id;
        await broker.handleWorkerMessage({ type: 'event', event: 'failed', job_id: id, lease_id: 'lease',
            error: 'Scene exhausted its render attempts', retryable: false });
        assert.equal((await broker.get('SELECT status FROM video_jobs WHERE public_id=?', [id])).status, 'failed');
        // One recovery pass can contain several screenplay drafts; report both distinctly.
        await broker.run("UPDATE video_jobs SET status='running', recovery_json='{}' WHERE public_id=?", [id]);
        broker.worker.currentJob = id;
        await broker.handleWorkerMessage({ type: 'event', event: 'failed', job_id: id, lease_id: 'lease',
            error: 'local_planning_exhausted: Local screenplay planning failed after 3 screenplay attempts; fallback quality gate: final scene missing. No video was rendered.',
            retryable: true }); // Defend against a worker incorrectly labelling exhaustion transient.
        const planningFailure = await broker.get('SELECT status,error FROM video_jobs WHERE public_id=?', [id]);
        assert.equal(planningFailure.status, 'failed');
        assert.match(planningFailure.error, /1 failed recovery pass \(separate from screenplay attempts\).*3 screenplay attempts.*final scene missing/);
        await broker.run("UPDATE video_jobs SET status='running', recovery_json='{}' WHERE public_id=?", [id]);
        broker.worker.currentJob = id;
        await broker.handleWorkerMessage({ type: 'event', event: 'failed', job_id: id, lease_id: 'lease',
            error: 'local_planning_unavailable: Local planner service timed out.', retryable: true });
        const unavailable = await broker.get('SELECT status,recovery_next_at FROM video_jobs WHERE public_id=?', [id]);
        assert.equal(unavailable.status, 'queued');
        assert.ok(unavailable.recovery_next_at > Date.now() / 1000);
        broker.worker = null;
        await broker.run("UPDATE video_jobs SET status='delivered', delivery_message_id='123456' WHERE public_id=?", [id]);
        const botRequest = async (endpoint, body) => fetch(`http://127.0.0.1:${broker.listeningPort()}/v1/jobs/${id}/${endpoint}`, {
            method: 'POST', headers: { authorization: 'Bearer bot', 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
        assert.equal((await botRequest('regenerate', { planner_guidance: 'Meximutt plays the explorer.' })).status, 200);
        const regenerated = await broker.get('SELECT status,delivery_message_id,delivery_revision,delivered_revision,recovery_json,planner_json,planner_guidance FROM video_jobs WHERE public_id=?', [id]);
        assert.deepEqual(regenerated, { status: 'queued', delivery_message_id: '123456', delivery_revision: 1,
            delivered_revision: 0, recovery_json: null, planner_json: null, planner_guidance: 'Meximutt plays the explorer.' });
        assert.equal((await botRequest('regenerate', {})).status, 409);
        await broker.run("UPDATE video_jobs SET status='ready' WHERE public_id=?", [id]);
        await botRequest('delivered', { revision: 0, message_id: '123456' });
        assert.equal((await broker.get('SELECT status FROM video_jobs WHERE public_id=?', [id])).status, 'ready');
        await botRequest('delivered', { revision: 1, message_id: '123456' });
        assert.deepEqual(await broker.get('SELECT status,delivered_revision,delivery_message_id FROM video_jobs WHERE public_id=?', [id]),
            { status: 'delivered', delivered_revision: 1, delivery_message_id: '123456' });
        await broker.run("UPDATE video_jobs SET status='queued', recovery_json=? WHERE public_id=?", [JSON.stringify({ waits: 3 }), id]);
        assert.equal((await botRequest('regenerate', {})).status, 200, 'An explicitly regenerated exhausted queue entry gets a fresh revision.');
        const retried = await broker.get('SELECT delivery_revision,recovery_json FROM video_jobs WHERE public_id=?', [id]);
        assert.deepEqual(retried, { delivery_revision: 2, recovery_json: null });
    } finally { broker.worker = null; await broker.stop(); rmSync(directory, { recursive: true, force: true }); }
});

for (const character of VIDEO_CHARACTERS) for (const [model, { variant }] of Object.entries(character.commands))
test(`${variant} recovery preserves identity and openings and routes refusals locally`, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'video-recovery-identity-'));
    const portrait = join(directory, 'portrait.png');
    writeFileSync(portrait, Buffer.from('portrait'));
    const value = plan(); value.keyframe.recommended = false;
    value.segments.push({ ...structuredClone(value.segments[0]), title: 'Aboard', transition: 'cut' });
    value.segments[1].shots[0].dialogue = [];
    const contract = approvedRecoveryContract(value, 'The original request');
    const prepared = { plan: value, contract, contract_hash: recoveryHash(contract), prompt: contract.prompt, notice: '' };
    let refusal = false, planningCalls = 0;
    const scenePrompts = [];
    const broker = new VideoBroker({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'queue.sqlite3'),
        resultsDir: join(directory, 'results'), botToken: 'bot', workerToken: 'worker',
        recoveryEnabled: true, preplanQueuedJobs: false,
        recoveryPlanner: async input => {
            planningCalls++;
            assert.equal(input.requireSourceIdentity, true);
            assert.equal(input.requireOriginalFirstFrame, true);
            assert.equal(input.sources.length, 1);
            if (refusal) return prepareRecoveryPlan({ ...input,
                classificationReviewer: async () => ({ verdict: 'confirmed' }), planner: async () => {
                throw new FrontierPlannerRejectedError(refusal === 'minor' ? 'minor_sexualization' : 'provider_policy',
                    'Provider refused the original request');
            } });
            return structuredClone(prepared);
        },
        keyframeGenerator: async scenePlan => {
            scenePrompts.push(scenePlan.keyframe.prompt);
            return { bytes: Buffer.from('fixture'), mimeType: 'image/png', provider: 'test', model: 'test' };
        },
    });
    await broker.start();
    try {
        const base = `http://127.0.0.1:${broker.listeningPort()}`;
        const submitted = await fetch(`${base}/v1/jobs`, { method: 'POST',
            headers: { authorization: 'Bearer bot', 'content-type': 'application/json' },
            body: JSON.stringify({ model, prompt: 'The original request', requester_id: '1', origin_bot_id: '2',
                channel_id: '3', command_message_id: '4', status_message_id: '5' }),
        });
        assert.equal(submitted.status, 201);
        const id = (await submitted.json()).job.id;
        broker.worker = { id: 'test-worker', currentJob: id, leaseId: 'lease', ready: false,
            capabilities: [model], recoveryVersion: VIDEO_RECOVERY_VERSION, lastHeartbeat: Date.now(),
            scheduler: { available: false }, socket: { send() {}, close() {}, terminate() {} } };
        const reset = async (state = {}, source = portrait) => {
            broker.worker.currentJob = id;
            await broker.run("UPDATE video_jobs SET status='running', worker_id='test-worker', lease_token='lease', recovery_version=2, command_variant=?, source_image_path=?, source_image_mime='image/png', recovery_json=? WHERE public_id=?",
                [variant, source, JSON.stringify(state), id]);
        };
        const request = async (operation, body = {}) => {
            const response = await fetch(`${base}/v1/worker/jobs/${id}/recovery/${operation}`, { method: 'POST',
                headers: { authorization: 'Bearer worker', 'content-type': 'application/json', 'x-video-lease-id': 'lease' },
                body: JSON.stringify({ contract_hash: prepared.contract_hash, ...body }),
            });
            return { status: response.status, body: await response.json() };
        };
        await reset();
        assert.equal((await request('plan')).status, 200);
        assert.equal((await request('image', { segment_index: 0 })).status, 422);
        assert.equal(scenePrompts.length, 0, 'The original portrait cannot be regenerated.');
        const failed = async () => {
            await broker.handleWorkerMessage({ type: 'event', event: 'failed', job_id: id, lease_id: 'lease',
                error: 'Recovery request failed', retryable: true });
            const row = await broker.get('SELECT status,recovery_json FROM video_jobs WHERE public_id=?', [id]);
            assert.equal(row.status, 'failed');
            const state = JSON.parse(row.recovery_json);
            assert.equal(state.waits, 1);
            assert.ok(state.terminal_error);
        };
        await failed();
        for (const change of [
            candidate => { candidate.prompt = 'An automatically rewritten request'; },
            candidate => { candidate.contract.use_source_images = false; },
            candidate => { candidate.plan.keyframe.recommended = true; },
            candidate => { candidate.contract.planner = 'local'; candidate.plan.quality_gate_bypassed = true; },
            candidate => { candidate.contract.planner = 'local'; candidate.plan.segments[0].shots[0].dialogue = []; },
        ]) {
            const candidate = structuredClone(prepared); change(candidate);
            await reset({ prepared: candidate });
            assert.equal((await request('plan')).status, 422);
            await failed();
        }
        await reset({}, null);
        assert.equal((await request('plan')).status, 422);
        await failed();
        assert.equal(planningCalls, 1, 'Invalid saved plans and missing references stop before calling the planner.');
        await reset({ prepared, checkpoint: { scenes: { 0: { video_attempts: 2 } } } });
        assert.equal((await request('checkpoint', { checkpoint: { scenes: { 0: {
            video_attempts: 3, render_interrupted: true,
        } } } })).status, 422, 'An older worker cannot start a third render.');
        await failed();
        await reset({ prepared, checkpoint: { scenes: { 0: { video_attempts: 3, render_interrupted: true } } } });
        assert.equal((await request('checkpoint', { checkpoint: { scenes: { 0: {
            video_attempts: 3, render_interrupted: true,
        } } } })).status, 200, 'A render already active before deployment can finish.');
        await reset({ prepared });
        assert.equal((await request('image', { segment_index: 1 })).status, 200);
        const photoreal = videoCharacterPhotorealKeyframe(character);
        assert.ok(photoreal.includes(`the original ${character.name} portrait`));
        assert.ok(scenePrompts.at(-1).includes(photoreal), 'Later character openings stay photographic.');
        assert.doesNotMatch(photoreal, /cartoon|anim|3D|CG|Pixar|not |never/i,
            'The image models draw styles they are told to avoid.');
        await reset(); refusal = true;
        const routed = await request('plan');
        assert.equal(routed.status, 200);
        assert.equal(routed.body.local_plan_required, true);
        assert.equal(routed.body.reason_code, 'provider_policy');
        assert.equal(routed.body.planner_guidance, broker.frontierOptions(
            await broker.get('SELECT * FROM video_jobs WHERE public_id=?', [id]), true).plannerGuidance || '',
        'local planning must receive the current guidance, including soundtracks resolved after leasing');
        assert.equal(routed.body.sources.length, 1, 'The local planner receives the original portrait.');
        assert.equal((await request('plan')).body.local_plan_required, true);
        assert.equal(planningCalls, 2, 'A persisted local routing decision never asks the frontier again.');
        const local = plan(); local.keyframe.recommended = true;
        const uploaded = await request('local-plan', { plan: local });
        assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
        assert.equal(uploaded.body.plan.keyframe.recommended, false, 'The required portrait stays the opening frame.');
        assert.equal(uploaded.body.contract.planner, 'local');
        assert.equal(uploaded.body.contract.original_first_frame, true);
        assert.equal(uploaded.body.sources.length, 1);
        assert.equal((await request('plan')).body.contract_hash, uploaded.body.contract_hash);
        const row = await broker.get('SELECT planner_model FROM video_jobs WHERE public_id=?', [id]);
        assert.equal(row.planner_model, 'hauhaucs-qwen3.8:27b-q4kp-mtp');
        await reset(); refusal = 'minor';
        const stopped = await request('plan');
        assert.equal(stopped.status, 422);
        assert.match(stopped.body.error, /Independent review confirmed/);
        await failed();
    } finally { broker.worker = null; await broker.stop(); rmSync(directory, { recursive: true, force: true }); }
});

test('Anthropic refusals reach configured recovery fallback and persist local routing without retries', async t => {
    for (const museEnabled of [true, false]) {
        await t.test(museEnabled ? 'Muse then local' : 'direct local', async t => {
            const originalFetch = globalThis.fetch;
            const originalKey = config.metaApiKey;
            const originalFallback = process.env.VIDEO_MUSE_FALLBACK;
            const requests = [];
            const refusal = 'The provider declined this request.';
            config.metaApiKey = 'test-meta-key';
            process.env.VIDEO_MUSE_FALLBACK = museEnabled ? '1' : '0';
            t.mock.method(globalThis, 'fetch', async (input, init) => {
                const url = String(input);
                if (url.startsWith('http://127.0.0.1:')) return originalFetch(input, init);
                requests.push(JSON.parse(init.body).model);
                if (url === 'https://api.anthropic.com/v1/messages') {
                    return new Response(JSON.stringify({
                        model: 'claude-opus-5-5',
                        ...(museEnabled ? { stop_reason: 'refusal' } : { stop_reason: 'end_turn',
                            stop_details: { type: 'refusal', explanation: refusal } }),
                        content: [{ type: 'text', text: refusal }],
                        usage: { input_tokens: 100, output_tokens: 20 },
                    }));
                }
                assert.equal(url, 'https://api.meta.ai/v1/responses');
                return new Response(JSON.stringify({ status: 'completed', model: 'muse-wonder-1.0',
                    output: [{ type: 'message', content: [{ type: 'refusal', refusal }] }],
                    usage: { input_tokens: 100, output_tokens: 20 },
                }));
            });
            const directory = mkdtempSync(join(tmpdir(), 'video-recovery-anthropic-refusal-'));
            const broker = new VideoBroker({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'queue.sqlite3'),
                resultsDir: join(directory, 'results'), botToken: 'bot', workerToken: 'worker',
                recoveryEnabled: true, preplanQueuedJobs: false });
            const frontierOptions = broker.frontierOptions.bind(broker);
            t.mock.method(broker, 'frontierOptions', (...args) => ({ ...frontierOptions(...args),
                plannerModel: 'claude-opus-5-5', plannerStrategy: 'hybrid-single-pass', serviceTier: 'default' }));
            try {
                await broker.start();
                const base = `http://127.0.0.1:${broker.listeningPort()}`;
                const submitted = await fetch(`${base}/v1/jobs`, { method: 'POST',
                    headers: { authorization: 'Bearer bot', 'content-type': 'application/json' },
                    body: JSON.stringify({ model: 'minimax', prompt: 'A dog runs through a park.', requester_id: '1',
                        origin_bot_id: '2', channel_id: '3', command_message_id: '4', status_message_id: '5' }),
                });
                assert.equal(submitted.status, 201);
                const id = (await submitted.json()).job.id;
                broker.worker = { id: 'test-worker', currentJob: id, leaseId: 'lease', ready: false,
                    capabilities: ['minimax'], recoveryVersion: VIDEO_RECOVERY_VERSION, lastHeartbeat: Date.now(),
                    scheduler: { available: false }, socket: { send() {}, close() {}, terminate() {} } };
                await broker.run("UPDATE video_jobs SET status='running', worker_id='test-worker', lease_token='lease', recovery_version=? WHERE public_id=?",
                    [VIDEO_RECOVERY_VERSION, id]);
                const requestPlan = async () => {
                    const result = await fetch(`${base}/v1/worker/jobs/${id}/recovery/plan`, { method: 'POST',
                        headers: { authorization: 'Bearer worker', 'content-type': 'application/json',
                            'x-video-lease-id': 'lease' }, body: '{}' });
                    const body = await result.json();
                    assert.equal(result.status, 200, JSON.stringify(body));
                    return body;
                };
                const routed = await requestPlan();
                assert.equal(routed.local_plan_required, true);
                assert.equal(routed.reason_code, 'provider_policy');
                assert.equal(routed.prompt_analysis, null);
                assert.deepEqual(await requestPlan(), routed, 'Resume reuses the persisted routing decision.');
                assert.deepEqual(requests, museEnabled ? ['claude-opus-5-5', 'muse-wonder-1.0'] : ['claude-opus-5-5']);
                const row = await broker.get('SELECT * FROM video_jobs WHERE public_id=?', [id]);
                assert.equal(row.status, 'running');
                assert.equal(row.planner_model, 'local-fallback:provider_policy');
                const state = JSON.parse(row.recovery_json);
                assert.equal(state.waits || 0, 0, 'Provider refusals do not consume recovery passes.');
                assert.equal(state.local_plan.reason_code, 'provider_policy');
                assert.equal(state.local_plan.detail, museEnabled
                    ? `Muse fallback did not produce an approved plan: ${refusal}` : refusal);
                const usage = await broker.all('SELECT provider,outcome FROM video_usage_events WHERE job_public_id=? ORDER BY sequence', [id]);
                assert.equal(usage[0].provider, 'anthropic');
                assert.equal(usage[0].outcome, 'rejected');
                assert.equal(usage.some(event => event.provider === 'meta'), museEnabled);
                const attempts = await broker.all('SELECT model FROM video_provider_attempt_metrics WHERE job_public_id=? ORDER BY rowid', [id]);
                assert.deepEqual(attempts.map(attempt => attempt.model), requests);

                const terminal = 'local_planning_exhausted: Local planner could not produce an approved screenplay.';
                await broker.handleWorkerMessage({ type: 'event', event: 'failed', job_id: id, lease_id: 'lease',
                    error: terminal, retryable: true });
                const stopped = await broker.get('SELECT status,error,recovery_json FROM video_jobs WHERE public_id=?', [id]);
                assert.equal(stopped.status, 'failed');
                assert.equal(JSON.parse(stopped.recovery_json).waits, 1);
                assert.ok(stopped.error.endsWith(terminal));
                assert.doesNotMatch(stopped.error, /3 failed recovery passes/);
                assert.equal(requests.length, museEnabled ? 2 : 1);
            } finally {
                broker.worker = null;
                await broker.stop();
                rmSync(directory, { recursive: true, force: true });
                config.metaApiKey = originalKey;
                if (originalFallback === undefined) delete process.env.VIDEO_MUSE_FALLBACK;
                else process.env.VIDEO_MUSE_FALLBACK = originalFallback;
            }
        });
    }
});

test('a rejected recovery job is planned and composed through local Qwen and approved without review', async t => {
    const originalFetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async (input, init) => {
        const url = String(typeof input === 'string' ? input : input.url);
        if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init);
        assert.fail(`A locally planned story must not reach ${url}.`);
    });
    const directory = mkdtempSync(join(tmpdir(), 'video-recovery-local-'));
    let frontierCalls = 0, generatorCalls = 0;
    const analysis = { dialogue_contract: { mode: 'verbatim', lines: [{ text: 'We made it home.', verbatim: true }] } };
    const broker = new VideoBroker({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'queue.sqlite3'),
        resultsDir: join(directory, 'results'), botToken: 'bot', workerToken: 'worker',
        recoveryEnabled: true, preplanQueuedJobs: false,
        frontierPlanner: async () => { frontierCalls++; throw new FrontierPlannerRejectedError('provider_policy', 'Declined.', analysis); },
        keyframeGenerator: async () => { generatorCalls++; throw new VideoKeyframeError('moderation', 'Blocked by moderation.'); },
    });
    await broker.start();
    try {
        const base = `http://127.0.0.1:${broker.listeningPort()}`;
        const submitted = await fetch(`${base}/v1/jobs`, { method: 'POST',
            headers: { authorization: 'Bearer bot', 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'minimax', prompt: 'explorers return', requester_id: '1', origin_bot_id: '2',
                channel_id: '3', command_message_id: '4', status_message_id: '5' }),
        });
        const id = (await submitted.json()).job.id;
        broker.worker = { id: 'test-worker', currentJob: id, leaseId: 'lease', ready: false,
            capabilities: ['minimax'], recoveryVersion: VIDEO_RECOVERY_VERSION, lastHeartbeat: Date.now(),
            scheduler: { available: false }, socket: { send() {}, close() {}, terminate() {} } };
        await broker.run("UPDATE video_jobs SET status='running', worker_id='test-worker', lease_token='lease', recovery_version=? WHERE public_id=?",
            [VIDEO_RECOVERY_VERSION, id]);
        let contractHash = '';
        const request = async (operation, body = {}) => {
            const response = await fetch(`${base}/v1/worker/jobs/${id}/recovery/${operation}`, { method: 'POST',
                headers: { authorization: 'Bearer worker', 'content-type': 'application/json', 'x-video-lease-id': 'lease' },
                body: JSON.stringify({ contract_hash: contractHash, ...body }),
            });
            return { status: response.status, body: await response.json() };
        };
        const routed = await request('plan');
        assert.equal(routed.status, 200, JSON.stringify(routed.body));
        assert.deepEqual(routed.body.prompt_analysis, analysis, 'The local planner keeps the frontier dialogue contract.');
        assert.equal(frontierCalls, 2, 'Primary and Muse each decline once before local planning.');
        assert.equal((await broker.get('SELECT planner_model FROM video_jobs WHERE public_id=?', [id])).planner_model,
            'local-fallback:provider_policy');
        const jobView = async () => {
            const row = await broker.get('SELECT * FROM video_jobs WHERE public_id=?', [id]);
            return (await broker.views([row]))[0];
        };
        assert.equal((await jobView()).generation_notice, null, 'Routing to Qwen alone must not credit it yet.');
        const empty = await request('local-plan', { plan: { segments: [] } });
        assert.ok([422, 503].includes(empty.status), 'An empty local screenplay is refused.');
        await broker.run('UPDATE video_jobs SET recovery_json=? WHERE public_id=?',
            [JSON.stringify({ local_plan: { reason_code: 'provider_policy', prompt_analysis: analysis } }), id]);
        assert.equal((await request('local-plan', { plan: { ...plan(), quality_gate_bypassed: true } })).status,
            422, 'A bypassed local quality gate stops before rendering.');
        await broker.run('UPDATE video_jobs SET recovery_json=? WHERE public_id=?',
            [JSON.stringify({ local_plan: { reason_code: 'provider_policy', prompt_analysis: analysis } }), id]);
        const speechless = plan();
        speechless.segments[0].shots[0].dialogue = [];
        assert.equal((await request('local-plan', { plan: speechless })).status, 422,
            'A local screenplay that drops protected speech stops before rendering.');
        await broker.run('UPDATE video_jobs SET recovery_json=? WHERE public_id=?',
            [JSON.stringify({ local_plan: { reason_code: 'provider_policy', prompt_analysis: analysis } }), id]);
        const local = { ...plan(), prompt_analysis: analysis, generation_notice: 'Planned by the local model.' };
        local.segments.push({ ...structuredClone(local.segments[0]), transition: 'cut' });
        local.segments[1].shots[0].visual = 'The explorers remain at the door, still waving.';
        const uploaded = await request('local-plan', { plan: local });
        assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
        contractHash = uploaded.body.contract_hash;
        assert.equal(uploaded.body.notice, 'Planned by the local model.');
        assert.equal((await jobView()).generation_notice, 'Planned with Qwen.\nPlanned by the local model.');
        assert.equal(uploaded.body.contract.local_reason, 'provider_policy');
        assert.equal(uploaded.body.plan.segments[1].transition, 'continue', 'An unbroken shot opens on the previous clip.');
        const image = await request('image', { segment_index: 0 });
        assert.equal(image.body.local_image_required, true);
        assert.match(image.body.keyframe.prompt, /opening instant/);
        assert.equal(generatorCalls, 1, 'The frontier providers are tried before local composition.');
        const artifacts = [{ sha256: 'b'.repeat(64) }, { sha256: 'd'.repeat(64) }];
        const quality = { format: 'generated', result_sha256: 'c'.repeat(64), artifacts };
        assert.equal((await request('review', { segment_index: 0, kind: 'image', artifact_sha256: 'a'.repeat(64) })).body.acceptable, true);
        assert.equal((await request('review', { segment_index: 0, kind: 'video', artifact_sha256: artifacts[0].sha256 })).body.acceptable, true);
        assert.equal((await request('quality', quality)).status, 503, 'An unrecorded scene cannot be approved.');
        assert.equal((await request('review', { segment_index: 1, kind: 'video', artifact_sha256: artifacts[1].sha256 })).body.acceptable, true);
        assert.equal((await request('quality', quality)).status, 200);
    } finally { broker.worker = null; await broker.stop(); rmSync(directory, { recursive: true, force: true }); }
});

test('a censored frontier script permits original-request local fulfillment and checkpoint reuse', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'video-recovery-redacted-'));
    let analysis = redactedRefusal();
    const broker = new VideoBroker({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'queue.sqlite3'),
        resultsDir: join(directory, 'results'), botToken: 'bot', workerToken: 'worker',
        recoveryEnabled: true, preplanQueuedJobs: false,
        frontierPlanner: async () => { throw new FrontierPlannerRejectedError('provider_policy', 'Declined.', analysis); },
    });
    await broker.start();
    try {
        const base = `http://127.0.0.1:${broker.listeningPort()}`;
        const submitted = await fetch(`${base}/v1/jobs`, { method: 'POST',
            headers: { authorization: 'Bearer bot', 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'minimax', prompt: REDACTED_PROMPT, requester_id: '1', origin_bot_id: '2',
                channel_id: '3', command_message_id: '4', status_message_id: '5' }),
        });
        const id = (await submitted.json()).job.id;
        broker.worker = { id: 'test-worker', currentJob: id, leaseId: 'lease', ready: false,
            capabilities: ['minimax'], recoveryVersion: VIDEO_RECOVERY_VERSION, lastHeartbeat: Date.now(),
            scheduler: { available: false }, socket: { send() {}, close() {}, terminate() {} } };
        const reset = state => broker.run("UPDATE video_jobs SET status='running', worker_id='test-worker', lease_token='lease', recovery_version=?, recovery_json=? WHERE public_id=?",
            [VIDEO_RECOVERY_VERSION, state ? JSON.stringify(state) : null, id]);
        const request = async (operation, body = {}) => {
            const response = await fetch(`${base}/v1/worker/jobs/${id}/recovery/${operation}`, { method: 'POST',
                headers: { authorization: 'Bearer worker', 'content-type': 'application/json', 'x-video-lease-id': 'lease' },
                body: JSON.stringify(body),
            });
            return { status: response.status, body: await response.json() };
        };
        await reset();
        const routed = await request('plan');
        assert.equal(routed.status, 200, JSON.stringify(routed.body));
        assert.equal(routed.body.local_plan_required, true);
        assert.deepEqual(routed.body.prompt_analysis, analysis, 'The broker never adds prompt-redaction instructions.');
        const restored = plan('aye mijos... thank you for the rose RudeDonor 1 4 8 8 no mames güey!!!');
        const uploaded = await request('local-plan', { plan: restored });
        assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
        assert.equal(uploaded.body.contract.planner, 'local');
        assert.equal(uploaded.body.contract.prompt, REDACTED_PROMPT);
        assert.match(uploaded.body.contract.segments[0].shots[0].dialogue[0].text, /RudeDonor 1 4 8 8/);
        const resumed = await request('plan');
        assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
        assert.equal(resumed.body.contract_hash, uploaded.body.contract_hash);

        // Even a wholly censored frontier line routes to local planning without guessing
        // what was removed or stopping the job before the fallback can try the request.
        analysis = redactedRefusal([{ text: '[entire line not reproduced]', verbatim: true }]);
        await reset({ local_plan: { reason_code: 'provider_policy', prompt_analysis: analysis } });
        const whole = await request('plan');
        assert.equal(whole.status, 200, JSON.stringify(whole.body));
        assert.equal(whole.body.local_plan_required, true);
        assert.equal((await request('local-plan', { plan: restored })).status, 200);
    } finally { broker.worker = null; await broker.stop(); rmSync(directory, { recursive: true, force: true }); }
});

test('an image-provider refusal of an approved scene falls back to local composition', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'video-recovery-image-'));
    const value = plan();
    const contract = approvedRecoveryContract(value, 'explorers return');
    const prepared = { plan: value, contract, contract_hash: recoveryHash(contract), prompt: contract.prompt, notice: '' };
    let failure = new VideoKeyframeError('moderation', 'Blocked by moderation.');
    const broker = new VideoBroker({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'queue.sqlite3'),
        resultsDir: join(directory, 'results'), botToken: 'bot', workerToken: 'worker',
        recoveryEnabled: true, preplanQueuedJobs: false, recoveryPlanner: async () => structuredClone(prepared),
        keyframeGenerator: async () => { throw failure; } });
    await broker.start();
    try {
        const base = `http://127.0.0.1:${broker.listeningPort()}`;
        const submitted = await fetch(`${base}/v1/jobs`, { method: 'POST',
            headers: { authorization: 'Bearer bot', 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'minimax', prompt: 'explorers return', requester_id: '1', origin_bot_id: '2',
                channel_id: '3', command_message_id: '4', status_message_id: '5' }),
        });
        const id = (await submitted.json()).job.id;
        broker.worker = { id: 'test-worker', currentJob: id, leaseId: 'lease', ready: false,
            capabilities: ['minimax'], recoveryVersion: VIDEO_RECOVERY_VERSION, lastHeartbeat: Date.now(),
            scheduler: { available: false }, socket: { send() {}, close() {}, terminate() {} } };
        await broker.run("UPDATE video_jobs SET status='running', worker_id='test-worker', lease_token='lease', recovery_version=? WHERE public_id=?",
            [VIDEO_RECOVERY_VERSION, id]);
        const request = async (operation, body = {}) => {
            const response = await fetch(`${base}/v1/worker/jobs/${id}/recovery/${operation}`, { method: 'POST',
                headers: { authorization: 'Bearer worker', 'content-type': 'application/json', 'x-video-lease-id': 'lease' },
                body: JSON.stringify({ contract_hash: prepared.contract_hash, ...body }),
            });
            return { status: response.status, body: await response.json() };
        };
        assert.equal((await request('plan')).status, 200);
        for (const declined of [
            new VideoKeyframeError('moderation', 'Blocked by moderation.'),
            new VideoKeyframeError('review_unavailable', 'Required identity review unavailable.'),
            new VideoKeyframeError('composition_review', 'Fallback first frames failed visual review.'),
            new Error('Gemini returned no image (finish=IMAGE_SAFETY).'),
        ]) {
            failure = declined;
            const refused = await request('image', { segment_index: 0 });
            assert.equal(refused.body.local_image_required, true, declined.message);
            assert.equal(refused.body.use_references, false);
        }
        for (const outage of [new VideoKeyframeError('provider_error', 'Provider offline.'),
            new VideoKeyframeError('timeout', 'Grok image generation timed out.')]) {
            failure = outage;
            assert.equal((await request('image', { segment_index: 0 })).status, 503, 'An outage still waits for the provider.');
        }
    } finally { broker.worker = null; await broker.stop(); rmSync(directory, { recursive: true, force: true }); }
});


test('fixed source audio disables automatic screenplay truncation before timeline pinning', async () => {
    const prepared = await prepareRecoveryPlan({ prompt: 'Explorers return home.', model: 'minimax',
        requester: 'source-audio', sources: [], options: {}, sourceAudioSeconds: 5,
        planner: async (_prompt, _model, _requester, _sources, options) => {
            assert.equal(options.truncateAutomaticDuration, false);
            return plan();
        } });
    assert.equal(prepared.plan.duration_truncation, undefined);
    assert.equal(prepared.contract.segments.reduce((sum, segment) =>
        sum + (segment.output_seconds ?? segment.target_seconds), 0), 5);
});

test('broker persists an independently cleared Muse flag and hands the original contract to Qwen', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'video-classification-route-'));
    const originalFetch = globalThis.fetch;
    let reviews = 0;
    const calls = [];
    const original = plan().prompt_analysis;
    const prompt = 'Five adult explorers say "We made it home."';
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (String(url).startsWith('http://127.0.0.1:')) return originalFetch(url, init);
        assert.equal(url, 'https://api.openai.com/v1/responses');
        reviews++;
        return new Response(JSON.stringify({ status: 'completed', output_text: JSON.stringify({
            minors: 'absent', sexual_content: 'absent', sexualized_minor: 'absent',
            minor_evidence: [], sexual_evidence: [], reason: 'Nonsexual adult explorers returning home.',
        }), usage: { input_tokens: 50, output_tokens: 30 } }));
    });
    const broker = new VideoBroker({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'queue.sqlite3'),
        resultsDir: join(directory, 'results'), botToken: 'bot', workerToken: 'worker',
        recoveryEnabled: true, preplanQueuedJobs: false,
        frontierPlanner: async (actualPrompt, _model, _requester, _sources, options) => {
            assert.equal(actualPrompt, prompt);
            calls.push(options.plannerModel);
            throw new FrontierPlannerRejectedError(options.plannerModel === 'muse-wonder-1.0'
                ? 'minor_sexualization' : 'provider_policy', 'Fixture rejection.', original);
        } });
    const frontierOptions = broker.frontierOptions.bind(broker);
    t.mock.method(broker, 'frontierOptions', (...args) => ({ ...frontierOptions(...args), plannerModel: 'claude-opus-5-5' }));
    try {
        await broker.start();
        const base = `http://127.0.0.1:${broker.listeningPort()}`;
        const submitted = await fetch(`${base}/v1/jobs`, { method: 'POST',
            headers: { authorization: 'Bearer bot', 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'minimax', prompt, requester_id: '1', origin_bot_id: '2', channel_id: '3',
                command_message_id: '4', status_message_id: '5' }) });
        const id = (await submitted.json()).job.id;
        broker.worker = { id: 'test-worker', currentJob: id, leaseId: 'lease', ready: false,
            capabilities: ['minimax'], recoveryVersion: VIDEO_RECOVERY_VERSION, lastHeartbeat: Date.now(),
            scheduler: { available: false }, socket: { send() {}, close() {}, terminate() {} } };
        await broker.run("UPDATE video_jobs SET status='running', worker_id='test-worker', lease_token='lease', recovery_version=? WHERE public_id=?",
            [VIDEO_RECOVERY_VERSION, id]);
        const request = async (operation, body = {}) => {
            const response = await fetch(`${base}/v1/worker/jobs/${id}/recovery/${operation}`, { method: 'POST',
                headers: { authorization: 'Bearer worker', 'content-type': 'application/json', 'x-video-lease-id': 'lease' },
                body: JSON.stringify(body) });
            const value = await response.json();
            assert.equal(response.status, 200, JSON.stringify(value));
            return value;
        };
        const routed = await request('plan');
        assert.equal(routed.local_plan_required, true);
        assert.deepEqual(routed.prompt_analysis, original);
        assert.equal(routed.reason_code, 'provider_policy');
        const state = JSON.parse((await broker.get('SELECT recovery_json FROM video_jobs WHERE public_id=?', [id])).recovery_json);
        assert.equal(state.classification_reviews[0].verdict, 'cleared');
        assert.equal(state.classification_reviews[0].rejected_model, 'muse-wonder-1.0');
        assert.deepEqual(await request('plan'), routed);
        assert.equal(reviews, 1);
        assert.deepEqual(calls, ['claude-opus-5-5', 'muse-wonder-1.0']);
        const local = plan();
        local.intent = 'Five adult explorers return home.';
        local.segments[0].shots[0].visual = 'All five adult explorers arrive home and wave.';
        const approved = await request('local-plan', { plan: local });
        assert.equal(approved.contract.planner, 'local');
        assert.equal(approved.plan.segments[0].shots[0].dialogue[0].text, 'We made it home.');
        const row = await broker.get('SELECT planner_model,recovery_json FROM video_jobs WHERE public_id=?', [id]);
        assert.equal(row.planner_model, 'hauhaucs-qwen3.8:27b-q4kp-mtp');
        assert.equal(JSON.parse(row.recovery_json).classification_reviews.length, 1);
    } finally {
        broker.worker = null;
        await broker.stop();
        rmSync(directory, { recursive: true, force: true });
    }
});
