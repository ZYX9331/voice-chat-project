from dataclasses import dataclass
import re


@dataclass
class StructuredReply:
    patient_text: str
    system_text: str
    report_text: str
    raw_text: str


_SECTION_PATTERNS = {
    "patient_facing": re.compile(
        r"(?:<patient_facing>|\[patient_facing\])\s*(.*?)\s*(?:</patient_facing>|\[/patient_facing\])",
        re.IGNORECASE | re.DOTALL,
    ),
    "system_facing": re.compile(
        r"(?:<system_facing>|\[system_facing\])\s*(.*?)\s*(?:</system_facing>|\[/system_facing\])",
        re.IGNORECASE | re.DOTALL,
    ),
    "report_facing": re.compile(
        r"(?:<report_facing>|\[report_facing\])\s*(.*?)\s*(?:</report_facing>|\[/report_facing\])",
        re.IGNORECASE | re.DOTALL,
    ),
}


def _extract_section(raw_text: str, section_name: str) -> str:
    pattern = _SECTION_PATTERNS[section_name]
    match = pattern.search(raw_text or "")
    if not match:
        return ""
    return (match.group(1) or "").strip()


def _strip_partial_closing_tag(text: str, closing_tags: tuple[str, ...]) -> str:
    trimmed = text or ""
    for tag in closing_tags:
        max_len = min(len(trimmed), len(tag) - 1)
        for size in range(max_len, 0, -1):
            if trimmed.endswith(tag[:size]):
                return trimmed[:-size].rstrip()
    return trimmed


def extract_streamed_patient_text(raw_text: str) -> str:
    cleaned = raw_text or ""
    for opening_tag, closing_tags in (
        ("<patient_facing>", ("</patient_facing>",)),
        ("[patient_facing]", ("[/patient_facing]",)),
    ):
        start = cleaned.find(opening_tag)
        if start == -1:
            continue
        content = cleaned[start + len(opening_tag) :]
        end_positions = [content.find(tag) for tag in closing_tags if tag in content]
        if end_positions:
            content = content[: min(end_positions)]
        else:
            content = _strip_partial_closing_tag(content, closing_tags)
        return content.strip()
    return ""


def parse_structured_reply(raw_text: str) -> StructuredReply:
    cleaned = (raw_text or "").strip()
    patient_text = _extract_section(cleaned, "patient_facing")
    system_text = _extract_section(cleaned, "system_facing")
    report_text = _extract_section(cleaned, "report_facing")

    if not patient_text:
        patient_text = cleaned

    return StructuredReply(
        patient_text=patient_text,
        system_text=system_text,
        report_text=report_text,
        raw_text=cleaned,
    )


def build_structured_reply_meta(reply: StructuredReply) -> dict:
    return {
        "patientFacingText": reply.patient_text,
        "systemFacingText": reply.system_text,
        "reportFacingText": reply.report_text,
        "rawModelReply": reply.raw_text,
    }
