"""Read bounded evidence, propose a review, never write tasks or correct history."""
import http.client
import json
import os
from pathlib import Path
import sqlite3
import subprocess
from outbox import digest, KEY, pack, private, REFERENCE, require


def hosted(box, start, end):
    cursor, items, complete = 0, [], True
    while True:
        code, page = box.send(box.config, dict(action="review", id=box.config["id"], start=start, end=end, after=cursor))
        require(code == 200 and page["id"] == box.config["id"])
        items.extend(page["items"])
        if page["github"] == "incomplete" or box.config.get("github") and page["github"] != "checked":
            complete = False
        if page["next"] is None:
            return items, complete
        require(type(page["next"]) is int and page["next"] > cursor)
        cursor = page["next"]


def pending(box):
    # Same-device sender, never scan directories or open transcript databases.
    device = box.config.get("sender")
    if not device:
        return set()
    require(KEY.fullmatch(device))
    path = box.path.parent / (device + ".sqlite")
    private(path)
    require(path.is_file() and device != box.config["device"])
    scope = digest(pack([box.config["host"], device, box.config["id"], "sender", "rudi"]))
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
    try:
        require(not db.execute("SELECT 1 FROM queue WHERE receipt IS NULL AND scope<>? LIMIT 1", (scope,)).fetchone())
        return {row[0] for row in db.execute("SELECT key FROM queue WHERE scope=? AND destination=? AND receipt IS NULL",
                                            (scope, box.config["id"]))}
    finally:
        db.close()


def provider(source, plan, start, end):
    # Pre-approved read-only bridges run outside the agent with their own grants.
    path = Path(source["reader"])
    require(path.is_absolute() and not path.is_symlink() and not path.stat().st_mode & 0o022)
    require(path.stat().st_uid in (0, os.getuid()) and KEY.fullmatch(source["linkId"]))
    cursor, seen = None, set()
    while True:
        query = dict(organization="rudi", id=plan, linkId=source["linkId"], start=start, end=end, cursor=cursor)
        raw = subprocess.run([str(path)], input=pack(query), capture_output=True, text=True, check=True,
                             timeout=30, env={"PATH": "/usr/bin:/bin", "HOME": str(Path.home())})
        data = json.loads(raw.stdout)
        require(data["scope"] == query and data["complete"] is True)
        require(isinstance(data["items"], list) and len(data["items"]) <= 100)
        for item in data["items"]:
            require(isinstance(item, dict) and set(item) <= {"ref", "at", "eventId"} and REFERENCE.fullmatch(item["ref"]))
            require(type(item["at"]) is int and start <= item["at"] < end)
            require("eventId" not in item or KEY.fullmatch(item["eventId"]))
            yield item
        cursor = data["next"]
        if cursor is None:
            return
        require(KEY.fullmatch(cursor) and cursor not in seen)
        seen.add(cursor)


def review(box, end, publish=False, read=provider):
    require(box.config["role"] == "reviewer")
    if box.flag("paused") == "1":
        return {"paused": True}
    plan = box.config["id"]
    cursor = "review-" + box.scope
    start = int(box.flag(cursor, box.config["start"]))
    require(0 < start < end)
    first = max(1, start - 86400)
    failed, refs, evidence, reported, waiting = [], {}, set(), set(), set()
    errors = (OSError, ValueError, TypeError, KeyError, http.client.HTTPException, subprocess.SubprocessError, sqlite3.Error)
    try:
        rows, github = hosted(box, first, end)
        if not github:
            failed.append("GitHub")
        for row in rows:
            if row["type"] == "reported":
                evidence.update(row["evidence"])
                reported.add(row["eventId"])
            elif row["type"] in ("github", "document") and start <= row["at"]:
                refs[row["ref"]] = row
    except errors:
        failed.append("Workspace")
    try:
        waiting = pending(box)
    except errors:
        failed.append("sender")
    for source in box.config["sources"]:
        try:
            rows = list(read(source, plan, start, end))
            for item in rows:
                refs[item["ref"]] = item
        except errors:
            require(KEY.fullmatch(source["linkId"]))
            failed.append(source["linkId"])
    guesses = []
    if "Workspace" not in failed and "sender" not in failed:
        for ref, item in sorted(refs.items()):
            if ref in evidence or item.get("eventId") in reported | waiting:
                continue
            key = digest(pack([plan, ref]))
            guesses.append(dict(eventId=key, outcomeId=key, kind="gap", evidence=[ref], source="Reviewer",
                                occurredAt=item["at"], summary="Linked evidence has no matching report. Check the task and recent activity."))
    result = dict(start=start, end=end, incomplete=failed, pending=len(waiting), proposals=len(guesses))
    if publish:
        for event in guesses:
            box.enqueue(event)
        summary = ("Review incomplete" if failed else "Review completed") + ". "
        summary += f"{len(guesses)} possible omissions, {len(waiting)} pending deliveries and {len(failed)} unchecked sources."
        if failed:
            summary += " Check local review status."
        key = digest(pack([plan, start, end, summary]))
        box.enqueue(dict(eventId=key, outcomeId=key, kind="coverage", source="Reviewer", occurredAt=end, summary=summary))
        box.mark("coverage", pack(result))
        # A sender may be offline for longer than one daily window. Revisit
        # its pending evidence after delivery or an operator's hold decision.
        if not failed and not waiting:
            box.mark(cursor, end)
    return result
