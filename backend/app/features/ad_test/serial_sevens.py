import re

SERIAL_SEVENS_TARGET_COUNT = 5

_SERIAL_SEVENS_CH_DIGITS = {
    "零": 0,
    "〇": 0,
    "一": 1,
    "二": 2,
    "两": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "七": 7,
    "八": 8,
    "九": 9,
}

_NOISE_EXACT = {
    "嗯",
    "啊",
    "呃",
    "那个",
    "等一下",
    "稍等",
    "让我想想",
    "emmm",
    "umm",
    "um",
    "uh",
}

_QUESTION_PATTERNS = (
    "多少",
    "减几",
    "减什么",
    "刚才",
    "前面",
    "之前",
    "忘了",
    "什么数",
    "几来着",
)

_GIVE_UP_PATTERNS = (
    "不知道",
    "不会",
    "不记得",
    "想不起来",
    "算不出来",
)

_NOISE_CHARS = set("嗯啊呃额哦唔诶欸….,!?？！。，、 ")


def _parse_serial_chinese_number(token: str) -> int | None:
    token = (token or "").strip()
    if not token:
        return None
    if all(ch in _SERIAL_SEVENS_CH_DIGITS for ch in token):
        value = 0
        for ch in token:
            value = value * 10 + _SERIAL_SEVENS_CH_DIGITS[ch]
        return value
    if "十" not in token:
        return None
    left, right = token.split("十", 1)
    if left == "":
        tens = 1
    elif len(left) == 1 and left in _SERIAL_SEVENS_CH_DIGITS:
        tens = _SERIAL_SEVENS_CH_DIGITS[left]
    else:
        return None
    if right == "":
        ones = 0
    elif len(right) == 1 and right in _SERIAL_SEVENS_CH_DIGITS:
        ones = _SERIAL_SEVENS_CH_DIGITS[right]
    else:
        return None
    return tens * 10 + ones


def extract_serial_sevens_numbers(text: str) -> list[int]:
    if not text:
        return []
    values: list[int] = []
    for raw in re.findall(r"\d{1,4}", text):
        try:
            values.append(int(raw))
        except Exception:
            continue
    if values:
        return values
    for token in re.findall(r"[零〇一二两三四五六七八九十]{1,4}", text):
        value = _parse_serial_chinese_number(token)
        if value is not None:
            values.append(value)
    return values


def is_serial_sevens_noise(text: str) -> bool:
    stripped = (text or "").strip()
    if not stripped:
        return True
    lowered = stripped.lower()
    if len(stripped) <= 1:
        return True
    if lowered in _NOISE_EXACT:
        return True
    return all(ch in _NOISE_CHARS for ch in stripped)


def is_serial_sevens_question(text: str) -> bool:
    stripped = (text or "").strip()
    return any(pattern in stripped for pattern in _QUESTION_PATTERNS)


def is_serial_sevens_give_up(text: str) -> bool:
    stripped = (text or "").strip()
    return any(pattern in stripped for pattern in _GIVE_UP_PATTERNS)


def classify_serial_sevens_text(text: str) -> tuple[str, list[int]]:
    stripped = (text or "").strip()
    if is_serial_sevens_noise(stripped):
        return "noise", []
    numbers = extract_serial_sevens_numbers(stripped)
    if numbers:
        return "number", numbers
    if is_serial_sevens_give_up(stripped):
        return "give_up", []
    if is_serial_sevens_question(stripped):
        return "question", []
    return "noise", []
