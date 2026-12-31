"""Enrollment is separate from hooks. Only an authorized, bounded request can emit."""
import json
import os
from pathlib import Path
import re
import subprocess
import time
from outbox import digest, pack, private, require


def command(cwd, *args):
    result = subprocess.run(args, cwd=cwd, capture_output=True, timeout=4, check=True,
                            env={k: os.environ[k] for k in ("HOME", "PATH", "USER") if k in os.environ})
    return result.stdout.decode().strip()


def verified(config, binding):
    original = Path(config["original"]).resolve(strict=True)
    target = Path(binding["target"]).resolve(strict=True)
    home = Path.home() / ".codex"
    require(command(original, config["python"], "-B", home / "skills/rudi-projects/scripts/organization.py") == "rudi")
    git = ("/usr/bin/git", "rev-parse", "--path-format=absolute")
    require(command(target, *git, "--show-toplevel") == str(target))
    common = Path(command(target, *git, "--git-common-dir")).resolve(strict=True)
    require(common == Path(config["common"]).resolve(strict=True))
    trees = command(target, "/usr/bin/git", "worktree", "list", "--porcelain").splitlines()
    require("worktree " + str(target) in trees)
    require(all(type(binding.get(key, False)) is bool for key in ("unfiled", "isolated")))
    if binding.get("unfiled"):
        # Explicitly reviewed private-only authorization. No fallback on a routing error.
        require(config.get("privateIntake") is True and not binding.get("taskId") and not binding.get("selection"))
    else:
        route = json.loads(command(original, config["python"], "-IB", home / "initiative-routing/resolve.py",
                                   "--target", target, "--expect", binding["selection"]))
        require(route["organization"] == "rudi" and route["selection"] == binding["selection"])
        require([route[k] for k in ("unit", "type", "id")] == config["route"])
    return target


def changes(info, target, source):
    fields = info["tool_input"]
    tool = info["tool_name"]
    if tool == "Bash":
        # Observe only metadata changes inside this request's isolated Git worktree.
        names = command(target, "/usr/bin/git", "ls-files", "--cached", "--others", "--exclude-standard", "-z")
        paths = [name for name in names.split("\0") if name]
    elif source == "Codex" and tool in ("apply_patch", "Write", "Edit") and "command" in fields:
        paths = re.findall(r"^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$", fields["command"], re.M)
    elif tool in ("Write", "Edit", "MultiEdit"):
        paths = [fields.get("file_path")]
    else:
        return
    if not paths and tool != "Bash":
        return
    stamps = []
    for name in sorted(set(paths)):
        base = target if tool == "Bash" else Path(info["cwd"])
        path = (base / name).resolve()
        require(path.is_relative_to(target) and ".git" not in path.relative_to(target).parts)
        try:
            stat = path.stat()
            stamps.append([name, stat.st_mtime_ns, stat.st_size, stat.st_ino])
        except FileNotFoundError:
            stamps.append([name, None])
    return digest(pack(stamps))


def capture(box, source, info, binding, now, verify=verified):
    if (box.config["role"] != "sender" or box.flag("paused") == "1" or binding.get("enabled") is not True
            or info.get("agent_id") or info.get("permission_mode") == "plan" or binding.get("mode") != "implementation"
            or binding["expires"] <= now or binding["source"] != source or binding["id"] != box.config["id"]):
        return
    require(binding["session"] == digest(info["session_id"]) and info["session_id"])
    require(Path(info["cwd"]).resolve() in (Path(box.config["original"]).resolve(),
                                            Path(binding.get("target", box.config["original"])).resolve()))
    phase = info["hook_event_name"]
    if phase in ("SessionStart", "Stop", "Interrupt", "SessionEnd"):
        # No network on the hook path. Prompt the independent process to check pending receipts.
        with box.db:
            box.db.execute("UPDATE queue SET due=0 WHERE receipt IS NULL AND held IS NULL AND due<=?", (now + 10,))
        return
    if phase not in ("PreToolUse", "PostToolUse"):
        return
    target = verify(box.config, binding)
    tool = info["tool_name"]
    if tool == "Bash":
        if binding.get("isolated") is not True or Path(info["tool_input"].get("workdir") or info["cwd"]).resolve() != target:
            return
    stamp = changes(info, target, source)
    if not stamp:
        return
    outcome = binding["outcomeId"]
    request = digest(pack([box.scope, binding["session"], outcome, str(target), binding.get("unfiled", False)]))
    call = info.get("tool_use_id") or info.get("call_id")
    if not isinstance(call, str) or not call:
        return
    key = digest(pack([request, tool, call]))
    with box.db:
        box.db.execute("DELETE FROM signals WHERE observed<?", (now - 3600,))
        if phase == "PreToolUse":
            box.db.execute("INSERT OR REPLACE INTO signals VALUES(?,?,?)", (key, stamp, now))
            return
        prior = box.db.execute("DELETE FROM signals WHERE key=? RETURNING stamp", (key,)).fetchone()
        if not prior or prior[0] == stamp:
            return
        last = box.db.execute("SELECT observed FROM signals WHERE key=?", (request,)).fetchone()
        if last and now - last[0] < 300:
            return
        event = dict(eventId=digest(pack([request, key, stamp])), outcomeId=outcome, source=source,
                     conversation=binding["session"], kind="progress", occurredAt=now,
                     summary="Local worktree changed. Verification pending.")
        if binding.get("taskId"):
            event["taskId"] = binding["taskId"]
        box.db.execute("INSERT OR REPLACE INTO signals VALUES(?,?,?)", (request, stamp, now))
        box.enqueue(event, binding.get("unfiled", False))


def hook(box, source, stream):
    raw = stream.buffer.read(4_000_001)
    if len(raw) > 4_000_000:
        return
    info = json.loads(raw)
    if not info.get("session_id"):
        return
    path = box.path.parent / (digest(info["session_id"]) + ".request.json")
    if not path.exists():
        return
    private(path)
    capture(box, source, info, json.loads(path.read_text()), int(time.time()))
