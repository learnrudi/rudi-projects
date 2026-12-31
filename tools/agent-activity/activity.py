"""Local activity entry point. Installation and launchd activation are operator actions."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import shlex
import sys
import time
sys.path.insert(0, str(Path(__file__).resolve().parent))
from outbox import Outbox, configuration, digest, pack, require, KEY
from capture import hook, verified
from review import review


def launch(path, config, daily=False):
    require(not daily or config["role"] == "reviewer")
    job = "review" if daily else "flush"
    result = dict(Label="com.rudi.activity." + config["device"] + "." + job,
                  ProgramArguments=[sys.executable, "-IB", str(Path(__file__).resolve()), str(path), job],
                  ProcessType="Background", Umask=0o077)
    if daily:
        result["StartCalendarInterval"] = dict(Hour=6, Minute=15)
    else:
        result.update(RunAtLoad=True, StartInterval=10)
    return plistlib.dumps(result)


def hooks(path, host):
    source = "Codex" if host == "codex" else "Claude Code"
    command = shlex.join([sys.executable, "-IB", str(Path(__file__).resolve()), str(path), host])
    handler = dict(type="command", command=command, timeout=10)
    tool = dict(matcher="^(Write|Edit|MultiEdit|apply_patch|Bash)$", hooks=[handler])
    other = dict(hooks=[handler])
    events = dict(PreToolUse=[tool], PostToolUse=[tool], SessionStart=[other], Stop=[other])
    events["Interrupt" if source == "Codex" else "SessionEnd"] = [other]
    return {"hooks": events}


def bind(path, config, data):
    require(config["role"] == "sender" and data["source"] in ("Codex", "Claude Code"))
    require(data["mode"] == "implementation" and data["id"] == config["id"])
    require(data["enabled"] is True and type(data["expires"]) is int and 0 < data["expires"] - time.time() <= 86400)
    require(KEY.fullmatch(data["outcomeId"]) and len(data["outcomeId"]) >= 8)
    require(set(data) <= {"source", "mode", "id", "enabled", "expires", "session", "selection", "taskId",
                          "target", "outcomeId", "unfiled", "isolated"})
    require(isinstance(data["session"], str) and data["session"] and Path(data["target"]).is_absolute())
    require(not data.get("taskId") or KEY.fullmatch(data["taskId"]))
    verified(config, data)
    data["session"] = digest(data["session"])
    file = path.parent / (data["session"] + ".request.json")
    os.umask(0o077)
    with file.open("x") as output:
        output.write(pack(data))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("config", type=Path)
    parser.add_argument("action", choices=("bind", "codex", "claude", "codex-hooks", "claude-hooks",
                        "status", "pause", "resume", "flush", "review", "dry-run", "sender-plist", "review-plist"))
    args = parser.parse_args()
    path, action = args.config.absolute(), args.action
    config = configuration(path)
    if action.endswith("-plist"):
        sys.stdout.buffer.write(launch(path, config, action == "review-plist"))
        return
    if action.endswith("-hooks"):
        require(config["role"] == "sender")
        print(pack(hooks(path, action.split("-")[0])))
        return
    if action == "bind":
        return bind(path, config, json.load(sys.stdin))
    box = Outbox(path.parent, config)
    try:
        if action in ("codex", "claude"):
            hook(box, "Codex" if action == "codex" else "Claude Code", sys.stdin)
        elif action == "status":
            print(pack(dict(**box.status(), coverage=json.loads(box.flag("coverage", "null")))))
        elif action in ("pause", "resume"):
            box.mark("paused", int(action == "pause"))
        elif action == "flush":
            box.flush()
        else:
            result = review(box, int(time.time()), action == "review")
            if action == "dry-run":
                print(pack(result))
    finally:
        box.db.close()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Do not leak environment, arguments, device material or hook input to logs.
        print("Activity unavailable. Check enrollment and pending delivery.", file=sys.stderr)
        sys.exit(1)
