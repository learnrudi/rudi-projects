"""Start with a natural workflow input and use the actual stdio and CLI contracts."""
from pathlib import Path
from subprocess import Popen, PIPE, check_output
from tempfile import TemporaryDirectory
from uuid import uuid4
import json
import sys

entry = Path(__file__).resolve().parents[1] / "scripts/projects.mjs"
if len(sys.argv) == 2:
    entry = Path(sys.argv[1]).resolve()


def exercise(folder):
    flags = ["--direct", "--dir", folder]
    proc = Popen(["node", entry, "mcp", *flags], stdin=PIPE, stdout=PIPE, text=True)
    def request(method, **params):
        seq = str(uuid4())
        packet = dict(jsonrpc="2.0", id=seq, method=method, params=params)
        print(json.dumps(packet), file=proc.stdin, flush=True)
        reply = json.loads(proc.stdout.readline())
        assert reply["id"] == seq and "result" in reply, reply
        return reply["result"]
    def call(tool, **args):
        reply = request("tools/call", name=tool, arguments=args)
        data = json.loads(reply["content"][0]["text"])
        assert not reply.get("isError"), (tool, data)
        return data
    def write(tool, **args):
        return call(tool, id="screening", requestId=str(uuid4()), **args)
    try:
        hello = request("initialize", protocolVersion="2025-06-18")
        tools = {t["name"] for t in request("tools/list")["tools"]}
        assert {"operations_context", "workflows_save", "workflows_list", "runs_list", "runs_read",
                "runs_start", "runs_update"} <= tools
        created = call("initiatives_create", id="screening", type="operation",
                       name="Property screening", month="2027-01", supervisor="Sam")
        team = call("teams_member_save", id=created["id"], revision=created["revision"],
                    member=dict(name="Research", type="agent", supervisor="Sam",
                                responsibilities="Check parcel records", skills="lookup"))
        workflow = dict(name="Verify address", trigger="Screen an address", inputLabel="Address",
                        steps=[dict(key="check", name="Identify parcel", assignee="Research",
                                    instruction="Look up the parcel reference", output="Parcel reference",
                                    skill="lookup", connector="Example records"),
                               dict(key="summarize", name="Summarize", assignee="Operations Manager",
                                    instruction="Report the verified reference", output="Summary", needs=["check"])])
        write("workflows_save", revision=team["revision"], workflow=workflow)

        # This synthetic host is given one input. It must rediscover the persisted setup.
        records = {f"{n} Example Street": f"Example parcel {n}" for n in range(1, 6)}
        def screen(address):
            [route] = call("operations_discover")["items"]
            [op] = [row for row in call("initiatives_list") if row["type"] == "role" and row["id"] == route["id"]]
            context = call("operations_context", id=op["id"])
            assert context["manager"] == "Operations Manager"
            [flow] = call("workflows_list", id=op["id"])["items"]
            assert not flow["gaps"] and flow["inputLabel"] == "Address"
            start = write("runs_start", workflowId=flow["id"], version=flow["version"],
                          revision=op["revision"], input=address)
            run_id = start["run"]["id"]
            def read():
                return call("runs_read", id=op["id"], runId=run_id)
            def update(row, action, **details):
                return write("runs_update", runId=run_id, action=action, revision=row["revision"],
                             version=row["run"]["version"], **details)
            for expected in ("check", "summarize"):
                row = read()
                run = row["run"]
                assert run["ready"] == [expected]
                step = next(s for s in run["steps"] if s["key"] == expected)
                if expected == "check":
                    assert step["connector"] == "Example records" and step["skill"] == "lookup"
                claimed = update(row, "claim", stepKey=expected, skill=step["skill"], connector=step["connector"])
                token = next(s["claim"] for s in claimed["run"]["steps"] if s["key"] == expected)
                result = records[run["input"]] if expected == "check" else address+" / "+run["steps"][0]["result"]
                update(claimed, "submit", stepKey=expected, claim=token, result=result)
            done = read()["run"]
            assert done["status"] == "Completed"
            assert done["steps"][-1]["result"] == address+" / "+records[address]
            [group] = call("operations_work", id=op["id"], runId=run_id)["items"]
            assert group["input"] == address and len(group["documents"]) == 2
            assert all(t["status"] == "Done" for t in group["tasks"])
            assert all(d["available"] for d in group["deliverables"])
            return done["id"]
        assert len({screen(address) for address in records}) == 5
        # Fresh CLI process reads the exact same five runs from disk.
        page = json.loads(check_output(["node", entry, "runs", "list", '{"id":"screening"}', *flags]))
        assert page["total"] == 5 and {r["input"] for r in page["items"]} == set(records)
        assert all(r["status"] == "Completed" for r in page["items"])
        print("PASS stdio and CLI", hello["serverInfo"]["version"], "five independent synthetic addresses")
    finally:
        proc.stdin.close()
        proc.wait(timeout=10)


with TemporaryDirectory() as folder:
    exercise(folder)
