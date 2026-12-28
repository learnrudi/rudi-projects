"""Verify MCP setup receipt links inside an isolated Workspace application."""
from pathlib import Path
from subprocess import Popen, PIPE
from urllib.parse import urlsplit
import json

from playwright.sync_api import sync_playwright, expect
from browser import launch_chrome


def check(browser):
    root = Path(__file__).resolve().parents[1]
    site = "https://workspace.learnrudi.com"
    pipe = Popen(["node", "cloudflare/workspace-bridge.mjs", "--workforce"], cwd=root,
                 stdin=PIPE, stdout=PIPE, text=True)

    def receive(route):
        request = route.request
        if not request.url.startswith(site + "/"):
            return route.abort()
        packet = dict(path=urlsplit(request.url).path, email="owner@example.org", site=site, origin=site)
        if request.method == "POST":
            packet["body"] = request.post_data_json
        print(json.dumps(packet), file=pipe.stdin, flush=True)
        route.fulfill(**json.loads(pipe.stdout.readline()))

    try:
        operation, project = json.loads(pipe.stdout.readline())
        for width, height in [(1280, 840), (768, 1024), (1180, 820), (550, 820), (390, 840)]:
            ctx = browser.new_context(service_workers="block", has_touch=width < 1200,
                                      viewport=dict(width=width, height=height))
            ctx.set_default_timeout(8000)
            ctx.route("**/*", receive)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))

            def activate(control):
                control.tap() if width < 1200 else control.click()
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")

            page.goto(operation)
            activate(page.locator("#teamTab"))
            expect(page.locator("#team")).to_contain_text("Market analyst")
            expect(page.locator("#team")).to_contain_text("Riley")
            activate(page.locator("#overviewTab"))
            activate(page.get_by_role("button", name="Manage workflows", exact=True).first)
            expect(page.locator("#panel")).to_contain_text("Address screening")
            page.keyboard.press("Escape")
            page.goto(project)
            activate(page.locator("#libraryTab"))
            expect(page.locator(".libraryTable")).to_contain_text("Intake template")
            activate(page.locator("#deliverablesTab"))
            expect(page.locator("body")).to_contain_text("Launch checklist")
            assert not errors, errors
            ctx.close()
            print("PASS approved workforce links, supervised Team, workflow, Library and deliverable", width)
    finally:
        pipe.stdin.close()
        pipe.wait(timeout=15)


with sync_playwright() as playwright:
    chrome = launch_chrome(playwright)
    check(chrome)
    chrome.close()
