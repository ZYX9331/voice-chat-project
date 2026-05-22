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
app = FastAPI(title="Voice Chat Backend (AUC + Ark + Session History)", version="0.6")
init_database()

# 从配置读取额外允许的 CORS 域名（环境变量 ALLOW_ORIGINS，逗号分隔）
extra_origins = [o.strip() for o in ALLOW_ORIGINS.split(",") if o.strip()] if ALLOW_ORIGINS else []

# 默认允许的前端地址（本地开发用），并把配置中的额外域名合并进来
allow_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    *extra_origins,
]

# 配置 CORS 中间件，允许跨域请求（开发时通常需要）
app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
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
# companion: 主动消息/助手策略
app.include_router(get_companion_router(STORE_LOCK))
# research: 研究数据与资产管理
app.include_router(get_research_router())
# tts: 文本转语音接口
app.include_router(get_tts_router())
# chat: 聊天接口（需要锁以写入会话）
app.include_router(get_chat_router(STORE_LOCK))
# audio: 音频上传、转码与持久化（需要锁）
app.include_router(get_audio_router(STORE_LOCK))
