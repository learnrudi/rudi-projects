"""Exercise dashboard persistence and deep links with the isolated application Worker."""
from pathlib import Path
import json
import sys
from selectors import DefaultSelector, EVENT_READ
from subprocess import PIPE, Popen
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit


ROOT = Path(__file__).resolve().parents[1]
HOST = "https://workspace.invalid"
FIXTURE_ORIGIN = "https://rudi-projects.learnrudi.com"
HOME = HOST + "/workspace"


def exercise(browser, pipe, touch):
    errors = []
    # WebKit blocks offline requests before interception. Route every request
    # on .invalid to the synthetic Worker on both browsers.
    context = browser.new_context(viewport=dict(width=1280, height=870), service_workers="block",
                                  has_touch=touch, is_mobile=touch, offline=not touch)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(7000)

    def handle(route):
        request = route.request
        url = urlsplit(request.url)
        if url.scheme + "://" + url.netloc != HOST or url.query:
            errors.append("Unexpected outbound request")
            return route.abort()
        if url.path == "/workspace/agent-activity" and failure:
            return route.fulfill(status=failure,body="Denied")
        origin = request.headers.get("origin")
        info = dict(path=url.path, email="owner@example.org", origin=FIXTURE_ORIGIN if origin == HOST else origin)
        if request.method == "POST":
            info["body"] = request.post_data_json
        print(json.dumps(info), file=pipe.stdin, flush=True)
        route.fulfill(**json.loads(pipe.stdout.readline()))

    context.route("**/*", handle)
    loc = page.locator
    dialog = loc(".workspacePanel[open]")
    failure = False
    page.goto(HOME)
    button = loc('[data-review="unfiled"]')
    expect(page.get_by_role("heading", name="Needs Robin")).to_be_visible()
    expect(button).to_contain_text("1 to review")
    expect(loc("body")).not_to_contain_text("Export changed locally")
    for width, height in [(1180,820),(820,1180),(620,900),(340,720)]:
        page.set_viewport_size(dict(width=width,height=height))
        button.tap() if touch else button.click()
        expect(dialog.locator("form")).to_have_count(1)
        expect(dialog.locator("small")).to_have_count(2)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth")
        dialog.get_by_text("Close",exact=True).click()
        expect(button).to_be_focused()
    loc('[data-review="suggestion"]').click()
    dialog.get_by_text("Dismiss",exact=True).click()
    expect(dialog).to_contain_text("Dismissed.")
    page.keyboard.press("Escape")
    expect(loc('[data-review="suggestion"]')).to_have_count(0)
    button.click()
    dialog.get_by_label("Choose initiative").select_option(label="Sample launch")
    dialog.get_by_text("File activity",exact=True).click()
    dialog.get_by_text("View activity log").click()
    expect(loc(".managerReport .managerRow").filter(has_text="Export changed locally")).to_have_count(2)
    page.go_back()
    expect(loc('[data-review=""]')).to_contain_text("Codex 1")
    expect(button).to_have_count(0)
    failure = 503
    page.reload()
    retry = page.get_by_text("Private activity unavailable. Retry")
    expect(retry).to_be_visible()
    failure = False
    retry.click()
    expect(loc('[data-review=""]')).to_contain_text("Codex 1")
    failure = 403
    page.reload()
    expect(loc(".overviewLayout")).to_be_visible()
    expect(loc("[data-review]")).to_have_count(0)
    assert not errors, errors
    context.close()
    print("PASS activity inbox, grouping, dismiss, filing, history, back and denial", "touch" if touch else "desktop")


with sync_playwright() as automation:
    for touch in (True, False):
        browser = launch_webkit(automation) if touch else launch_chrome(automation)
        worker = Popen(["node", "cloudflare/workspace-bridge.mjs", "--activity", "--signal-ready"], cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True)
        try:
            # Wait for synthetic storage setup outside the browser's navigation timeout.
            with DefaultSelector() as ready:
                ready.register(worker.stdout, EVENT_READ)
                assert ready.select(timeout=60), "Activity fixture startup timed out"
                assert worker.stdout.readline().strip() == "ready"
            exercise(browser, worker, touch)
        finally:
            browser.close()
            worker.stdin.close()
            worker.wait(timeout=15)
