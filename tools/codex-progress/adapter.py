"""Progress-only sender. Authentication belongs to the approved owner transport."""
from dataclasses import dataclass
import re
import time

_KEY = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}")
_BLOCK = re.compile(r"@|[/\\]|[{}<>\x60]|(?:\d[ .()-]?){8}|"
                    r"\b(?:bearer|secret|password|api[_ -]?key|token|credential|transcript|respondent)\b|"
                    r"\b[A-Za-z0-9_-]{32,}\b", re.I)
_KINDS = ("request", "progress", "blocker", "scope", "review", "result", "saved", "activity")


def require(ok):
    if not ok:
        raise ValueError("Unverified progress request or receipt")


@dataclass(frozen=True)
class Destination:
    plan_id: int
    uuid: str
    kind: str
    source: str

    def __post_init__(self):
        require(type(self.plan_id) is int and 0 < self.plan_id < 2**53 and
                _KEY.fullmatch(self.uuid) and self.kind in ("project", "campaign", "role") and
                re.fullmatch(r"codex:[a-z0-9-]{1,64}", self.source))

    def verify(self, report, title):
        require(report["planId"] == self.plan_id and report["planUuid"] == self.uuid and
                report["type"] == self.kind and title and report["project"] == title and
                sum(row["source"] == self.source for row in report["sources"]) == 1)

    def checkpoint(self, task, event, kind, summary, reported):
        require(_KEY.fullmatch(task) and re.fullmatch(r"[0-9a-f]{64}", event) and
                kind in _KINDS and summary.strip() and len(summary) <= 240 and
                summary.isprintable() and not _BLOCK.search(summary) and
                type(reported) is int and 0 < reported <= time.time() + 60)
        return dict(planId=self.plan_id, planUuid=self.uuid, type=self.kind, source=self.source,
                    taskId=task, eventId=event, kind=kind, summary=summary, reportedAt=reported)

    def send(self, transport, body):
        # Reconstruct from an allowlist including the immutable destination.
        # No URL, status, grant, caller identity, command or arbitrary JSON.
        checked = self.checkpoint(body["taskId"], body["eventId"], body["kind"],
                                  body["summary"], body["reportedAt"])
        require(type(body["planId"]) is int and body == checked)
        result = transport("codex-progress", checked)
        require(result["eventId"] == checked["eventId"] and type(result["duplicate"]) is bool)
        return result
