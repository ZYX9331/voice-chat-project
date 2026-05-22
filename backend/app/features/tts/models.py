from dataclasses import dataclass


@dataclass(frozen=True)
class TtsV3Config:
    ws_url: str
    app_id: str
    access_token: str
    auth_mode: str
    ws_connect_resource_id: str
    model_resource_id: str
    voice_type: str
    encoding: str
    sample_rate: int | None
    speed_ratio: float | None
    uid: str
    cluster: str
    connect_timeout_sec: float
    read_timeout_sec: float
