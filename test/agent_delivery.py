"""Exercise the Python queue and reviewer against the isolated Worker and Owner MCP."""
import json
from pathlib import Path
import plistlib
import shlex
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools/agent-activity"))
from outbox import Outbox, digest, pack
from capture import capture
from activity import hooks, launch
from review import review


def run(pipe, path):
    plan = json.loads(pipe.stdout.readline())["id"]
    now = int(time.time())
    config = dict(role="sender", organization="rudi", id=plan, host="activity.invalid", device="sender", original=str(path))
    def bridge(role, data):
        print(pack(dict(role=role, input=data)), file=pipe.stdin, flush=True)
        return json.loads(pipe.stdout.readline())
    request = dict(session=digest("example"), source="Codex", target=str(path), mode="implementation", enabled=True,
                   expires=now+100, id=plan, outcomeId="change-export")
    info = dict(cwd=str(path), session_id="example", tool_name="Edit", tool_use_id="edit-001", tool_input={"file_path": "export.mjs"})
    box = Outbox(path, config)
    for phase in ("PreToolUse", "PostToolUse"):
        if phase == "PostToolUse":
            (path / "export.mjs").write_text("export const available = true")
        capture(box, "Codex", dict(info,hook_event_name=phase), request, now, lambda *_:path)
    box.db.close()
    actions = []
    def send(config, data):
        actions.append(data["action"])
        code, result = bridge(config["device"], data)
        assert code == 200, code
        if len(actions) == 1:
            raise ConnectionResetError("Simulated lost response")
        return code, result
    for delay in (0, 11):
        sender = Outbox(path, config, send)
        sender.flush(now + delay)
        counts = sender.status()["counts"]
        sender.db.close()
    assert actions == ["log", "receipt"] and not counts, (actions,counts)
    # Exercise independent private outboxes and grants without connecting to either Mac.
    second = path / "Second Mac"
    second.mkdir(mode=0o700)
    for device, root, host in (("sender",path,"Claude Code"), ("second-mac",second,"Claude Code"),
                               ("second-mac",second,"Codex")):
        cfg = dict(config, device=device, original=str(root))
        destination = root / "sender config.json"
        mode = "codex" if host == "Codex" else "claude"
        for phase in ("PreToolUse","PostToolUse"):
            handler = hooks(destination, mode)["hooks"][phase][0]["hooks"][0]
            assert shlex.split(handler["command"])[-2:] == [str(destination), mode]
        job = plistlib.loads(launch(destination, cfg))
        assert job["ProgramArguments"][-2:] == [str(destination), "flush"]
        assert job["RunAtLoad"] is True and job["StartInterval"] == 10
        session = "example-"+device+"-"+mode
        binding = dict(request, source=host, session=digest(session), target=str(root))
        filename = mode+".mjs"
        inputs = dict(cwd=str(root), session_id=session, tool_use_id="one-edit", tool_name="Write",
                      tool_input={"file_path": str(root / filename)})
        if mode == "codex":
            inputs.update(tool_name="apply_patch",tool_input={"command":"*** Begin Patch\n*** Add File: "+filename+"\n+example\n*** End Patch"})
        box = Outbox(root, cfg)
        for phase in ("PreToolUse", "PostToolUse"):
            if phase == "PostToolUse":
                (root / filename).write_text("example")
            capture(box, host, dict(inputs,hook_event_name=phase), binding, now, lambda *_:root)
        assert box.status()["counts"] == {"pending":1}
        box.db.close()
        restart = Outbox(root,cfg,send)
        restart.flush(now+12)
        assert restart.status()["counts"] == {}
        restart.db.close()
    reviewer = Outbox(path, dict(config, role="reviewer",device="reviewer",sender="sender",start=now-600,sources=[]), send)
    check = review(reviewer, now+20, True)
    assert not check["incomplete"] and not check["proposals"] and not check["pending"]
    reviewer.flush(now+21)
    assert not reviewer.status()["counts"]
    reviewer.db.close()
    assert bridge("inspect", {}) == dict(events=4, outcomes=1, sources=["Claude Code"]*2+["Codex"]*2,
                                          unchanged=True,tasks=0,coverage=1)
    print("PASS two simulated Macs, both hosts, four reports, one outcome, lost reply, daily review and fresh Owner read")


with tempfile.TemporaryDirectory() as folder:
    with subprocess.Popen(["node","cloudflare/agent-bridge.mjs"], cwd=ROOT, text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as pipe:
        try:
            run(pipe, Path(folder).resolve())
        finally:
            pipe.stdin.close()
            pipe.wait(timeout=15)
