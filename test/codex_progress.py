"""Exercise the portable progress adapter, bundled Worker and browser with isolated sample records."""
import json
from hashlib import sha256
import time
from pathlib import Path
import sys
from subprocess import PIPE, Popen
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools/codex-progress"))
import adapter
import relay

HOST = "https://rudi-projects.learnrudi.com"
TASKS = {"project": "revoke", "campaign": "review", "role": "triage-0-on-2027-01-18"}


def sign_in_return(chrome):
    context = chrome.new_context(offline=True, service_workers="block")
    page = context.new_page()
    login = "https://login.example.org/"
    def intercept(route):
        if route.request.url == login:
            return route.fulfill(content_type="text/html", body=
                '<script>setTimeout(()=>location.href="'+relay.ORIGIN+'/#overview",50)</script>')
        assert route.request.url.startswith(relay.ORIGIN + "/")
        route.fulfill(content_type="text/html", body="<title>Simulated dashboard</title>")
    page.route("**/*", intercept)
    page.goto(login, wait_until="domcontentloaded")
    relay.wait_for_dashboard(page)
    assert page.url == relay.ORIGIN + "/#overview"
    expect(page).to_have_title("Simulated dashboard")
    context.close()


def exercise(chrome, worker):
    context = chrome.new_context(viewport=dict(width=1280, height=850), service_workers="block", offline=True)
    errors = []
    page = context.new_page()
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.set_default_timeout(8000)
    offline = True
    polls = []
    page.clock.set_fixed_time("2027-01-13T12:00:00")

    def dispatch(path, body=None):
        info = dict(path=path, email="owner@example.org", origin=HOST)
        if body is not None:
            info["body"] = body
        print(json.dumps(info), file=worker.stdin, flush=True)
        return json.loads(worker.stdout.readline())

    def handle(route):
        req = route.request
        url = urlsplit(req.url)
        assert url.scheme+"://"+url.netloc == HOST and not url.query
        if url.path.endswith("/codex-progress"):
            polls.append(offline)
            if offline:
                return route.abort()
        route.fulfill(**dispatch(url.path, req.post_data_json if req.method == "POST" else None))

    def api(path, data=None):
        response = dispatch("/workspace/"+path, data)
        assert response["status"] == 200, response["status"]
        return json.loads(response["body"])

    def capture(plan):
        kind, task = plan["type"], TASKS[plan["type"]]
        grant = api("task-manager/"+str(plan["planId"]))
        bound = adapter.Destination(plan["planId"], plan["planUuid"], kind, "codex:example")
        verified = relay.handle(bound, plan["name"], api, ["task-manager/"+str(plan["planId"]), None])
        bound.verify(verified, plan["name"])
        results = {"project":"Confirmed access ends when an editor is removed",
                   "campaign":"Invitation draft needs a decision on the proposed meeting date",
                   "role":"Sorted incoming requests and flagged two for review"}
        for step, summary in [("progress", "Checking the work"), ("result", results[kind])]:
            receipt = sha256((kind+step).encode()).hexdigest()
            body = bound.checkpoint(task, receipt, step, summary, int(time.time()))
            relay.handle(bound, plan["name"], api, ["codex-progress", body])
        # Exercise a separately authorized owner status edit via the Worker.
        # Progress-only producers cannot request this through the adapter.
        status = {"project":"Done", "campaign":"Blocked", "role":"In progress"}[kind]
        body = bound.checkpoint(task, sha256((kind+"saved").encode()).hexdigest(),
                                "saved", "Manager verified the saved task update.", int(time.time()))
        api("codex-progress", dict(body, revision=grant["revision"], status=status))

    page.route("**/*", handle)
    plans = [p for p in api("api", {"action":"list"})["plans"] if not p["original"]]
    assert len(plans) == 3
    with page.expect_event("requestfailed", predicate=lambda req: req.url.endswith("/codex-progress")):
        page.goto(HOST+"/workspace")

    def no_activity():
        expect(page.locator(".codexFeed")).to_have_count(0)
        for term in ("Codex activity", "Checking the work", "Manager verified", "Updates unavailable"):
            expect(page.locator("main")).not_to_contain_text(term)

    count = page.locator(".metric strong").last
    before = int(count.inner_text())
    no_activity()
    page.locator(".metric").last.click()
    dialog = page.get_by_role("dialog", name="Open tasks")
    expect(dialog).to_be_visible()
    for plan in plans:
        capture(plan)
    events = api("codex-progress")["events"]
    assert len(events) == 9 and {e["status"] for e in events if "status" in e} == {"Done","Blocked","In progress"}
    # The failed poll retries. A received update may not dismiss an open dialog.
    with page.expect_response("**/workspace/codex-progress", timeout=16000):
        offline = False
    expect(dialog).to_be_visible()
    expect(count).to_have_text(str(before))
    page.keyboard.press("Escape")
    expect(count).to_have_text(str(before-1), timeout=16000)
    assert polls[:2] == [True, False]
    no_activity()
    for width in (1280, 768, 390, 320):
        page.set_viewport_size(dict(width=width,height=850))
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        expect(page.get_by_role("banner")).to_have_count(1)
        if len(sys.argv)>1:
            page.screenshot(path=str(Path(sys.argv[1])/("progress-"+str(width)+".png")),
                            full_page=width < 1280, animations="disabled")
    page.get_by_role("link", name="My work", exact=True).click()
    expect(page.locator(".overviewLayout")).to_have_count(0)
    no_activity()
    page.get_by_role("link", name="Organization", exact=True).click()
    blocked = page.locator(".workLine").filter(has_text="Review Robin’s invitation")
    expect(blocked.locator(".state")).to_have_text("Blocked")
    blocked.click()
    expect(page.locator("#panel .taskEditor")).to_be_visible()
    assert not errors, errors
    print("PASS private checkpoints, silent status refresh, retry, dialog safety, phone layout and task link")
    context.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        chrome = launch_chrome(playwright)
        pipe = Popen(["node","cloudflare/workspace-bridge.mjs","--codex"], cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True)
        try:
            sign_in_return(chrome)
            exercise(chrome, pipe)
        finally:
            chrome.close()
            pipe.stdin.close()
            pipe.wait(timeout=15)
