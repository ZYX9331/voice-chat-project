import os
import unittest

os.environ.setdefault("APP_ENV", "test")

from app.features.ad_test.moca_scoring import (
    _VIGILANCE_WINDOWS,
    _get_vigilance_response_windows,
    _score_vigilance_from_clicks,
)


MEASURED_VIGILANCE_TARGET_SECONDS = [
    2.4,
    6.6,
    7.623,
    12.815,
    14.935,
    19.2,
    20.24,
    21.259,
    23.391,
    27.781,
    28.85,
]


class MocaVigilanceScoringTests(unittest.TestCase):
    def test_vigilance_uses_measured_audio_target_markers(self):
        self.assertEqual(
            [center for center, _, _ in _VIGILANCE_WINDOWS],
            MEASURED_VIGILANCE_TARGET_SECONDS,
        )

        ad_test = {
            "clickReports": [
                {
                    "stage": 6,
                    "clicked": "moca_vigilance_ts:"
                    + ",".join(str(value) for value in MEASURED_VIGILANCE_TARGET_SECONDS),
                }
            ]
        }

        result = _score_vigilance_from_clicks(ad_test)

        self.assertEqual(result["hitCount"], 11)
        self.assertEqual(result["errorCount"], 0)
        self.assertEqual(result["score"], 1)

    def test_click_after_a_target_deadline_is_not_assigned_to_the_next_target(self):
        result = _score_vigilance_from_clicks(
            {
                "clickReports": [
                    {"stage": 6, "clicked": "moca_vigilance_ts:7.610"}
                ]
            }
        )

        self.assertEqual(result["hitCount"], 0)
        self.assertEqual(result["falsePositiveCount"], 1)
        self.assertIn(3, result["missedTargetIndices"])

    def test_response_windows_do_not_overlap(self):
        response_windows = _get_vigilance_response_windows()

        for (_, window_end), (next_window_start, _) in zip(
            response_windows, response_windows[1:]
        ):
            self.assertLess(window_end, next_window_start)

    def test_duplicate_click_is_counted_as_a_false_positive(self):
        result = _score_vigilance_from_clicks(
            {
                "clickReports": [
                    {"stage": 6, "clicked": "moca_vigilance_ts:2.400,2.500"}
                ]
            }
        )

        self.assertEqual(result["hitCount"], 1)
        self.assertEqual(result["falsePositiveCount"], 1)
        self.assertEqual(result["unmatchedTimestamps"], [2.5])
