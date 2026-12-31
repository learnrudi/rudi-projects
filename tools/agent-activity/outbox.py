"""Durable, scoped delivery. No chat history or provider credentials in SQLite."""
import hashlib
import http.client
import json
import os
import re
import sqlite3
import subprocess
import time
import uuid
from pathlib import Path

FIELDS = ("eventId", "outcomeId", "taskId", "source", "conversation", "kind", "summary", "occurredAt", "evidence")
KEY = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}")
BLOCK = re.compile(r"@|[/\\]|[{}<>\x60]|(?:\d[ .()-]?){8}|\b(?:bearer|secret|password|api[_ -]?key|token|credential|transcript|respondent)\b|[A-Za-z0-9_-]{32,}", re.I)
REFERENCE = re.compile(r"(?:pr|commit|document|test|approval|deploy|receipt):[a-zA-Z0-9._-]{1,80}")


def require(ok):
    if not ok:
        raise ValueError("Unverified activity input")


def pack(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def validate(event, role):
    require(set(event).issubset(FIELDS))
    for key in ("eventId", "outcomeId"):
        require(KEY.fullmatch(event[key]) and len(event[key]) >= 8)
    for key in ("taskId", "conversation"):
        require(key not in event or KEY.fullmatch(event[key]))
    if role == "sender":
        require(event["source"] in ("Codex", "Claude Code"))
        require(event["kind"] in ("progress", "evidence", "blocker", "result", "correction"))
    else:
        require(role == "reviewer" and event["source"] == "Reviewer" and event["kind"] in ("coverage", "gap"))
    text = event["summary"]
    require(text.isprintable() and text.strip() and len(text.encode("utf-16-le")) <= 480 and not BLOCK.search(text))
    refs = event.get("evidence", [])
    require(isinstance(refs, list) and len(refs) <= 6 and all(REFERENCE.fullmatch(ref) for ref in refs))
    require(type(event["occurredAt"]) is int and 0 < event["occurredAt"] <= time.time() + 60)
    return pack({k: event[k] for k in FIELDS if k in event})


def private(path):
    stat = path.lstat()
    require(not path.is_symlink() and stat.st_uid == os.getuid() and not stat.st_mode & 0o077)


def configuration(path):
    private(path.parent)
    private(path)
    config = json.loads(path.read_text())
    require(config["organization"] == "rudi" and str(uuid.UUID(config["id"])) == config["id"])
    require(config["role"] in ("sender", "reviewer") and KEY.fullmatch(config["device"]))
    require(re.fullmatch(r"[a-z0-9-]+(?:\.[a-z0-9-]+)+", config["host"]))
    return config


def transport(config, body):
    # One HTTPS origin, no redirect handling, no Owner credentials.
    raw = subprocess.run(["/usr/bin/security", "find-generic-password", "-w", "-s",
                          "rudi.activity." + config["device"], "-a", config["host"]],
                         capture_output=True, timeout=10, check=True).stdout.strip()
    require(re.fullmatch(rb"[a-f0-9]{64}", raw))
    connection = http.client.HTTPSConnection(config["host"], timeout=10)
    try:
        connection.request("POST", "/v1/events", pack(dict(organization="rudi", **body)).encode(),
                           {"Authorization": "Bearer " + raw.decode(), "Content-Type": "application/json"})
        response = connection.getresponse()
        return response.status, json.loads(response.read(131072)) if response.status == 200 else {}
    finally:
        connection.close()


class Outbox:
    def __init__(self, root, config, send=transport):
        private(root)
        self.config, self.send = config, send
        self.scope = digest(pack([config[k] for k in ("host", "device", "id", "role", "organization")]))
        self.path = Path(root) / (config["device"] + ".sqlite")
        if self.path.exists() or self.path.is_symlink():
            private(self.path)
        os.umask(0o077)
        self.db = sqlite3.connect(self.path, timeout=2)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS queue (
          key TEXT PRIMARY KEY, scope TEXT, destination TEXT, body TEXT, fingerprint TEXT,
          tries INTEGER DEFAULT 0, due INTEGER DEFAULT 0, held TEXT, receipt TEXT);
        CREATE TABLE IF NOT EXISTS flags (key TEXT PRIMARY KEY,value TEXT);
        CREATE TABLE IF NOT EXISTS signals (key TEXT PRIMARY KEY,stamp TEXT,observed INTEGER);
        """)

    def flag(self, key, default=None):
        row = self.db.execute("SELECT value FROM flags WHERE key=?", (key,)).fetchone()
        return row[0] if row else default

    def mark(self, key, value):
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO flags VALUES(?,?)", (key, str(value)))

    def enqueue(self, event, unfiled=False):
        body = validate(event, self.config["role"])
        require(type(unfiled) is bool)
        require(not unfiled or self.config.get("privateIntake") is True and
                self.config["role"] == "sender" and "taskId" not in event)
        target = None if unfiled else self.config["id"]
        fingerprint = digest(pack([target, body]))
        key = event["eventId"]
        with self.db:
            self.db.execute("INSERT OR IGNORE INTO queue(key,scope,destination,body,fingerprint) VALUES(?,?,?,?,?)",
                            (key, self.scope, target, body, fingerprint))
            row = self.db.execute("SELECT * FROM queue WHERE key=?", (key,)).fetchone()
            require(row["scope"] == self.scope and row["fingerprint"] == fingerprint)

    def status(self):
        rows = self.db.execute("""SELECT COALESCE(held,'pending') reason,count(*) n FROM queue
          WHERE receipt IS NULL GROUP BY held""")
        return dict(paused=self.flag("paused") == "1", counts={row[0]: row[1] for row in rows})

    def check(self, row):
        if row["scope"] != self.scope or row["destination"] not in (None, self.config["id"]):
            return "scope changed"
        if row["destination"] is None and self.config.get("privateIntake") is not True:
            return "intake disabled"
        event = json.loads(row["body"])
        if digest(pack([row["destination"], validate(event, self.config["role"])])) != row["fingerprint"]:
            return "invalid payload"
        code, result = 404, {}
        if row["tries"]:
            code, result = self.send(self.config, dict(action="receipt", eventId=row["key"]))
        if code == 404:
            payload = dict(action="log", event=event)
            if row["destination"]:
                payload["id"] = row["destination"]
            code, result = self.send(self.config, payload)
        if code in (408, 429) or code >= 500:
            return None
        if code != 200:
            return {401: "access denied", 403: "grant or scope revoked", 409: "event conflict"}.get(code, "invalid request")
        if (result.get("eventId") != row["key"] or result.get("fingerprint") != row["fingerprint"]
                or result.get("occurredAt") != event["occurredAt"] or not result.get("received")
                or result.get("id") != row["destination"] and not (row["destination"] is None and result.get("resolved"))):
            return "receipt mismatch"
        with self.db:
            self.db.execute("UPDATE queue SET receipt=?,body=NULL,held=NULL WHERE key=?",
                            (result["received"], row["key"]))
        return "confirmed"

    def flush(self, now=None):
        now = int(time.time()) if now is None else now
        for _ in range(25):
            if self.flag("paused") == "1":
                return
            with self.db:
                row = self.db.execute("""UPDATE queue SET tries=tries+1,due=?+min(3600,10*(1<<min(tries,9)))
                  WHERE key=(SELECT key FROM queue WHERE held IS NULL AND receipt IS NULL AND due<=?
                  ORDER BY due,rowid LIMIT 1) RETURNING *""", (now, now)).fetchone()
            if not row:
                return
            try:
                # An interrupted first attempt always checks the receipt before redelivery.
                reason = self.check(dict(row, tries=row["tries"] - 1))
            except (OSError, http.client.HTTPException, subprocess.SubprocessError, json.JSONDecodeError):
                return
            except (KeyError, ValueError, TypeError):
                reason = "invalid payload"
            if reason is None:
                return
            if reason != "confirmed":
                with self.db:
                    self.db.execute("UPDATE queue SET held=? WHERE key=? AND receipt IS NULL", (reason, row["key"]))
                if reason in ("access denied", "grant or scope revoked"):
                    self.mark("paused", "1")
                    return
