import re
from pathlib import Path

from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import FileResponse

from app.core.config import TTS_SEGMENTS_DIR
from app.core.models import TtsFullRequest
from app.features.auth.service import get_user_from_authorization
from app.features.sessions.service import update_message_audio_url
from app.features.tts.service import synthesize_tts_full_text_cached


def get_router(store_lock=None):
    router = APIRouter()

    def require_user(authorization: str | None):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")
        return user

    @router.get("/tts/{filename}")
    def get_tts_segment(filename: str):
        if Path(filename).name != filename:
            raise HTTPException(status_code=400, detail="invalid filename")

        if not re.fullmatch(r"[A-Za-z0-9._-]+\.(mp3|wav|ogg|pcm)", filename):
            raise HTTPException(status_code=400, detail="invalid tts filename")

        path = TTS_SEGMENTS_DIR / filename
        if not path.exists():
            raise HTTPException(status_code=404, detail="file not found")

        suffix = path.suffix.lower()
        if suffix == ".mp3":
            media_type = "audio/mpeg"
        elif suffix == ".ogg":
            media_type = "audio/ogg"
        elif suffix == ".pcm":
            media_type = "audio/pcm"
        else:
            media_type = "audio/wav"
        return FileResponse(
            path=str(path),
            media_type=media_type,
            filename=filename,
        )

    @router.post("/tts/full")
    async def tts_full(
        payload: TtsFullRequest,
        authorization: str | None = Header(default=None),
    ):
        text = (payload.text or "").strip()
        if not text:
            raise HTTPException(status_code=400, detail="text is required")

        try:
            user = None
            if payload.sessionId and payload.messageId:
                user = require_user(authorization)
            audio_url = await synthesize_tts_full_text_cached(
                text=text,
                session_id=payload.sessionId,
                cache_key=payload.cacheKey,
            )
            if user and payload.sessionId and payload.messageId:
                if store_lock is None:
                    session = update_message_audio_url(
                        payload.sessionId,
                        user.get("id"),
                        payload.messageId,
                        audio_url,
                    )
                else:
                    async with store_lock:
                        session = update_message_audio_url(
                            payload.sessionId,
                            user.get("id"),
                            payload.messageId,
                            audio_url,
                        )
                if not session:
                    raise HTTPException(status_code=404, detail="message not found")
            return {"audioUrl": audio_url}
        except HTTPException:
            raise
        except RuntimeError as e:
            raise HTTPException(status_code=500, detail=str(e))
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"未处理异常：{str(e)}")

    return router

