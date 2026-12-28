"""Check the signed-in Library in the local Worker with two isolated browser sessions."""
from base64 import b64encode, b64decode
import json
from pathlib import Path
from subprocess import PIPE, Popen
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://rudi-projects.learnrudi.com"
OWNER, VIEWER = "owner@example.org", "reader@example.org"


def exercise(browser, worker):
    errors, reads = [], []

    def send(**request):
        print(json.dumps(request), file=worker.stdin, flush=True)
        return json.loads(worker.stdout.readline())

    def api(action, actor=OWNER, **fields):
        result = send(path="/workspace/api", email=actor, origin=ORIGIN, body=dict(action=action, **fields))
        assert result["status"] == 200, (action, result["status"])
        return json.loads(result["body"] or "{}")

    def document(key, title, folder=""):
        return dict(id=key, title=title, folder=folder, filename=key+".txt",
                    data=b64encode(("Private text for "+title).encode()).decode())

    items = [document("agenda", "Review agenda", "Launch"),
             dict(id="draft", title="Draft proposal", folder="Launch", url="https://example.org/draft"),
             document("memo", "Decisions", "Records"), document("brief", "Project brief")]
    plan = dict(name="Release desk", type="project", month="2027-01", team=[], tasks=[],
                library=dict(folders=["Launch", "Records", "Archive"], items=items))
    slug = api("save", plan=plan)["slug"]
    path = "/workspace/plans/"+slug
    code = api("invite", email=VIEWER, slug=slug, role="viewer")["code"]
    api("accept", actor=VIEWER, code=code)

    def session(email):
        context = browser.new_context(offline=True, service_workers="block", viewport=dict(width=1280, height=850))

        def handle(route):
            req = route.request
            endpoint = urlsplit(req.url).path
            if req.url != ORIGIN+endpoint:
                errors.append("Unexpected external request")
                return route.abort()
            request = dict(path=endpoint, email=email, origin=req.headers.get("origin"))
            if req.method == "POST":
                request["body"] = req.post_data_json
            result = send(**request)
            if "/files" in endpoint:
                reads.append((email, endpoint, result["status"]))
            if "binary" in result:
                result["body"] = b64decode(result.pop("binary"))
            route.fulfill(**result)

        context.route("http*://**/*", handle)
        page = context.new_page()
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.set_default_timeout(5500)
        page.goto(ORIGIN+path+"#library")
        return page

    def shot(page, name):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert page.locator("#records,.libraryList,.libraryFilters").evaluate_all(
            "els=>els.every(el=>el.scrollWidth<=el.clientWidth+1)")
        if len(sys.argv) > 1:
            folder = Path(sys.argv[1])
            folder.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=folder/(name+".png"), animations="disabled")

    for email in (OWNER, VIEWER):
        page = session(email)
        button = lambda name: page.get_by_role("button", name=name, exact=True)
        launch = button("Launch folder, 1 file · 1 link")
        archive = button("Archive folder, Empty")
        expect(launch).to_have_attribute("aria-expanded", "false")
        expect(button("Preview Review agenda")).to_have_count(0)
        expect(button("Preview Project brief")).to_be_visible()
        archive.click()
        expect(page.get_by_text("This folder is empty.")).to_be_visible()
        archive.click()
        search = page.get_by_label("Search library")
        search.fill("draft proposal")
        link = page.locator('.libraryList a[href="https://example.org/draft"]')
        expect(link).to_be_visible()
        expect(link).to_have_attribute("rel", "noopener noreferrer")
        search.fill("")
        expect(launch).to_have_attribute("aria-expanded", "false")
        launch.press("Enter")
        expect(launch).to_be_focused()
        assert not [r for r in reads if r[0] == email]
        for view in ("Grid", "List"):
            button(view+" view").click()
            expect(launch).to_have_attribute("aria-expanded", "true")
            expect(link).to_be_visible()
            expect(button("Preview Decisions")).to_have_count(0)
            for width in (320, 390, 768, 1280):
                page.set_viewport_size(dict(width=width, height=850))
                if email == OWNER:
                    expect(page.locator(".libraryShare svg")).to_be_visible()
                shot(page, ("owner" if email == OWNER else "viewer")+"-"+view.lower()+"-"+str(width))
            if email == VIEWER:
                expect(page.locator(".libraryAdd,.libraryShare,.cardMenu select")).to_have_count(0)
                button("Options for Review agenda").click()
                expect(page.locator(".cardMenu:popover-open button")).to_have_text(["Open preview", "Download"])
                page.keyboard.press("Escape")
            else:
                button("Options for Review agenda").click()
                button("Assign to tasks").click()
                expect(page.get_by_text("Create a task in this initiative to link it here.")).to_be_visible()
                expect(button("Save changes")).to_be_disabled()
                button("Cancel").click()
            button("Preview Review agenda").click()
            expect(page.locator(".previewText")).to_contain_text("Private text for Review agenda")
            expect(page.locator(".previewNav")).to_have_attribute("aria-label", "File 1 of 2")
            button("Next file").click()
            expect(page.locator(".previewText")).to_contain_text("Private text for Project brief")
            button("Close preview").click()
        assert all(not route.endswith("/memo") for _, route, _ in reads)
        if email == VIEWER:
            api("revoke", email=email, slug=slug, code=code)
            button("Preview Review agenda").click()
            expect(page.locator(".previewMessage")).to_contain_text("Unable to open")
            expect(page.locator(".previewDownload")).to_be_hidden()
            assert reads[-1][2] in (403, 404)
        page.context.close()
    assert not errors, errors
    print("PASS hosted folders, mixed links and files, visible preview navigation, read-only access and revocation")


with sync_playwright() as pw:
    worker = Popen(["node", "cloudflare/workspace-bridge.mjs", "--files"], cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True)
    browser = launch_chrome(pw)
    try:
        exercise(browser, worker)
    finally:
        browser.close()
        worker.stdin.close()
        worker.wait(timeout=15)
