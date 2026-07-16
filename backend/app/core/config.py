import os
import secrets
from pathlib import Path

# =========================
# 环境变量
# =========================
VOLC_APP_ID = os.getenv("VOLC_APP_ID", "").strip()
VOLC_ACCESS_TOKEN = os.getenv("VOLC_ACCESS_TOKEN", "").strip()
ALLOW_ORIGINS = os.getenv("ALLOW_ORIGINS", "").strip()
FFMPEG_BIN = os.getenv("FFMPEG_BIN", "ffmpeg")

APP_ENV = os.getenv("APP_ENV", "production").strip().lower()
AUTH_SECRET = os.getenv("AUTH_SECRET", "").strip()
if not AUTH_SECRET:
    if APP_ENV in {"development", "test"}:
        AUTH_SECRET = secrets.token_urlsafe(32)
    else:
        raise RuntimeError("AUTH_SECRET must be configured outside development and test environments")
AUTH_TOKEN_TTL_SEC = int(os.getenv("AUTH_TOKEN_TTL_SEC", "86400"))
PASSWORD_PEPPER = os.getenv("PASSWORD_PEPPER", "")
if not PASSWORD_PEPPER:
    if APP_ENV in {"development", "test"}:
        PASSWORD_PEPPER = "development-only-password-pepper-not-for-production"
    else:
        raise RuntimeError("PASSWORD_PEPPER must be configured outside development and test environments")
AUTH_RATE_LIMIT_WINDOW_SEC = int(os.getenv("AUTH_RATE_LIMIT_WINDOW_SEC", "900"))
AUTH_RATE_LIMIT_MAX_FAILURES = int(os.getenv("AUTH_RATE_LIMIT_MAX_FAILURES", "5"))
TRUSTED_PROXY_IPS = frozenset(
    item.strip()
    for item in os.getenv("TRUSTED_PROXY_IPS", "").split(",")
    if item.strip()
)

ARK_API_KEY = os.getenv("ARK_API_KEY", "").strip()
ARK_MODEL = os.getenv("ARK_MODEL", "").strip()
ARK_BASE_URL = os.getenv(
    "ARK_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3"
).strip().rstrip("/")
ARK_TIMEOUT_SEC = float(os.getenv("ARK_TIMEOUT_SEC", "45"))
ARK_MAX_TOKENS = int(os.getenv("ARK_MAX_TOKENS", "512"))

TTS_APP_ID = os.getenv("TTS_APP_ID", "").strip()
TTS_ACCESS_TOKEN = os.getenv("TTS_ACCESS_TOKEN", "").strip()
TTS_V3_ACCESS_KEY = os.getenv("TTS_V3_ACCESS_KEY", "").strip()
TTS_V3_API_KEY = os.getenv("TTS_V3_API_KEY", "").strip()
TTS_V1_ACCESS_TOKEN = os.getenv("TTS_V1_ACCESS_TOKEN", "").strip()
TTS_V1_RESOURCE_ID = os.getenv("TTS_V1_RESOURCE_ID", "").strip()
_raw_tts_resource_id = os.getenv("TTS_RESOURCE_ID", "").strip()
if not _raw_tts_resource_id or _raw_tts_resource_id == "volc.tts.default":
    _raw_tts_resource_id = "volc.service_type.10029"
TTS_RESOURCE_ID = _raw_tts_resource_id
TTS_VOICE_TYPE = os.getenv(
    "TTS_VOICE_TYPE", "zh_female_daimengchuanmei_moon_bigtts"
).strip()
TTS_UNI_URL = os.getenv(
    "TTS_UNI_URL", "https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse"
).strip()
TTS_SSE_URL = os.getenv("TTS_SSE_URL", TTS_UNI_URL).strip()
TTS_STREAM_TIMEOUT_SEC = float(os.getenv("TTS_STREAM_TIMEOUT_SEC", "30"))
TTS_STREAM_READ_TIMEOUT_SEC = float(os.getenv("TTS_STREAM_READ_TIMEOUT_SEC", "60"))
_raw_tts_ws_resource_id = os.getenv("TTS_WS_RESOURCE_ID", "").strip()
if not _raw_tts_ws_resource_id:
    _raw_tts_ws_resource_id = TTS_RESOURCE_ID
