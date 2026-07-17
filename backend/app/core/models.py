from pydantic import BaseModel
from typing import Any, Literal


class TextChatRequest(BaseModel):
    text: str
    sessionId: str | None = None
    promptMode: str | None = None
    systemPromptOverride: str | None = None
    stage: int | None = None
    assistantMessageId: str | None = None
    ttsEnabled: bool | None = True


class TextChatWebSocketStart(BaseModel):
    type: Literal["start"] = "start"
    token: str
    payload: TextChatRequest


class AudioStreamWebSocketStart(BaseModel):
    type: Literal["start"] = "start"
    token: str


class AdTestResultWebSocketStart(BaseModel):
    type: Literal["start"] = "start"
    token: str


class TtsFullRequest(BaseModel):
    text: str
    sessionId: str | None = None
    cacheKey: str | None = None
    messageId: str | None = None


class LoginRequest(BaseModel):
    username: str
    password: str


class RegisterRequest(BaseModel):
    username: str
    password: str
    role: str | None = None
    organization: str | None = None


class CompanionProactiveRequest(BaseModel):
    sessionId: str
    eventType: str
    idleSec: int | None = None


class SessionSettingsRequest(BaseModel):
    initiativeEnabled: bool | None = None
    initiativeMuted: bool | None = None
    unansweredInitiativeCount: int | None = None


class StartAdTestSessionRequest(BaseModel):
    userId: str
    patientName: str | None = None
    age: int | None = None
    gender: str | None = None
    educationYears: int | None = None
    nativeLanguage: str | None = None
    testBattery: str | None = None
    hearingVisionNote: str | None = None
    testEnvironment: str | None = None
    orientationLocationName: str | None = None
    orientationLocationCity: str | None = None
    consentRecording: bool | None = None
    notes: str | None = None


class AdTestClickRequest(BaseModel):
    clicked: str
    stage: int


class AdTestStageResultRequest(BaseModel):
    stage: int
    track: str = "trackA"
    result: dict[str, Any]
    sessionId: str | None = None


class AdTestStageCompleteRequest(BaseModel):
    stage: int
    sessionId: str | None = None
