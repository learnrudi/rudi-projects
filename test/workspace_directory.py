"""Exercise dashboard persistence and deep links with the isolated application Worker."""
from pathlib import Path
import json
import sys
from subprocess import PIPE, Popen
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome


ROOT = Path(__file__).resolve().parents[1]
HOST = "https://rudi-projects.learnrudi.com"
HOME = HOST + "/workspace"


def exercise(browser, pipe):
    errors = []
    context = browser.new_context(viewport=dict(width=1280, height=870), service_workers="block", offline=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(7000)

    def handle(route):
        request = route.request
        url = urlsplit(request.url)
        if url.scheme + "://" + url.netloc != HOST or url.query:
            errors.append("Unexpected outbound request")
            return route.abort()
        info = dict(path=url.path, email="owner@example.org", origin=request.headers.get("origin"))
        if request.method == "POST":
            info["body"] = request.post_data_json
        print(json.dumps(info), file=pipe.stdin, flush=True)
        route.fulfill(**json.loads(pipe.stdout.readline()))

    page.route("**/*", handle)
    loc = page.locator
    dialog = loc(".workspacePanel[open]")



    page.goto(HOME+"#team")
    visible = loc(".directoryTable tbody tr:visible")
    expect(visible).to_have_count(8)
    unit = page.get_by_label("Team by business unit")
    unit.select_option(label="Studio")
    expect(visible).to_have_count(4)
    unit.select_option(label="All business units")
    expect(visible).to_have_count(8)
    for width, name in [(1280, "Sam Lee"), (375, "Build Agent")]:
        page.set_viewport_size(dict(width=width, height=800))
        add = page.get_by_role("button", name="Add "+name+" to initiative").first
        add.click()
        assert dialog.count(), (errors, loc("#message").inner_text())
        assert dialog.locator("select").count(), dialog.inner_text()
        dialog.get_by_label("Initiative", exact=True).select_option(label="Directory test")
        dialog.get_by_label("Role on this initiative").fill("Review")
        if width == 375:
            dialog.get_by_label("Human supervisor").select_option(label="Sam Lee")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert dialog.evaluate("el => el.scrollWidth<=el.clientWidth+1")
        submit = dialog.get_by_role("button", name="Add to initiative", exact=True)
        if width == 1280:
            dialog.get_by_label("Role on this initiative").fill("   ")
            submit.click()
            expect(dialog.get_by_role("status")).to_have_text("Enter a role.")
            dialog.get_by_label("Role on this initiative").fill("Review")
        submit.click()
        expect(dialog).to_have_count(0)
        expect(loc("#message")).to_contain_text("added to Directory test")
        page.reload()
        expect(visible).to_have_count(8)
        expect(visible.filter(has_text="Directory test")).to_have_count(1 if width == 1280 else 2)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        if len(sys.argv)>1:
            page.screenshot(path=str(Path(sys.argv[1])/("directory-"+str(width)+".png")))
    page.get_by_role("searchbox").fill("Directory test")
    expect(visible).to_have_count(2)
    expect(visible.filter(has_text="Build Agent")).to_contain_text("Sam Lee")
    assert not errors, errors
    context.close()
    print("PASS desktop and phone directory reuse with local supervision and reload")

with sync_playwright() as automation:
    worker = Popen(["node", "cloudflare/workspace-bridge.mjs", "--directory"], cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True)
    chrome = launch_chrome(automation)
    try:
        exercise(chrome, worker)
    finally:
        chrome.close()
        worker.stdin.close()
        worker.wait(timeout=15)