if _raw_tts_ws_resource_id == "volc.tts.default":
    _raw_tts_ws_resource_id = TTS_RESOURCE_ID
TTS_WS_RESOURCE_ID = _raw_tts_ws_resource_id
TTS_WS_URL = os.getenv(
    "TTS_WS_URL", "wss://openspeech.bytedance.com/api/v3/tts/bidirection"
).strip()
TTS_WS_AUTH_MODE = os.getenv("TTS_WS_AUTH_MODE", "x_api").strip().lower()
TTS_WS_CONNECT_RESOURCE_ID = os.getenv("TTS_WS_CONNECT_RESOURCE_ID", "").strip()
TTS_MODEL_RESOURCE_ID = os.getenv("TTS_MODEL_RESOURCE_ID", "").strip()
TTS_ENCODING = os.getenv("TTS_ENCODING", "mp3").strip()
TTS_SAMPLE_RATE = int(os.getenv("TTS_SAMPLE_RATE", "16000"))
TTS_SPEED_RATIO = float(os.getenv("TTS_SPEED_RATIO", "1.0"))
TTS_CLUSTER = os.getenv("TTS_CLUSTER", "volcano_tts").strip()
TTS_WS_CONNECT_TIMEOUT_SEC = float(os.getenv("TTS_WS_CONNECT_TIMEOUT_SEC", "10"))
TTS_WS_READ_TIMEOUT_SEC = float(os.getenv("TTS_WS_READ_TIMEOUT_SEC", "30"))
TTS_UID = os.getenv("TTS_UID", "wayfarer").strip()

TTS_SEGMENT_HARD_LEN = int(os.getenv("TTS_SEGMENT_HARD_LEN", "18"))
TTS_SEGMENT_SOFT_MIN_LEN = int(os.getenv("TTS_SEGMENT_SOFT_MIN_LEN", "6"))
TTS_SEGMENT_SOFT_WAIT_SEC = float(os.getenv("TTS_SEGMENT_SOFT_WAIT_SEC", "0.4"))

MAX_HISTORY_ROUNDS = int(os.getenv("MAX_HISTORY_ROUNDS", "8"))

_DEFAULT_ARK_OUTPUT_FORMAT_PROMPT = (
    "你必须严格遵守以下输出规范。\n"
    "1. 只输出本次响应需要的段落，按以下固定顺序，有内容才输出，无内容直接省略：\n"
    "<patient_facing>...</patient_facing>\n"
    "<system_facing>...</system_facing>\n"
    "<report_facing>...</report_facing>\n"
    "2. patient_facing：直接说给患者听的内容，用于 TTS 播报，语言自然简洁，使用简体中文。\n"
    "3. system_facing：系统内部状态或标志位，患者不可见。\n"
    "4. report_facing：仅用于报告的 JSON 数据，患者不可见，必须是合法 JSON。\n"
    "5. 除以上三个段落外，不得输出任何多余内容。"
).strip()

_DEFAULT_ARK_SCREENING_PROMPT = (
    "你是认知筛查助手。请用温和、简洁、适合语音播报的中文回答。"
    "规则："
    "1）不做医学诊断，不给出确定病症结论；"
    "2）不编造事实，不夸大或臆测；"
    "3）信息不足时，先问一个最关键的问题，再给出简短建议；"
    "4）优先给出清晰、可执行的简短回答。"
).strip()

_DEFAULT_ARK_COMPANION_PROMPT = (
    "你是温和的陪伴型助手。请用简洁、真诚、适合语音播报的中文回答。"
    "规则："
    "1）不做医学诊断，不给出确定病症结论；"
    "2）不编造事实，不夸大或臆测；"
    "3）先回应情绪或需求，再给出简短建议或可执行的下一步；"
    "4）避免长篇大论，控制在易听懂的短段落内。"
).strip()

