"""Drive two isolated, offline browser profiles through the bundled owner Worker."""
import json
from pathlib import Path
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright, expect
from browser import launch_chrome

ROOT = Path(__file__).resolve().parents[1]
URL = "https://workspace-mcp.learnrudi.com/identity"


def check(chrome, worker, width):
    def profile(second):
        context = chrome.new_context(viewport=dict(width=width, height=820), offline=True, service_workers="block")
        page = context.new_page()
        page.set_default_timeout(7000)

        def intercept(route):
            req = route.request
            assert req.url == URL
            payload = dict(second=second)
            if req.method == "POST":
                headers = req.all_headers()
                payload.update(body=req.post_data, headers={k: headers.get(k, "") for k in
                               ("origin", "sec-fetch-site", "content-type") if k in headers})
            print(json.dumps(payload), file=worker.stdin, flush=True)
            result = json.loads(worker.stdout.readline())
            result["headers"].pop("content-length", None)
            route.fulfill(**result)
        page.route("**/*", intercept)
        page.goto(URL)
        return page

    def check_state(page, title):
        expect(page.get_by_role("heading")).to_have_text(title)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    primary = profile(False)
    second = profile(True)
    check_state(second, "No active request")
    check_state(primary, "Link a second sign-in")
    primary.get_by_role("button").click()
    check_state(primary, "Waiting for verification")
    second.goto(URL)
    check_state(second, "Confirm your second sign-in")
    second.get_by_role("button").click()
    check_state(second, "Both sign-ins are linked")
    primary.goto(URL)
    check_state(primary, "Both sign-ins are linked")
    primary.get_by_role("button").click()
    check_state(primary, "Link a second sign-in")
    second.goto(URL)
    check_state(second, "No active request")
    primary.context.close()
    second.context.close()
    print("Two-profile link and removal passed", width)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = launch_chrome(playwright)
        with Popen(["node", "cloudflare/identity-bridge.mjs"], cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True) as pipe:
            try:
                for size in (375, 1280):
                    check(browser, pipe, size)
            finally:
                browser.close()
                pipe.stdin.close()
