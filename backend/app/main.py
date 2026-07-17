"""FastAPI 应用入口。

该文件负责创建 `app` 实例、配置中间件并注册各功能模块（features）为路由。
"""

import asyncio

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import ALLOW_ORIGINS
from app.core.database import init_database
from app.features.audio.routes import get_router as get_audio_router
from app.features.ad_test.routes import get_router as get_ad_test_router
from app.features.admin.routes import get_router as get_admin_router
from app.features.auth.routes import get_router as get_auth_router
from app.features.chat.routes import get_router as get_chat_router
from app.features.companion.routes import get_router as get_companion_router
from app.features.research.routes import get_router as get_research_router
from app.features.sessions.routes import get_router as get_session_router
from app.features.tts.routes import get_router as get_tts_router

# 创建 FastAPI 应用实例（应用名 + 版本）
app = FastAPI(title="Voice Chat Backend (SAUC + Ark + Session History)", version="0.6")
init_database()

# 从配置读取额外允许的 CORS 域名（环境变量 ALLOW_ORIGINS，逗号分隔）
extra_origins = [o.strip() for o in ALLOW_ORIGINS.split(",") if o.strip()] if ALLOW_ORIGINS else []

# 默认允许的前端地址（本地开发用），并把配置中的额外域名合并进来
allow_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://voxsense.pages.dev",
    *extra_origins,
]

# 配置 CORS 中间件，允许跨域请求（开发时通常需要）
app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_origin_regex=r"https://(?:[a-z0-9-]+\.)?voxsense\.pages\.dev",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Accept-Ranges", "Content-Disposition", "Content-Range"],
)

# 全局异步锁，用于保护对磁盘/共享存储（例如 data/ 下的 json）并发访问
STORE_LOCK = asyncio.Lock()

# 注册路由：按功能模块引入，并在需要时传入 `STORE_LOCK` 以保证并发安全
# sessions: 会话历史的读写（需要锁）
app.include_router(get_session_router(STORE_LOCK))
# auth: 登录/注册/当前用户信息
app.include_router(get_auth_router())
# admin: 管理接口（需要锁以安全读取全局数据）
app.include_router(get_admin_router(STORE_LOCK))
# ad-test: AD 筛查初始化、点击上报、阶段音频落盘（需要锁）
app.include_router(get_ad_test_router(STORE_LOCK))
# fluency: Stage 8 词语流畅性 SSE + LLM 蔬菜识别
from app.features.ad_test.fluency_routes import router as fluency_router
app.include_router(fluency_router)
# abstraction: Stage 9 抽象思维 SSE + LLM 状态机
from app.features.ad_test.abstraction_routes import router as abstraction_router
from app.features.ad_test.abstraction_service import recover_pending_formal_jobs
from app.features.ad_test.late_stage_audit import configure_late_stage_audit_store_lock
configure_late_stage_audit_store_lock(STORE_LOCK)
app.include_router(abstraction_router)


@app.on_event("startup")
async def recover_stage9_formal_jobs():
    await recover_pending_formal_jobs()
# recall: Stage 10 延迟回忆 + MIS SSE + 非流式 ASR
from app.features.ad_test.recall_routes import router as recall_router
app.include_router(recall_router)
# orientation: Stage 11 定向 SSE + 非流式 ASR
from app.features.ad_test.orientation_routes import router as orientation_router
app.include_router(orientation_router)
# companion: 主动消息/助手策略
app.include_router(get_companion_router(STORE_LOCK))
# research: 研究数据与资产管理
app.include_router(get_research_router())
# tts: 文本转语音接口
app.include_router(get_tts_router(STORE_LOCK))
# chat: 聊天接口（需要锁以写入会话）
app.include_router(get_chat_router(STORE_LOCK))
# audio: 音频上传、转码与持久化（需要锁）
app.include_router(get_audio_router(STORE_LOCK))