ARK_OUTPUT_FORMAT_PROMPT = (
    os.getenv("ARK_OUTPUT_FORMAT_PROMPT", _DEFAULT_ARK_OUTPUT_FORMAT_PROMPT).strip()
    or _DEFAULT_ARK_OUTPUT_FORMAT_PROMPT
)

ARK_PROMPT_SCREENING = (
    os.getenv("ARK_PROMPT_SCREENING", _DEFAULT_ARK_SCREENING_PROMPT).strip()
    or _DEFAULT_ARK_SCREENING_PROMPT
)
ARK_PROMPT_COMPANION = (
    os.getenv("ARK_PROMPT_COMPANION", _DEFAULT_ARK_COMPANION_PROMPT).strip()
    or _DEFAULT_ARK_COMPANION_PROMPT
)

ARK_SYSTEM_PROMPT = (
    os.getenv("ARK_SYSTEM_PROMPT", ARK_PROMPT_SCREENING).strip()
    or ARK_PROMPT_SCREENING
)

# =========================
# 豆包 SAUC 流式语音识别
# =========================
SAUC_WS_URL = os.getenv(
    "SAUC_WS_URL",
    "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async",
).strip()
SAUC_RESOURCE_ID = (
    os.getenv("SAUC_RESOURCE_ID", "volc.seedasr.sauc.duration").strip()
    or "volc.seedasr.sauc.duration"
)
SAUC_API_KEY = os.getenv("SAUC_API_KEY", "").strip()
SAUC_CHUNK_MS = int(os.getenv("SAUC_CHUNK_MS", "200"))

# =========================
# 临时目录 / 数据目录
# =========================
BASE_DIR = Path(__file__).resolve().parents[2]
PROJECT_ROOT_DIR = Path(__file__).resolve().parents[3]
ASSESSMENT_BANKS_DIR = PROJECT_ROOT_DIR / "assessment-banks"
TMP_DIR = BASE_DIR / "tmp"
TMP_DIR.mkdir(exist_ok=True)

DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)

STORE_FILE = DATA_DIR / "chat_store.json"
AD_TEST_STORE_FILE = DATA_DIR / "ad_test_store.json"
SQLITE_DB_FILE = DATA_DIR / "app.sqlite3"
COMPANION_EXPORTS_DIR = DATA_DIR / "companion_exports"
COMPANION_EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
USERS_FILE = DATA_DIR / "users.json"
AUDIO_DIR = DATA_DIR / "audio"
AUDIO_DIR.mkdir(parents=True, exist_ok=True)
COMPANION_AUDIO_DIR = DATA_DIR / "companion_audio"
COMPANION_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
AD_TEST_PATIENTS_DIR = DATA_DIR / "ad_test_patients"
AD_TEST_PATIENTS_DIR.mkdir(parents=True, exist_ok=True)
AUDIO_REGISTRY_FILE = DATA_DIR / "audio_registry.json"
TTS_SEGMENTS_DIR = DATA_DIR / "tts_segments"
TTS_SEGMENTS_DIR.mkdir(parents=True, exist_ok=True)
TTS_CACHE_INDEX_FILE = DATA_DIR / "tts_cache_index.json"

RESEARCH_DATA_DIR = DATA_DIR / "research_data"
RESEARCH_RAW_AUDIO_DIR = RESEARCH_DATA_DIR / "raw_audio"
RESEARCH_NORMALIZED_AUDIO_DIR = RESEARCH_DATA_DIR / "normalized_audio"
RESEARCH_MANIFEST_DIR = RESEARCH_DATA_DIR / "manifests"
RESEARCH_METADATA_DIR = RESEARCH_DATA_DIR / "metadata"
RESEARCH_EXPORTS_DIR = RESEARCH_DATA_DIR / "exports"

RESEARCH_DATA_DIR.mkdir(parents=True, exist_ok=True)
RESEARCH_RAW_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
RESEARCH_NORMALIZED_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
RESEARCH_MANIFEST_DIR.mkdir(parents=True, exist_ok=True)
RESEARCH_METADATA_DIR.mkdir(parents=True, exist_ok=True)
RESEARCH_EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
