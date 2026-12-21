"""Local H3 speech check. Only numeric evidence and issue codes leave this process."""
from __future__ import annotations

import difflib
import json
import os
from pathlib import Path
import re
import subprocess
import sys


def words(text: str) -> list[str]:
    return re.findall(r"[^\W_]+", text.casefold().replace("'", "").replace("’", ""))


def unmatched_speech(alignment: difflib.SequenceMatcher, speech: list[tuple[float, float]],
                     times: list[tuple[float, float]]) -> bool:
    """Find an isolated utterance the recognizer missed or only partly captured."""
    # Only inspect gaps between consecutive *matched* words, including the
    # start and end of the script. A missed Spanish phrase can otherwise look
    # like an insertion in an English transcription.
    anchors = {-1: -1, len(alignment.a): len(times)}
    for a, b, size in alignment.get_matching_blocks():
        anchors.update((a + offset, b + offset) for offset in range(size))
    for index, following in anchors.items():
        if index - 1 not in anchors:
            continue
        previous = anchors[index - 1]
        left = times[previous][1] + 0.35 if previous >= 0 else 0
        right = times[following][0] - 0.35 if following < len(times) else float('inf')
        if any(left <= start and end <= right and end - start >= 1.0 for start, end in speech):
            return True
    return False


def compare(script: str, heard: str, speech: list[tuple[float, float]], seconds: float,
            times: list[tuple[float, float]] | None = None) -> dict:
    """Tolerate ordinary ASR substitutions. Look for sustained insertions and lost phrases."""
    expected, actual = words(script), words(heard)
    issues = []
    if not expected:
        return {}
    if not speech:
        return {'issues': ['silent'], 'penalty': 100} if not actual and len(expected) >= 3 else {}
    if not actual:
        return {}  # Speech is present but recognition was inconclusive.
    if times and (len(times) != len(actual) or not any(end > start for start, end in times)):
        times = None
    alignment = difflib.SequenceMatcher(None, expected, actual, autojunk=False)
    matched = sum(block.size for block in alignment.get_matching_blocks())
    extra = missing = 0
    edits = alignment.get_opcodes()
    for op, a, b, c, d in edits:
        if op == 'equal':
            continue
        delta = (d - c) - (b - a)
        if delta >= 3:
            extra += delta
        if delta <= -3:
            missing -= delta
    # A whole utterance may be absent from the transcript even when the
    # recognizer captured every scripted word. Score it as a short insertion.
    if (not extra and times and matched >= max(3, len(expected) * 0.6)
            and unmatched_speech(alignment, speech, times)):
        extra = 3
    # Require the intended line to be identifiable before calling additions
    # real. Many small spelling changes or a single name mismatch are benign.
    if extra and matched >= len(expected) * 0.6:
        issues.append('extra')
    if missing and matched >= 2:
        issues.append('missing')
    if matched >= min(3, len(expected)):
        if speech[0][0] <= 0.032:
            issues.append('abrupt_start')
        # A completed final word can be spelled differently (e.g. a name).
        # Keep the original edge check for a missing or truncated phrase.
        last_op, a, b, c, d = edits[-1]
        finished_word = (last_op == 'replace' and b - a == d - c == 1
                         and times and seconds - times[-1][1] > 0.25)
        if seconds - speech[-1][1] <= 0.032 and actual[-1] != expected[-1] and not finished_word:
            issues.append('abrupt_end')
    # A take with little recognizable speech must not displace a complete
    # fallback just because the recognizer couldn't identify any insertions.
    if matched < len(expected) * 0.4:
        return {}
    return {'issues': issues, 'penalty': extra + 2 * missing + len(issues)}


def analyze(path: Path, script: str) -> dict:
    from faster_whisper import WhisperModel
    from faster_whisper.audio import decode_audio
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    audio = decode_audio(str(path))
    intervals = get_speech_timestamps(audio, VadOptions(
        threshold=0.5, speech_pad_ms=0, min_silence_duration_ms=180, min_speech_duration_ms=80))
    speech = [(item['start'] / 16000, item['end'] / 16000) for item in intervals]
    model = WhisperModel(str(Path(sys.prefix) / 'model'), device='cpu', compute_type='int8',
                         cpu_threads=4, local_files_only=True)
    segments, _ = model.transcribe(audio, language='en', beam_size=4, condition_on_previous_text=False,
                                   word_timestamps=True)
    segments = list(segments)
    times = [(word.start, word.end) for segment in segments for word in segment.words or []
             for _ in words(word.word)]
    return compare(script, ' '.join(s.text for s in segments), speech, len(audio) / 16000, times)


def check_dialogue(path: Path, segment: dict, renderer: str, source_audio: bool) -> dict:
    if (renderer not in ('minimax', 'minimaxfast') or source_audio or 'source_audio_frames' in segment
            or os.getenv('VIDEO_H3_DIALOGUE_CHECK') == '0'):
        return {}
    lines = [line for shot in segment.get('shots', []) for line in shot.get('dialogue', [])]
    if not lines:
        return {}
    try:
        from video_gen import h3_dialogue_language, rendered_dialogue_text
        if any(h3_dialogue_language(line) != 'English' for line in lines):
            return {}
        script = ' '.join(rendered_dialogue_text(line) for line in lines)
        python = os.getenv('VIDEO_DIALOGUE_PYTHON', '/home/zp/.venvs/video-dialogue/bin/python')
        module = Path(__file__).resolve()
        if os.name == 'nt':
            from video_edit import wsl_path
            command = ['wsl.exe', '-d', 'Ubuntu', '--exec', 'timeout', '40s', python,
                       wsl_path(module), wsl_path(path)]
        else:
            command = [python, str(module), str(path)]
        result = subprocess.run(command, input=script.encode('utf-8'), capture_output=True,
                                check=True, timeout=45, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        return json.loads(result.stdout)
    except Exception as error:
        print(f'WARNING: H3 dialogue check unavailable ({type(error).__name__}); retaining render.', flush=True)
        return {}


if __name__ == '__main__':
    print(json.dumps(analyze(Path(sys.argv[1]), sys.stdin.buffer.read().decode('utf-8'))))
