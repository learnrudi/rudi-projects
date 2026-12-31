"""Exercise the owner-only browser view against isolated Worker storage."""
import json
from pathlib import Path
from subprocess import Popen, PIPE
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from browser import launch_chrome


def exercise(browser, url, width, pipe):
    site = urlsplit(url)
    origin = "https://" + site.netloc
    context = browser.new_context(viewport={"width": width, "height": 840}, service_workers="block")
    context.set_default_timeout(8000)

    def worker(**args):
        print(json.dumps(dict(site=origin, **args)), file=pipe.stdin, flush=True)
        return json.loads(pipe.stdout.readline())

    def dispatch(route):
        request = route.request
        if not request.url.startswith(origin + "/"):
            return route.abort()
        options = dict(endpoint=request.url[len(origin):])
        if request.method == "POST":
            assert request.headers.get("origin") == origin
            options["body"] = request.post_data_json
        route.fulfill(**worker(**options))

    context.route("**/*", dispatch)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    panel = page.locator("#panel")

    def click(name):
        page.get_by_role("button", name=name, exact=True).first.click()

    def label(name):
        return panel.get_by_label(name, exact=True).last

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors

    try:
        assert page.goto(url).status == 200
        expect(page.locator("#accessSettings")).to_be_hidden()
        for selector in ("#ganttTab", "#period", "#weekPicker", "#progress", ".projectDetails"):
            expect(page.locator(selector)).to_be_hidden()
        click("Manage workflows")
        expect(panel).not_to_contain_text("Screening")
        click("New workflow")
        label("Workflow name").fill("Screening")
        label("When to use it").fill("New request")
        label("Input name").fill("Reference")
        label("Step name").fill("Verify")
        label("Assigned to").select_option(label="Operations Manager")
        label("Instructions").fill("Verify source")
        label("Expected result").fill("Evidence")
        click("Add step")
        label("Step name").fill("Human review")
        label("Assigned to").select_option(label="Avery")
        label("Type").select_option(label="Human decision")
        label("Instructions").fill("Decide whether to proceed")
        label("Expected result").fill("Decision")
        fits()
        click("Save workflow")
        click("Start run")
        label("Reference").fill("Sample " + str(width))
        click("Start run")
        click("Pause run")
        click("Resume run")
        label("Reason for blocking").fill("Waiting on evidence")
        click("Block step")
        click("Retry step")
        click("Claim step")
        label("Result or reason for blocking").fill("Source verified")
        click("Submit result")
        label("Review outcome").fill("Approved by reviewer")
        click("Accept and continue")
        expect(panel).to_contain_text("Completed")
        expect(panel).not_to_contain_text("Promote to Project")
        fits()
        page.reload()
        click("View runs")
        expect(panel).to_contain_text("Sample " + str(width))
        click("View run")
        expect(panel).to_contain_text("Approved by reviewer")
        expect(panel).to_contain_text("Source verified")
        assert worker(revoke=True)
        click("Refresh")
        expect(panel.locator(".flowError")).to_contain_text("Check access and reload")
        fits()
        assert page.reload().status == 403
        expect(page.locator("body")).to_have_text("This Operation is unavailable for the current account.")
        print("PASS isolated customer Operation at", width)
    finally:
        context.close()


with sync_playwright() as playwright:
    chrome = launch_chrome(playwright)
    root = Path(__file__).resolve().parents[1]
    with Popen(["node", "cloudflare/customer-operation-bridge.mjs"], cwd=root, stdin=PIPE, stdout=PIPE, text=True) as bridge:
        try:
            urls = json.loads(bridge.stdout.readline())
            for url, size in zip(urls, (1280, 390), strict=True):
                exercise(chrome, url, size, bridge)
        finally:
            bridge.stdin.close()
            bridge.wait(timeout=15)
        assert bridge.returncode == 0
    chrome.close()
