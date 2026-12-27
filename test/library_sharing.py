"""Two offline Chrome sessions drive the bundled editor and file page via Miniflare."""
import base64
import json
import sys
from pathlib import Path
from subprocess import PIPE, Popen
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
host = "https://rudi-projects.learnrudi.com"
files = "https://project-files.learnrudi.com"
owner = "owner@example.org"


def exercise(browser, pipe):
    errors = []

    def send(message):
        print(json.dumps(message), file=pipe.stdin, flush=True)
        return json.loads(pipe.stdout.readline())

    def session(domain):
        ctx = browser.new_context(viewport={"width": 390, "height": 820})
        ctx.set_default_timeout(15000)

        def handle(route):
            req = route.request
            path = urlsplit(req.url).path
            if req.url != domain + path or (domain == files and path != "/s"):
                errors.append("Request outside expected routes")
                return route.abort()
            info = dict(path=path, email=owner if domain == host else "", public=domain == files,
                        origin=req.headers.get("origin"))
            if req.headers.get("content-type") == "application/octet-stream":
                info["body"] = base64.b64encode(req.post_data_buffer).decode()
                info["upload"] = dict(digest=req.headers["x-file-sha256"], revision=req.headers["x-plan-revision"])
            elif req.method == "POST":
                info["body"] = req.post_data_json
            result = send(info)
            if "binary" in result:
                result["body"] = base64.b64decode(result.pop("binary"))
            route.fulfill(**result)

        # Keep the built-in Chrome PDF viewer available while intercepting all web traffic.
        ctx.route("http*://**/*", handle)
        page = ctx.new_page()
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        return page

    def click(page, name):
        if name in ("New folder", "Upload file"):
            page.get_by_role("button", name="Add", exact=True).click()
        page.get_by_role("button", name=name, exact=True).click()

    def check_size(page, name):
        for width in (320, 390, 1280):
            page.set_viewport_size({"width": width, "height": 820})
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (name, width)
            if name == "library":
                assert page.locator("#records .libraryShare").is_visible()
                assert page.locator("#records .libraryAdd").is_visible()
                for control in page.locator("#records .libraryShare, #records .libraryAdd").all():
                    assert control.evaluate("""button => [...button.children].some(el =>
                        el.getBoundingClientRect().width > 8 && el.getBoundingClientRect().height > 8)""")
            if page.locator("#panel:visible").count():
                assert page.locator("#panel").evaluate("el=>el.scrollWidth<=el.clientWidth")
            if len(sys.argv) > 1:
                folder = Path(sys.argv[1])
                folder.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=folder / (name + "-" + str(width) + ".png"))

    plan = dict(name="Private demo", month="2027-01", type="project", tasks=[], team=[], deliverables=[],
                objective="Do not share", strategy="", target="")
    result = send(dict(path="/workspace/api", email=owner, origin=host, body=dict(action="save", plan=plan)))
    assert result["status"] == 200
    page = session(host)
    page.goto(host + "/workspace/plans/" + json.loads(result["body"])["slug"])
    click(page, "Library")
    click(page, "Share files")
    page.get_by_text("Upload a file to Library first.", exact=False).wait_for()
    page.keyboard.press("Escape")
    click(page, "New folder")
    page.get_by_label("Folder name").fill("Demo materials")
    click(page, "Create folder")
    sample = b"%PDF-1.4\n\x80\xff demonstration" + bytes(3 * 1024 * 1024)
    for name in ("Overview.pdf", "Next steps.pdf"):
        click(page, "Upload file")
        page.get_by_label("Choose file").set_input_files(dict(name=name, mimeType="application/pdf", buffer=sample))
        click(page, "Save file")
        page.locator("#panel").wait_for(state="hidden")
        page.get_by_role("button", name="Preview " + name).wait_for()
    page.locator("#storageNote").filter(has_text="Saved to Cloudflare").wait_for()
    page.reload()
    click(page, "Library")
    click(page, "Filters")
    page.get_by_label("Filter by folder or section").select_option("f:Demo materials")
    click(page, "Filters, 1 active")
    click(page, "Preview Overview.pdf")
    page.locator(".previewPDF").wait_for()
    with page.expect_download() as private:
        page.locator(".previewDownload").click()
    page.locator(".previewClose").click()
    assert private.value.path().read_bytes() == sample
    check_size(page, "library")
    click(page, "Share files")
    page.get_by_text("2 files included", exact=True).wait_for()
    check_size(page, "review")
    click(page, "Create link")
    link = page.get_by_label("Partner link").input_value()
    assert link.startswith(files + "/s#")
    guest = session(files)
    guest.goto(link)
    guest.get_by_role("heading", name="Demo materials").wait_for()
    check_size(guest, "partner")
    assert guest.get_by_role("button").count() == 2
    assert "Private demo" not in guest.content()
    with guest.expect_download() as event:
        click(guest, "Download Overview.pdf")
    assert event.value.suggested_filename == "Overview.pdf"
    assert event.value.path().read_bytes() == sample
    page.reload()
    click(page, "Library")
    click(page, "Share files")
    page.once("dialog", lambda dialog: dialog.accept())
    click(page, "Revoke")
    page.get_by_text("Link revoked.").wait_for()
    click(guest, "Download Next steps.pdf")
    guest.get_by_role("heading", name="Link unavailable").wait_for()
    guest.reload()
    guest.get_by_role("heading", name="Link unavailable").wait_for()
    page.get_by_label("Folder or document").select_option(label="Overview.pdf · Demo materials")
    page.get_by_label("Link expires in").select_option("1")
    click(page, "Create link")
    guest.goto(page.get_by_label("Partner link").input_value())
    guest.get_by_role("heading", name="Shared document").wait_for()
    assert guest.get_by_role("button").count() == 1
    assert not errors, errors
    print("PASS owner upload, folder and single links, anonymous binary download, revocation, phone and desktop")


with sync_playwright() as pw:
    pipe = Popen(["node", "cloudflare/workspace-bridge.mjs", "--files"], cwd=root, stdin=PIPE, stdout=PIPE, text=True)
    browser = launch_chrome(pw)
    try:
        exercise(browser, pipe)
    finally:
        browser.close()
        pipe.stdin.close()
        pipe.wait(timeout=10)
