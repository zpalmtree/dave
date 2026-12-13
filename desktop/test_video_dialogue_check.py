import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from video_dialogue_check import check_dialogue, compare


class DialogueCheckTests(unittest.TestCase):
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
        with mock.patch.dict(os.environ, VIDEO_H3_DIALOGUE_CHECK='0'):
            self.assertFalse(check_dialogue(video, segment, 'minimax', False))
        run.assert_not_called()
        with mock.patch.dict(sys.modules, video_gen=mock.Mock(
                normalized_language=lambda lang: lang, rendered_dialogue_text=lambda item: item['spoken_text'])):
            line['language'] = 'Spanish'
            self.assertFalse(check_dialogue(video, segment, 'minimaxfast', False))
            run.assert_not_called()
            line['language'] = 'English'
            run.side_effect = subprocess.TimeoutExpired('check', 45)
            self.assertFalse(check_dialogue(video, segment, 'minimax', False))
            self.assertEqual(run.call_args.kwargs['input'], b'Not gonna lie')
