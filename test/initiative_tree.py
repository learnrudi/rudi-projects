"""Exercise the opt-in single-file pilot through the real loopback editor."""
import json
import os
from copy import deepcopy
from pathlib import Path
from subprocess import PIPE, Popen, check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome

repo = Path(__file__).resolve().parents[1]
project = "k12-ai-readiness"


def open_notes(page, tab):
    page.locator(f"#{tab}Tab").click()
    page.locator('[data-task="work-1"]').press("Enter")
    return page.get_by_role("dialog").get_by_label("Notes", exact=True)


def save(page, url, status):
    with page.expect_response(lambda r: r.url == url and r.request.method == "POST") as response:
        page.locator("#panel .saveEdit").click()
    assert response.value.status == status, response.value.status


def exercise(browser, folder, url, width):
    record = folder / project / "initiative.rudi.json"
    before = json.loads(record.read_text())
    original = before["plan"]["tasks"][0]["notes"]
    pages = [browser.new_page(viewport={"width": width, "height": 850}, reduced_motion="reduce")
             for _ in range(2)]
    errors = []
    try:
        for page in pages:
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.set_default_timeout(6500)
            page.goto(url)
            assert "Fictional pilot" in page.locator("body").inner_text()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        current, stale = pages
        stale_notes = open_notes(stale, "gantt")
        expect(stale_notes).to_have_value(original)
        text = f"Fictional review at {width}px"
        open_notes(current, "list").fill(text)
        save(current, url, 200)
        expect(current.locator("#storageNote")).to_contain_text("Shared plan saved")
        current.reload()
        expect(open_notes(current, "gantt")).to_have_value(text)
        stale_notes.fill("Unaccepted competing edit")
        save(stale, url, 409)
        warning = stale.locator("#storageNote")
        expect(warning).to_contain_text("The shared plan changed.")
        expect(warning).to_contain_text("Save a copy before reloading.")
        expect(stale.get_by_role("button", name="Retry save")).to_have_count(0)
        expect(open_notes(stale, "gantt")).to_have_value("Unaccepted competing edit")
        expected = deepcopy(before)
        expected["plan"]["tasks"][0]["notes"] = text
        assert json.loads(record.read_text()) == expected
        assert list(folder.rglob("*.rudi.json")) == [record]
        assert not errors, errors
        print(f"PASS {width}px · Tasks save, Gantt reload, stale edit refused, one record")
    finally:
        for page in pages:
            page.close()


with TemporaryDirectory() as temp, sync_playwright() as playwright:
    output = check_output(["node", "scripts/k12-tree-pilot.mjs"], cwd=repo, text=True,
                          env={**os.environ, "TMPDIR": temp})
    root = Path(output.strip())
    assert root.resolve().parent == Path(temp).resolve()
    browser = launch_chrome(playwright)
    server = Popen(["node", "scripts/projects.mjs", "serve", project, "--initiative-tree",
                    "--direct", "--dir", str(root)], cwd=repo, stdout=PIPE, text=True)
    try:
        address = server.stdout.readline().strip()
        assert address.startswith("http://127.0.0.1:")
        for screen in (1440, 390):
            exercise(browser, root, address, screen)
    finally:
        server.terminate()
        server.wait(timeout=10)
        browser.close()
