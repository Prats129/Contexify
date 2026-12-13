import uuid
from enum import Enum
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator


class ChatMode(str, Enum):
    AUTO = "AUTO"
    DOCUMENT_RAG = "DOCUMENT_RAG"
    WEB_SEARCH = "WEB_SEARCH"
    MULTIMODAL = "MULTIMODAL"
    IMAGE_GENERATION = "IMAGE_GENERATION"


MODE_ALIASES: Dict[str, ChatMode] = {
    "DOC": ChatMode.DOCUMENT_RAG,
    "RAG": ChatMode.DOCUMENT_RAG,
    "DOCUMENT": ChatMode.DOCUMENT_RAG,
    "DOCUMENT_RAG": ChatMode.DOCUMENT_RAG,
    "WEB": ChatMode.WEB_SEARCH,
    "SEARCH": ChatMode.WEB_SEARCH,
    "WEB_SEARCH": ChatMode.WEB_SEARCH,
    "VISION": ChatMode.MULTIMODAL,
    "MULTIMODAL": ChatMode.MULTIMODAL,
    "DRAW": ChatMode.IMAGE_GENERATION,
    "IMAGE": ChatMode.IMAGE_GENERATION,
    "IMAGE_GENERATION": ChatMode.IMAGE_GENERATION,
    "AUTO": ChatMode.AUTO,
}


def normalize_chat_mode(
    val: Any, default: Optional[ChatMode] = ChatMode.AUTO
) -> Optional[ChatMode]:
    """Normalize strings, aliases, or enum members to a valid ChatMode instance."""
    if val is None:
        return default
    if isinstance(val, ChatMode):
        return val
    if isinstance(val, str):
        cleaned = val.strip().upper()
        if cleaned in MODE_ALIASES:
            return MODE_ALIASES[cleaned]
        try:
            return ChatMode(cleaned)
        except ValueError:
            return default
    return default


class MediaAttachment(BaseModel):
    id: Optional[str] = None
    url: str = ""
    file_type: str = "image"
    file_name: Optional[str] = None
    mime_type: Optional[str] = "image/png"
    file_size_bytes: Optional[int] = 0
    media_type: Optional[str] = "upload"  # "upload" | "generated"
    prompt: Optional[str] = None


class MessageReplyReference(BaseModel):
    id: str = Field(..., description="ID of the message being replied to")
    role: str = Field(
        default="assistant",
        description="Role of referenced message ('user' | 'assistant')",
    )
    content: str = Field(
        default="",
        max_length=8_000,
        description="Snippet or text of the referenced message",
    )
    sender_name: Optional[str] = Field(
        default=None, description="Optional display name of the original sender"
    )

    @field_validator("id")
    @classmethod
    def normalize_dom_id(cls, value: str) -> str:
        # Older web replies used the DOM element's ID. Only unwrap a real UUID;
        # unknown timestamp references keep their preview without guessing a target.
        if value.startswith("msg-"):
            raw_id = value[4:]
            try:
                if str(uuid.UUID(raw_id)) == raw_id:
                    return raw_id
            except ValueError:
                pass
        return value


class ChatRequest(BaseModel):
    is_temporary: bool = False
    request_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9_-]{16,128}$")
    session_id: str = Field(
        default_factory=lambda: f"guest_{uuid.uuid4().hex[:12]}",
        description="Unique identifier for chat thread",
    )
    user_id: Optional[str] = Field(
        default=None, description="Optional ID of authenticated user"
    )
    message: Optional[str] = Field(
        default="", max_length=32_000, description="User question or query"
    )
    query: Optional[str] = Field(
        default="", max_length=32_000, description="Alternative field for user query"
    )
    mode: Optional[ChatMode] = Field(default=ChatMode.AUTO)
    attachments: Optional[List[MediaAttachment]] = Field(
        default_factory=list,
        max_length=16,
        description="Attached media such as images or documents",
    )
    reply_to: Optional[MessageReplyReference] = Field(
        default=None,
        description="Optional reference to a prior message being replied to",
    )

    @model_validator(mode="before")
    @classmethod
    def resolve_chat_request(cls, data: Any) -> Any:
        if isinstance(data, dict):
            # 1. Fallback for session_id
            sid = data.get("session_id")
            if not sid:
                data["session_id"] = f"guest_{uuid.uuid4().hex[:12]}"
            else:
                data["session_id"] = str(sid)

            # 2. Case-insensitive mode resolution and aliases
            data["mode"] = normalize_chat_mode(data.get("mode"), default=ChatMode.AUTO)

            # 3. Resolve user_id if provided
            uid = data.get("user_id")
            if uid:
                data["user_id"] = str(uid).strip()

            # 4. Resolve message or query
            msg = data.get("message") or data.get("query") or ""
            data["message"] = str(msg)
            data["query"] = str(msg)

            # 5. Clean attachments
            raw_att = data.get("attachments")
            if isinstance(raw_att, list):
                clean_att = []
                for a in raw_att:
                    if isinstance(a, dict):
                        # Ensure url exists or map from uri
                        if not a.get("url"):
                            a["url"] = a.get("uri") or a.get("file_url") or ""
                        clean_att.append(a)
                data["attachments"] = clean_att
            elif raw_att is None:
                data["attachments"] = []

            # 6. Clean reply_to if passed as dict
            raw_reply = data.get("reply_to")
            if isinstance(raw_reply, dict):
                data["reply_to"] = raw_reply

        return data


class Citation(BaseModel):
    document_id: str
    filename: str
    page_number: Optional[int] = None
    chunk_index: int
    snippet: str
    similarity_score: float


class ConversationSource(BaseModel):
    title: str = Field(max_length=300)
    url: str = Field(max_length=2048)


class ConversationSearchRecord(BaseModel):
    id: str = Field(max_length=128)
    query: str = Field(max_length=256)
    status: Literal["searching", "complete", "unavailable", "limited", "cancelled"]
    sources: List[ConversationSource] = Field(default_factory=list, max_length=4)
    retrieved_at: str


class ConversationActionRecord(BaseModel):
    id: str = Field(max_length=128)
    capability_id: str = Field(max_length=128)
    outcome: Literal[
        "verified",
        "handoff_requested",
        "failed",
        "cancelled",
        "outcome_unknown",
        "unsupported",
    ]
    # A model proposal/client report is not a verified executor receipt.
    evidence: Literal["client_report", "device_receipt", "task_record"] = (
        "client_report"
    )
    task_id: Optional[str] = None


class ConversationMetadata(BaseModel):
    searches: List[ConversationSearchRecord] = Field(default_factory=list, max_length=8)
    actions: List[ConversationActionRecord] = Field(default_factory=list, max_length=16)


class MessageAcknowledgement(BaseModel):
    id: str
    session_id: str
    role: Literal["user", "assistant"]
    created_at: str


class StreamChunkResponse(BaseModel):
    event: Literal["token", "citations", "media", "message", "error", "done"]
    data: str
    citations: Optional[List[Citation]] = None
    media: Optional[MediaAttachment] = None
    message: Optional[MessageAcknowledgement] = None


class SessionState(BaseModel):
    session_id: str
    mode: ChatMode
    title: str = ""
    history_version: int = 0
    document_ids: List[str] = []
    messages: List[Dict[str, Any]] = []
    created_at: str
