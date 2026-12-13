from contextvars import ContextVar
from dataclasses import dataclass, field
from time import perf_counter


@dataclass
class ChatTiming:
    """Monotonic offsets in milliseconds from entry into the chat endpoint."""

    started_at: float = field(default_factory=perf_counter)
    stages_ms: dict[str, float] = field(default_factory=dict)
    gemini_attempts: int = 0

    def mark(self, stage: str) -> None:
        if stage not in self.stages_ms:
            self.stages_ms[stage] = round((perf_counter() - self.started_at) * 1000, 2)


active_chat_timing: ContextVar[ChatTiming | None] = ContextVar(
    "active_chat_timing", default=None
)
