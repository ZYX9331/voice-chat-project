from copy import deepcopy


DIGIT_SPAN_TRIALS = [
    {
        "id": "forward_digits",
        "mode": "forward",
        "instruction": "我会依次念出几个数字，请您听完以后按原顺序输入。",
        "promptDigits": [2, 4, 8, 1, 5],
        "expectedDigits": [2, 4, 8, 1, 5],
        "scoreValue": 1,
    },
    {
        "id": "backward_digits",
        "mode": "backward",
        "instruction": "我会再念一串数字，请您听完以后倒着输入。",
        "promptDigits": [4, 2, 7],
        "expectedDigits": [7, 2, 4],
        "scoreValue": 1,
    },
]


VIGILANCE_TASK = {
    "id": "tap_on_one",
    "instruction": "接下来会依次播放一串数字。每当您听到数字 1，就按一下按钮。",
    "promptDigits": [5, 2, 1, 3, 9, 4, 1, 1, 8, 0, 6, 2, 1, 5, 1, 9, 4, 5, 1, 1, 1, 4, 1, 9, 0, 5, 1, 1, 2],
    "targetDigit": 1,
    "maxErrorsForPoint": 1,
}


SERIAL_SEVENS_TASK = {
    "id": "serial_subtract_60",
    "instruction": "从 60 开始，每次减去 7，请依次输入结果。",
    "startNumber": 60,
    "expectedAnswers": [53, 46, 39, 32, 25],
}


def build_stage3_snapshot() -> dict:
    return {
        "digitSpanTrials": deepcopy(DIGIT_SPAN_TRIALS),
        "vigilanceTask": deepcopy(VIGILANCE_TASK),
        "serialSevensTask": deepcopy(SERIAL_SEVENS_TASK),
    }
