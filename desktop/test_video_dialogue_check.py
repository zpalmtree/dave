import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from video_dialogue_check import check_dialogue, compare


class DialogueCheckTests(unittest.TestCase):
    def test_voice_before_complete_code_switched_line_even_when_asr_omits_it(self):
        # The transcriber skipped the first 1.7 seconds of voice completely.
        # The slang in the scripted line was recognized phonetically.
        script = "That's it? Just walk to a gate? No mames wey, easiest trip of my life."
        heard = "That's it? Just walk to a gate? No mama's way. Easiest trip of my life."
        times = [(5, 5.48), (5.48, 5.66), (6.28, 6.50), (6.50, 6.70), (6.70, 6.86),
                 (6.86, 6.96), (6.96, 7.18), (7.92, 8.18), (8.18, 8.64), (8.64, 8.88),
                 (9.16, 9.44), (9.44, 9.66), (9.66, 9.86), (9.86, 10.04), (10.04, 10.36)]
        speech = [(5.184, 5.728), (6.4, 7.328), (8.032, 10.464)]
        self.assertEqual(compare(script, heard, [(2.24, 3.936), *speech], 13.696, times),
                         {'issues': ['extra'], 'penalty': 4})
        self.assertEqual(compare(script, heard, speech, 13.696, times), {'issues': [], 'penalty': 0})

    def test_untranscribed_voice_between_or_after_lines(self):
        text = 'All done. Next please.'
        times = [(0.5, 0.7), (0.7, 1), (3.5, 4), (4, 4.5)]
        self.assertEqual(compare(text, text, [(0.5, 1), (1.5, 3), (3.5, 4.5)], 7, times)['issues'], ['extra'])
        self.assertEqual(compare(text, text, [(0.5, 1), (3.5, 4.5), (5, 6.5)], 7, times)['issues'], ['extra'])
        self.assertEqual(compare(text, 'All done. Switching. Next please.',
                                 [(0.5, 1), (1.5, 3), (3.5, 4.5)], 7,
                                 [*times[:2], (2.2, 2.8), *times[2:]])['issues'], ['extra'])

    def test_no_extra_for_brief_noise_imprecise_timing_or_unrecognized_script_words(self):
        text = 'Take a seat'
        times = [(2, 2.2), (2.2, 2.4), (2.4, 2.8)]
        for prefix, script, timing in [
            ((0.2, 0.8), text, times),
            ((0.2, 1.9), text, times),
            ((0.2, 1.5), 'Hola amigo. Take a seat', times),
            ((0.2, 1.5), text, times[:-1]),
            ((0.2, 1.5), text, [(0, 0)] * 3),
        ]:
            with self.subTest(prefix=prefix, script=script):
                self.assertEqual(compare(script, text, [prefix, (2, 2.8)], 4, timing)['issues'], [])
        self.assertEqual(compare('All done. Hola. Next please.', 'All done. Next please.',
                                 [(0.5, 1), (1.5, 3), (3.5, 4.5)], 6,
                                 [(0.5, 0.7), (0.7, 1), (3.5, 4), (4, 4.5)])['issues'], [])

    def test_substitution_before_the_boundary_does_not_mean_a_clipped_word(self):
        for end, issues in [(9.08, []), (9.42, ['abrupt_end'])]:
            result = compare('talk to you mayne', 'talk to you Maine', [(6.4, 9.44)], 9.44,
                             [(8.28, 8.46), (8.46, 8.66), (8.66, 8.86), (9.06, end)])
            self.assertEqual(result['issues'], issues)
        self.assertEqual(compare('talk to you soon', 'talk to you', [(6.4, 9.44)], 9.44,
                                 [(8.28, 8.46), (8.46, 8.66), (8.66, 8.86)])['issues'], ['abrupt_end'])

    def test_pause_insertion_and_spoken_effect(self):
        for left, extra, right in [
            ('warm light', 'this beat is completely silent', 'lots of entropy and radiation'),
            ('that causes a focal point', "the engine's still howling", ''),
        ]:
            result = compare(f'{left} {right}', f'{left} {extra} {right}', [(0.4, 4)], 5)
            self.assertEqual(result['issues'], ['extra'])

    def test_accent_contraction_and_single_word_substitution(self):
        self.assertFalse(compare("It's like a big hangar.", 'its like a big hanger',
                                 [(0.45, 4)], 5)['issues'])

    def test_dropped_phrase(self):
        self.assertIn('missing', compare('I spent weeks on that one spot',
                                         'I spent weeks', [(0.4, 3)], 5)['issues'])

    def test_missing_speech_and_inconclusive_recognition(self):
        self.assertEqual(compare('the whole line', '', [], 5)['issues'], ['silent'])
        self.assertFalse(compare('the whole line', '', [(0.5, 3)], 5))
        self.assertFalse(compare('the whole line', 'completely different', [(0.5, 3)], 5))

    def test_clipped_edges(self):
        self.assertEqual(compare('It turns your brain off', 'it turns your brain off',
                                 [(0, 4)], 5)['issues'], ['abrupt_start'])
        self.assertEqual(compare('It turns your brain off', 'it turns your brain',
                                 [(0.6, 5)], 5)['issues'], ['abrupt_end'])

    @mock.patch('video_dialogue_check.subprocess.run')
    def test_scope_and_outage(self, run):
        line = {'language': 'English', 'text': 'NGL', 'spoken_text': 'Not gonna lie'}
        segment = {'shots': [{'dialogue': [line]}]}
        video = Path('take.mp4')
        for model, song in [('ltx', False), ('minimax', True)]:
            self.assertFalse(check_dialogue(video, segment, model, song))
        self.assertFalse(check_dialogue(video, {'shots': []}, 'minimax', False))
        self.assertFalse(check_dialogue(video, {**segment, 'source_audio_frames': 120}, 'minimax', False))
        with mock.patch.dict(os.environ, VIDEO_H3_DIALOGUE_CHECK='0'):
            self.assertFalse(check_dialogue(video, segment, 'minimax', False))
        run.assert_not_called()
        with mock.patch.dict(sys.modules, video_gen=mock.Mock(
                h3_dialogue_language=lambda item: item['language'], rendered_dialogue_text=lambda item: item['spoken_text'])):
            line['language'] = 'Spanish'
            self.assertFalse(check_dialogue(video, segment, 'minimaxfast', False))
            run.assert_not_called()
            line['language'] = 'English'
            run.side_effect = subprocess.TimeoutExpired('check', 45)
            self.assertFalse(check_dialogue(video, segment, 'minimax', False))
            self.assertEqual(run.call_args.kwargs['input'], b'Not gonna lie')
