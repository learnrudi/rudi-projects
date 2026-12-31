"""Synthetic enrollment only. Exercise real disk persistence and lost replies."""
import json
from pathlib import Path
import plistlib
import shlex
import subprocess
import sys
import tempfile
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parent))
from activity import hooks, launch
from capture import capture
from outbox import Outbox, digest, pack, validate
from review import review
from scorecard import score, compare

PLAN = "88c6d285-7ab5-4ea2-af87-2a1b7ae35092"
CONFIG = dict(organization="rudi", id=PLAN, device="local", role="sender", host="activity.invalid")
EVENT = dict(eventId="example-event", outcomeId="example-outcome", source="Codex", kind="progress",
             summary="Export edited locally.", occurredAt=1700000000)
NOW = EVENT["occurredAt"]


class Activity(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.path = Path(root.name).resolve()
        self.config = dict(CONFIG, original=str(self.path))
        self.box = self.open(self.config)

    def open(self, config, send=None):
        box = Outbox(self.path, config, send)
        self.addCleanup(box.db.close)
        return box

    def test_interrupted_edit_for_each_host_and_noise(self):
        for host in ("Codex", "Claude Code"):
            file = self.path / host
            binding = dict(source=host, session=digest(host), enabled=True, mode="implementation", expires=NOW+2000,
                           id=PLAN, outcomeId="request-001", taskId="task-1")
            info = dict(session_id=host, cwd=str(self.path), tool_use_id="abc", tool_name="Write",
                        tool_input=dict(file_path=str(file), content="Private marker"))
            def signal(phase, **fields):
                capture(self.box, host, dict(info, hook_event_name=phase, **fields), binding, NOW, lambda *_: self.path)
            signal("PreToolUse", permission_mode="plan")
            signal("PostToolUse", agent_id="child")
            signal("PostToolUse", tool_name="Read")
            signal("PreToolUse")
            signal("PostToolUse")
            signal("PreToolUse")
            file.write_text("Private marker")
            signal("PostToolUse")
            self.assertEqual(self.box.status()["counts"]["pending"], 1 if host == "Codex" else 2)
            signal("PreToolUse")
            file.write_text("Private marker again")
            signal("PostToolUse")
            signal("Stop")
        rows = self.box.db.execute("SELECT body FROM queue").fetchall()
        self.assertEqual(len(rows), 2)
        for row in rows:
            self.assertNotIn("Private marker", row[0])
            self.assertNotIn(str(self.path), row[0])
            self.assertEqual(json.loads(row[0])["taskId"], "task-1")

    def test_codex_patch_and_unfiled(self):
        self.config["privateIntake"] = True
        binding = dict(source="Codex", session=digest("s"), enabled=True, mode="implementation", expires=NOW+10,
                       id=PLAN, outcomeId="request-001", unfiled=True)
        data = dict(session_id="s", cwd=str(self.path), tool_name="apply_patch", tool_use_id="patch-01",
                    tool_input={"command": "*** Begin Patch\n*** Add File: hello\n+private\n*** End Patch"})
        for stage in ("PreToolUse", "PostToolUse"):
            if stage == "PostToolUse":
                (self.path / "hello").write_text("private")
            capture(self.box, "Codex", dict(data, hook_event_name=stage), binding, NOW, lambda *_: self.path)
        row = self.box.db.execute("SELECT * FROM queue").fetchone()
        self.assertIsNone(row["destination"])
        self.assertNotIn("private", row["body"])

    def test_closed_agents_offline_lost_response_and_restart(self):
        requests, receipts = [], {}
        def send(config, body):
            requests.append(body["action"])
            if len(requests) == 1:
                raise OSError("offline")
            if body["action"] == "receipt":
                return (200, receipts[body["eventId"]]) if receipts else (404, {})
            event = body["event"]
            receipts[event["eventId"]] = dict(id=body["id"], eventId=event["eventId"], received="2026-01-01T00:00:00Z",
                 occurredAt=event["occurredAt"], fingerprint=digest(pack([body["id"],validate(event,"sender")])))
            raise ConnectionResetError()
        self.box.enqueue(EVENT)
        self.box.enqueue(EVENT)
        self.box.db.close()
        for delay in (0, 2, 10, 31):
            sender = self.open(self.config, send)
            sender.flush(NOW+delay)
        self.assertEqual(requests, ["log", "receipt", "log", "receipt"])
        self.assertEqual(len(receipts), 1)
        self.assertEqual(sender.status()["counts"], {})
        self.assertIsNone(sender.db.execute("SELECT body FROM queue").fetchone()[0])
        sender.enqueue(EVENT)
        sender.flush(NOW+100)
        self.assertEqual(len(requests), 4)
        with self.assertRaises(ValueError):
            sender.enqueue(dict(EVENT, summary="Changed"))

    def test_pause_scope_drift_revoke_and_bad_receipt(self):
        self.box.enqueue(EVENT)
        self.box.mark("paused", 1)
        self.box.flush(NOW)
        self.box.mark("paused", 0)
        other = self.open(dict(CONFIG, id="other"))
        other.flush(NOW)
        self.assertEqual(other.status()["counts"], {"scope changed": 1})
        for key, status, reason in [("wrong-key",200,"receipt mismatch"), ("denied-id",403,"grant or scope revoked")]:
            self.box.enqueue(dict(EVENT, eventId=key))
            self.box.send = lambda *_: (status, {})
            self.box.flush(NOW)
            self.assertEqual(self.box.status()["counts"][reason], 1)
        self.assertTrue(self.box.status()["paused"])

    def test_reject_unsafe_before_storage(self):
        for change in [dict(prompt="secret"), dict(summary="/home/private"), dict(summary="token"),
                       dict(summary="x"*241), dict(evidence=["https://secret.invalid"]), dict(status="Done")]:
            with self.assertRaises(ValueError):
                self.box.enqueue(dict(EVENT, **change))
        self.assertEqual(self.box.status()["counts"], {})

    def test_daily_paging_pending_dry_run_recovery_and_deduplication(self):
        self.box.enqueue(EVENT)
        config = dict(CONFIG, role="reviewer", device="daily", sender="local", start=NOW-10,
                      sources=[dict(linkId="journal"), dict(linkId="docs")])
        def send(_, body):
            self.assertEqual(body["action"], "review")
            item = dict(type="reported", eventId="other-item", evidence=["pr:demo-2"])
            items = [item] if body["after"] else [dict(type="github", ref="pr:demo-2", at=NOW)]
            if body["after"] and delivered:
                items.append(dict(type="reported",eventId=EVENT["eventId"],evidence=[]))
            return 200, dict(id=PLAN, github="checked", next=None if body["after"] else 7, items=items)
        reviewer = self.open(config, send)
        def source(link, *_):
            if link["linkId"] == "journal":
                yield dict(ref="receipt:local", eventId=EVENT["eventId"], at=NOW)
                return
            yield dict(ref="document:one-v2", at=NOW)
            if unavailable:
                raise OSError("page two")
            yield dict(ref="document:one-v2", at=NOW)
        delivered = False
        unavailable = True
        preview = review(reviewer, NOW+2, False, source)
        self.assertEqual(preview["incomplete"], ["docs"])
        self.assertEqual(reviewer.status()["counts"], {})
        review(reviewer, NOW+3, True, source)
        unavailable = False
        result = review(reviewer, NOW+20, True, source)
        self.assertEqual((result["proposals"], result["start"], result["pending"]), (1, NOW-10, 1))
        self.box.db.execute("UPDATE queue SET receipt='confirmed',body=NULL")
        self.box.db.commit()
        delivered = True
        self.assertEqual(review(reviewer, NOW+40, True, source)["start"], NOW-10)
        self.assertEqual(review(reviewer, NOW+60, True, source)["start"], NOW+40)
        self.assertEqual(reviewer.db.execute("SELECT count(*) FROM queue WHERE body LIKE '%\"gap\"%'").fetchone()[0], 1)

    def test_independent_outcomes_only(self):
        data = dict(outcomes=[], unchecked=[], criticalScenariosChecked=True, duplicateEvents=0,
                    duplicateTasks=0, unsupportedDone=0, privacyFailures=0)
        self.assertIsNone(score(data)["percent"])
        for n in range(20):
            data["outcomes"].append(dict(outcomeId=str(n), agents=["Codex","Claude Code"],
                                         ambiguous=n==0, result="private" if n==0 else "pending" if n==1 else "filed"))
        result = score(data)
        self.assertEqual((result["covered"],result["checked"],result["percent"]), (19,20,95))
        self.assertEqual(result["recommendation"], "eligible for owner review")
        self.assertEqual(score(dict(data,unchecked=["docs"]))["recommendation"], "repeat")
        self.assertEqual(score(dict(data,unsupportedDone=1))["recommendation"], "stop and investigate")
        with self.assertRaises(ValueError):
            score(dict(data,outcomes=data["outcomes"]*2))

    def test_real_source_reader_validates_every_page_and_recovers(self):
        executable = self.path / "source-reader"
        executable.write_text("#!" + sys.executable + " -IB\n" +
            "import json, sys\n"
            "from pathlib import Path\n"
            "query=json.load(sys.stdin)\n"
            "second=query['cursor']=='page-2'\n"
            "scope=dict(query)\n"
            "if second and Path(__file__).with_name('mismatch').exists(): scope['id']='other'\n"
            "item=dict(ref='document:item-'+str(int(second)), at=query['end']-1)\n"
            "print(json.dumps(dict(scope=scope,complete=True,items=[item],next=None if second else 'page-2')))\n")
        executable.chmod(0o700)
        cfg = dict(CONFIG, role="reviewer", device="reader", sender="local", start=NOW-60,
                   sources=[dict(linkId="docs", reader=str(executable))])
        reviewer = self.open(cfg, lambda *_: (200, dict(id=PLAN, next=None, github="checked", items=[])))
        marker = self.path / "mismatch"
        marker.touch()
        bad = review(reviewer, NOW, True)
        self.assertEqual((bad["incomplete"], bad["proposals"]), (["docs"], 0))
        marker.rename(self.path / "fixed")
        dry = review(reviewer, NOW+5)
        self.assertEqual((dry["start"],dry["proposals"],dry["incomplete"]), (NOW-60, 2, []))
        self.assertEqual(reviewer.status()["counts"], {"pending": 1})
        review(reviewer, NOW+5, True)
        self.assertEqual(reviewer.status()["counts"], {"pending": 4})
        executable.chmod(0o720)
        self.assertEqual(review(reviewer, NOW+10)["incomplete"], ["docs"])

    def test_private_delivery_honors_a_later_opt_out(self):
        with self.assertRaises(ValueError):
            self.box.enqueue(EVENT, True)
        self.config["privateIntake"] = True
        self.box.enqueue(EVENT, True)
        self.config["privateIntake"] = False
        self.box.send = lambda *_: self.fail("disabled intake attempted transmission")
        self.box.flush(NOW)
        self.assertEqual(self.box.status()["counts"], {"intake disabled": 1})

    def test_ignore_unpaired_and_wrong_worktree_edits(self):
        target = self.path / "worktree"
        target.mkdir()
        binding = dict(source="Codex", session=digest("s"), enabled=True, mode="implementation", expires=NOW+10,
                       target=str(target), id=PLAN, outcomeId="request-001")
        info = dict(session_id="s", cwd=str(target), tool_name="Edit", tool_input=dict(file_path="report"))
        def call(phase, **kw):
            capture(self.box, "Codex", dict(info, hook_event_name=phase, **kw), binding, NOW, lambda *_:target)
        call("PreToolUse")
        (target/"report").write_text("first")
        call("PostToolUse")
        call("PreToolUse",tool_use_id="one")
        (target/"report").write_text("second")
        call("PostToolUse",tool_use_id="two")
        with self.assertRaises(ValueError):
            call("PreToolUse",tool_use_id="three",cwd=str(self.path))
        self.assertEqual(self.box.status()["counts"], {})

    def test_weekly_comparison_catches_incorrect_task_and_initiative(self):
        def period(day):
            days = [f"2026-02-{n:02d}" for n in range(day,day+7)]
            item = dict(outcomeId="review-one", agents=["Codex","Claude Code"], ambiguous=False,
                        day=days[0], result="filed",expectedTask="work-a",actualTask="work-a",
                        expectedInitiative="plan-a",actualInitiative="plan-a")
            return dict(start=days[0], daysReviewed=days, outcomes=[item], unchecked=[],
                        criticalScenariosChecked=True, duplicateEvents=0, duplicateTasks=0,
                        unsupportedDone=0, privacyFailures=0)
        before, after = period(1), period(8)
        before["outcomes"][0]["result"] = "missing"
        pair = dict(baseline=before,pilot=after)
        self.assertEqual(compare(pair)["changePercentagePoints"], 100)
        after["outcomes"][0].update(actualTask="work-b",actualInitiative="plan-b")
        result = compare(pair)["pilot"]
        self.assertEqual((result["wrongTask"],result["wrongInitiative"],result["covered"]), (1,1,0))
        self.assertEqual(result["recommendation"], "stop and investigate")
        after["unchecked"] = ["document-reader"]
        self.assertIsNone(compare(pair)["changePercentagePoints"])
        with self.assertRaises(ValueError):
            compare(dict(baseline=before,pilot=period(7)))
        after["daysReviewed"].pop()
        with self.assertRaises(ValueError):
            compare(pair)

    def test_generated_launch_jobs_and_hooks_in_private_disposable_folders(self):
        script = Path(__file__).with_name("activity.py").resolve()
        labels = set()
        for machine in ("first","second"):
            root = self.path / ("Example Mac " + machine)
            root.mkdir(mode=0o700)
            for role in ("sender","reviewer"):
                cfg = root / (role+" config.json")
                cfg.write_text(pack(dict(CONFIG,role=role,device=machine+"-"+role)))
                cfg.chmod(0o600)
                def run(action):
                    return subprocess.check_output([sys.executable,"-IB",str(script),str(cfg),action])
                for action in (["sender-plist"] if role == "sender" else ["sender-plist","review-plist"]):
                    raw = run(action)
                    job = plistlib.loads(raw)
                    self.assertNotIn(job["Label"],labels)
                    labels.add(job["Label"])
                    self.assertEqual(job["Umask"], 0o077)
                    self.assertEqual(job["ProgramArguments"][:-1], [sys.executable,"-IB",str(script),str(cfg)])
                    if sys.platform == "darwin":
                        subprocess.run(["/usr/bin/plutil","-lint","-"], input=raw, check=True, capture_output=True)
                if role != "sender":
                    continue
                for host in ("codex","claude"):
                    events = json.loads(run(host+"-hooks"))["hooks"]
                    for phase in ("PreToolUse","PostToolUse"):
                        command = events[phase][0]["hooks"][0]["command"]
                        self.assertEqual(shlex.split(command), [sys.executable,"-IB",str(script),str(cfg),host])
                    # Launch the generated command with a synthetic, unbound session.
                    # It must not report activity, even if handed a tool payload.
                    subprocess.run(shlex.split(command), input=b'{"session_id":"unbound"}',
                                   check=True, capture_output=True)
                    self.assertEqual(json.loads(run("status"))["counts"], {})
        self.assertEqual(len(labels),6)

    def test_launch_templates_are_separate(self):
        for host in ("claude", "codex"):
            events = hooks(self.path, host)["hooks"]
            self.assertIn("PreToolUse", events)
            self.assertIn("PostToolUse", events)
            self.assertNotIn("UserPromptSubmit", events)
        self.assertEqual(plistlib.loads(launch(self.path, CONFIG))["StartInterval"], 10)
        self.assertEqual(plistlib.loads(launch(self.path, dict(CONFIG,role="reviewer"), True))["StartCalendarInterval"]["Hour"], 6)


if __name__ == "__main__":
    unittest.main()
