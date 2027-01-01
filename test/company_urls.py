"""Keep legacy entries and browser drafts intact across the new public origin."""
import json
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit

root = Path(__file__).resolve().parents[1]
legacy = "https://demo.workspace.learnrudi.com"
current = "https://demo.learnrudi.com"


def serve(route, sites):
    req = route.request
    parsed = urlsplit(req.url)
    folder = sites.get("https://" + parsed.netloc)
    if not folder or req.method != "GET":
        raise AssertionError("Unexpected outbound request")
    path = parsed.path
    if path.endswith(".js"):
        return route.fulfill(path=folder / path[1:], content_type="application/javascript")
    blocks = (folder / "_headers").read_text().split("\n/")
    rule = next((block for block in blocks[1:] if block.startswith(path[1:] + "\n")), blocks[0])
    headers = dict(line.strip().split(": ", 1) for line in rule.splitlines()[1:] if ": " in line)
    return route.fulfill(path=folder / ((path[1:] or "index") + ".html"),
                         headers=headers, content_type="text/html; charset=utf-8")


def pick(page, file):
    page.locator("#moreActions summary").click()
    with page.expect_file_chooser() as selected:
        page.get_by_role("button", name="Import JSON", exact=True).click()
    selected.value.set_files(file)


def exercise(browser, sites, width, path, title, target, live=False):
    context = browser.new_context(viewport={"width": width, "height": 860},
                                  has_touch=width < 600, service_workers="block")
    page = context.new_page()
    page.set_default_timeout(9000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    if live:
        context.route("**/*", lambda r: r.continue_() if r.request.method == "GET" and
                      r.request.url.startswith((legacy + "/", current + "/")) else r.abort())
    else:
        context.route("**/*", lambda r: serve(r, sites))
    old = legacy + path
    new = current + target
    def editor():
        expect(page.locator("#title")).to_have_text(title)
        page.locator("#listTab").click()
        if "archwell" in path or "view=operation" in path:
            page.locator("#weekStart").select_option("")
        page.locator(".taskTitle:visible").first.click()
        return page.locator(".taskNotes textarea")

    def write_note(note):
        editor().fill(note)
        page.locator("#panel .saveEdit").click()

    assert page.goto(old).status == 200
    write_note("Synthetic older draft")
    page.reload()
    expect(editor()).to_have_value("Synthetic older draft")
    page.keyboard.press("Escape")
    page.locator("#moreActions summary").click()
    with page.expect_download() as download:
        page.locator("#exportPlan").click()
    assert page.goto(new).status == 200
    write_note("Separate new draft")
    pick(page, {"name": "bad.json", "mimeType": "application/json", "buffer": b"{}"})
    expect(page.locator("#noticeText")).to_contain_text("Could not open")
    expect(page).to_have_url(new)
    pick(page, download.value.path())
    page.wait_for_url("**/*copy=*" if "workspace/" in target else "**/?draft=*")
    imported = page.url
    expect(page.locator("#title")).to_have_text(title)
    page.reload()
    expect(editor()).to_have_value("Synthetic older draft")
    for url, note in [(new, "Separate new draft"), (old, "Synthetic older draft"),
                      (imported, "Synthetic older draft")]:
        page.goto(url)
        expect(editor()).to_have_value(note)
    assert not errors, errors
    context.close()
    print("PASS direct, local edits, JSON transfer, rejected invalid file, reload and isolation", width, path)


def repeated_imports(browser, sites, count=12):
    """Reuse the tab and browser storage across phone and desktop layouts."""
    examples = [
        ("/workspace/blavity", "Creator conference"),
        ("/workspace/blavity?view=campaign", "Conference sponsorships"),
        ("/?example=project", "Build RUDI Workspace"),
    ]
    context = browser.new_context(has_touch=True, service_workers="block")
    context.route("**/*", lambda route: serve(route, sites))
    page = context.new_page()
    page.set_default_timeout(12000)
    copies = set()
    try:
        for i in range(count):
            path, title = examples[i % len(examples)]
            page.set_viewport_size({"width": 390 if i % 2 else 1366, "height": 844})
            page.goto(current + path)
            expect(page.locator("#title")).to_have_text(title)
            page.locator("#moreActions summary").click()
            with page.expect_download() as download:
                page.locator("#exportPlan").click()
            pick(page, download.value.path())
            page.wait_for_url("**/*copy=*" if "workspace/" in path else "**/?draft=*")
            expect(page.locator("#title")).to_have_text(title)
            assert page.url not in copies
            copies.add(page.url)
            page.goto(page.url)
            expect(page.locator("#title")).to_have_text(title)
            page.locator("#listTab").click()
            expect(page.locator(".taskTitle:visible").first).to_be_visible()
    finally:
        context.close()
    print("PASS repeated imports and reopened copies", len(copies))


def check(browser, sites, live=False):
    for width in (1366, 390):
        for slug, title in (("blavity", "Creator conference"), ("archwell", "Accounts payable")):
            exercise(browser, sites, width, "/" + slug, title, "/workspace/" + slug, live)
    exercise(browser, sites, 390, "/blavity?view=campaign", "Conference sponsorships", "/workspace/blavity?view=campaign", live)
    exercise(browser, sites, 1366, "/blavity?view=operation", "Editorial desk", "/workspace/blavity?view=operation", live)
    exercise(browser, sites, 1366, "/?example=project", "Build RUDI Workspace", "/?example=project", live)


if __name__ == "__main__":
    with TemporaryDirectory() as temp, sync_playwright() as pw:
        sites = {legacy: Path(temp) / "old", current: Path(temp) / "new"}
        for host, option in [(legacy, "--workspace-host"), (current, "--company-host")]:
            run(["node", "scripts/package-demo.mjs", sites[host], option], cwd=root, check=True)
        slugs = {row["slug"] for row in json.loads((root / "assets/company-demos/catalog.json").read_text())}
        assert {f.stem for f in (sites[current] / "workspace").glob("*.html")} == slugs
        for slug in slugs:
            assert (sites[legacy] / (slug + ".html")).is_file()
            assert not (sites[current] / (slug + ".html")).exists()
            assert "\n/workspace/" + slug + "\n" in (sites[current] / "_headers").read_text()
        for launch in (launch_chrome, launch_webkit):
            browser = launch(pw)
            try:
                check(browser, sites)
                if launch is launch_webkit:
                    repeated_imports(browser, sites)
            finally:
                browser.close()
