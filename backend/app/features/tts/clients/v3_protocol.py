import json
import struct
from dataclasses import dataclass
from enum import IntEnum


class MessageType(IntEnum):
    FULL_CLIENT_REQUEST = 0x1
    FULL_SERVER_RESPONSE = 0x9
    AUDIO_ONLY_SERVER = 0xB
    FRONT_END_RESULT_SERVER = 0xC
    ERROR = 0xF


class MessageFlag(IntEnum):
    NO_SEQUENCE = 0x0
    POSITIVE_SEQUENCE = 0x1
    LAST_NO_SEQUENCE = 0x2
    NEGATIVE_SEQUENCE = 0x3
    WITH_EVENT = 0x4


class EventType(IntEnum):
    START_CONNECTION = 1
    FINISH_CONNECTION = 2
    CONNECTION_STARTED = 50
    CONNECTION_FAILED = 51
    CONNECTION_FINISHED = 52
    START_SESSION = 100
    CANCEL_SESSION = 101
    FINISH_SESSION = 102
    SESSION_STARTED = 150
    SESSION_CANCELED = 151
    SESSION_FINISHED = 152
    SESSION_FAILED = 153
    USAGE_RESPONSE = 154
    TASK_REQUEST = 200
    TTS_RESPONSE = 352
    TTS_ENDED = 359


_CONNECTION_EVENTS = {
    EventType.START_CONNECTION,
    EventType.FINISH_CONNECTION,
    EventType.CONNECTION_STARTED,
    EventType.CONNECTION_FAILED,
    EventType.CONNECTION_FINISHED,
}
_SERVER_CONNECTION_EVENTS = {
    EventType.CONNECTION_STARTED,
    EventType.CONNECTION_FAILED,
    EventType.CONNECTION_FINISHED,
}
_SEQUENCE_FLAGS = {MessageFlag.POSITIVE_SEQUENCE, MessageFlag.NEGATIVE_SEQUENCE}


def encode_json(payload: dict) -> bytes:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


@dataclass(frozen=True)
class V3Message:
    message_type: MessageType
    flag: MessageFlag = MessageFlag.NO_SEQUENCE
    event: EventType | int | None = None
    session_id: str = ""
    payload: bytes = b""
    sequence: int = 0
    error_code: int = 0
    connect_id: str = ""

    def to_bytes(self) -> bytes:
        header = bytes((0x11, (self.message_type << 4) | self.flag, 0x10, 0x00))
        body = bytearray()

        if self.flag == MessageFlag.WITH_EVENT:
            if self.event is None:
                raise ValueError("event is required for event frames")
            event = EventType(self.event)
            body.extend(struct.pack(">i", event))
            if event not in _CONNECTION_EVENTS:
                session_id = self.session_id.encode("utf-8")
                body.extend(struct.pack(">I", len(session_id)))
                body.extend(session_id)
        elif self.flag in _SEQUENCE_FLAGS:
            body.extend(struct.pack(">i", self.sequence))
        elif self.message_type == MessageType.ERROR:
            body.extend(struct.pack(">I", self.error_code))

        body.extend(struct.pack(">I", len(self.payload)))
        body.extend(self.payload)
        return header + bytes(body)

    @classmethod
    def from_bytes(cls, data: bytes) -> "V3Message":
        if len(data) < 8:
            raise ValueError("V3 frame is too short")

        header_size = data[0] & 0x0F
        if header_size < 1 or len(data) < header_size * 4 + 4:
            raise ValueError(f"invalid V3 header size: {header_size}")

        message_type = MessageType(data[1] >> 4)
        flag = MessageFlag(data[1] & 0x0F)
        offset = header_size * 4
        sequence = 0
        error_code = 0
        event: EventType | int | None = None
        session_id = ""
        connect_id = ""

        if flag in _SEQUENCE_FLAGS:
            sequence = struct.unpack_from(">i", data, offset)[0]
            offset += 4
        elif message_type == MessageType.ERROR:
            error_code = struct.unpack_from(">I", data, offset)[0]
            offset += 4

        if flag == MessageFlag.WITH_EVENT:
            raw_event = struct.unpack_from(">i", data, offset)[0]
            offset += 4
            try:
                event = EventType(raw_event)
            except ValueError:
                event = raw_event

            if event not in _CONNECTION_EVENTS:
                size = struct.unpack_from(">I", data, offset)[0]
                offset += 4
                session_id = data[offset : offset + size].decode("utf-8")
                offset += size
            elif event in _SERVER_CONNECTION_EVENTS:
                size = struct.unpack_from(">I", data, offset)[0]
                offset += 4
                connect_id = data[offset : offset + size].decode("utf-8")
                offset += size

        payload_size = struct.unpack_from(">I", data, offset)[0]
        offset += 4
        payload = data[offset : offset + payload_size]
        if len(payload) != payload_size or offset + payload_size != len(data):
            raise ValueError("invalid V3 payload length")

        return cls(
            message_type=message_type,
            flag=flag,
            event=event,
            session_id=session_id,
            payload=payload,
            sequence=sequence,
            error_code=error_code,
            connect_id=connect_id,
        )
