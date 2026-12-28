"""Use the documented CLI to create, open and edit each categorized initiative."""
import json
from pathlib import Path
from subprocess import PIPE, Popen, check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome

repo = Path(__file__).resolve().parents[1]
command = ["node", "scripts/projects.mjs"]


def exercise(browser, root, kind, category, width):
    flags = ["--workspace-tree", "--direct", "--dir", str(root)]
    slug = f"{kind}-{width}"
    data = dict(id=slug, type=kind, name="Sample " + slug, month="2027-01")
    created = json.loads(check_output([*command, "create", json.dumps(data), *flags], cwd=repo))
    record = root / category / slug / "initiative.rudi.json"
    original = json.loads(record.read_text())
    assert original["edition"] == slug
    assert original["plan"]["type"] == ("role" if kind == "operation" else kind)
    page = browser.new_page(viewport={"width": width, "height": 850}, reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6500)
    server = Popen([*command, "serve", slug, *flags], cwd=repo, stdout=PIPE, text=True)
    try:
        address = server.stdout.readline().strip()
        assert address.startswith("http://127.0.0.1:")
        page.goto(address)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.locator("#projectSettings").click()
        name = "Reviewed " + slug
        page.get_by_label(kind.capitalize() + " name", exact=True).fill(name)
        with page.expect_response(lambda r: r.url == address and r.request.method == "POST") as response:
            page.locator("#panel .saveEdit").click()
        assert response.value.status == 200
        page.reload()
        expect(page.locator("#title")).to_have_text(name)
        rows = json.loads(check_output([*command, "list", *flags], cwd=repo))
        row, = [item for item in rows if item["id"] == slug]
        assert row["name"] == name and row["revision"] != created["revision"]
        assert json.loads(record.read_text())["plan"]["name"] == name
        assert not errors, errors
        print(f"PASS {width}px · {kind} create, edit, reopen and list")
    finally:
        page.close()
        server.terminate()
        server.wait(timeout=10)


with TemporaryDirectory() as temp, sync_playwright() as playwright:
    browser = launch_chrome(playwright)
    for screen in (1440, 390):
        for item, folder in (("project", "projects"), ("campaign", "campaigns"), ("operation", "operations")):
            exercise(browser, Path(temp), item, folder, screen)
    browser.close()
