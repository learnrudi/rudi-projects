"""Cold navigation, integrity failures, lazy PDF rendering, and offline copies."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit
from demo_assets import demo_script

root = Path(__file__).resolve().parents[1]
origin = "https://demo.workspace.learnrudi.com"


def exercise(browser, folder, offline):
    policy = (folder / "_headers").read_text().split("\n/")[0]
    headers = dict(line.strip().split(": ", 1) for line in policy.splitlines()[1:])
    scripts = list(folder.glob("demo-*.js"))
    renderer = next(script.name for script in scripts if 'getElementById("pdfAsset").textContent=' in script.read_text()[:70])
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.set_default_timeout(8000)
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    corrupt = True

    def handle(route):
        url = route.request.url
        path = urlsplit(url).path
        requests.append(path)
        if url.startswith(origin + "/") and route.request.method == "GET":
            if path == "/":
                return route.fulfill(path=folder / "index.html", headers=headers, content_type="text/html; charset=utf-8")
            if corrupt and path.endswith(".js"):
                return route.fulfill(content_type="application/javascript", body="document.title='Tampered'")
            if demo_script(route, origin, folder):
                return
        errors.append("Unexpected request to " + path)
        route.abort()

    page.route("**/*", handle)
    page.goto(origin + "/")
    expect(page.locator("#loading")).to_contain_text("Reload to try again")
    assert page.title() != "Tampered"
    requests.clear()
    corrupt = False
    page.goto(origin + "/#portfolio")
    expect(page.locator(".planRow")).to_have_count(3)
    assert page.url == origin + "/workspace#portfolio"
    assert len(requests) == 2 and requests[0] == "/" and requests[1].endswith(".js")
    page.goto(origin + "/?example=project")
    expect(page.locator("#title")).to_have_text("Build RUDI Workspace")
    assert "/" + renderer not in requests
    assert not errors, errors
    if not offline:
        return
    page.locator("#moreActions summary").click()
    corrupt = True
    page.locator("#saveCopy").click()
    expect(page.locator("#saveCopy")).to_have_class("warning")
    assert requests.count("/" + renderer) == 1
    corrupt = False
    page.locator("#moreActions summary").click()
    with page.expect_download() as download:
        page.locator("#saveCopy").click()
    assert requests.count("/" + renderer) == 2
    assert len(page.locator("#pdfAsset").text_content()) > 600000
    saved = folder.parent / "saved.html"
    download.value.save_as(saved)
    assert not errors, errors
    page.close()

    doc = browser.new_page()
    doc.set_content("<p>Workspace PDF test</p>")
    sample = doc.pdf()
    doc.close()
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.set_default_timeout(8000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", handle)
    requests.clear()
    page.goto(origin + "/?example=project")
    page.locator("#libraryTab").click()
    page.locator(".libraryAdd").click()
    page.get_by_role("button", name="Upload file", exact=True).click()
    page.get_by_label("Choose file").set_input_files(dict(name="Sample.pdf", mimeType="application/pdf", buffer=sample))
    page.get_by_role("button", name="Save file", exact=True).click()
    page.get_by_role("button", name="Preview Sample.pdf").click()
    page.locator(".pdfPaper canvas[data-rendered]").first.wait_for()
    assert requests.count("/" + renderer) == 1
    page.locator(".previewClose").click()
    page.locator("#moreActions summary").click()
    with page.expect_download() as download:
        page.locator("#saveCopy").click()
    download.value.save_as(saved)
    assert requests.count("/" + renderer) == 1
    assert not errors, errors
    page.close()

    copy = browser.new_page(viewport={"width": 1440, "height": 900})
    copy.set_default_timeout(8000)
    copy.on("pageerror", lambda error: errors.append(str(error)))
    copy.on("request", lambda req: errors.append("Offline request") if req.url.startswith("http") else None)
    copy.context.set_offline(True)
    copy.goto(saved.as_uri())
    expect(copy.locator("#title")).to_have_text("Build RUDI Workspace")
    copy.locator("#libraryTab").click()
    copy.get_by_role("button", name="Preview Sample.pdf").click()
    copy.locator(".pdfPaper canvas[data-rendered]").first.wait_for()
    assert not errors, errors
    copy.close()


with TemporaryDirectory() as temp, sync_playwright() as pw:
    site = Path(temp) / "site"
    run(["node", "scripts/package-demo.mjs", site, "--workspace-host"], cwd=root, check=True)
    for launch in [launch_webkit, launch_chrome]:
        browser = launch(pw)
        exercise(browser, site, launch == launch_chrome)
        browser.close()
        print("PASS", launch.__name__, "static delivery")
