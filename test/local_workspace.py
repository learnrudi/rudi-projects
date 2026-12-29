"""Run a real loopback Worker with temporary D1 and R2 through both browser engines."""
import subprocess
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit

root = Path(__file__).resolve().parent.parent
command = """import {localServer} from './cloudflare/local.mjs';
const http=await localServer();
console.log('http://127.0.0.1:'+http.address().port);
process.stdin.resume();
process.stdin.on('end',()=>http.close());"""
server = subprocess.Popen(["node", "-e", command], cwd=root,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
try:
    origin = server.stdout.readline().strip()
    assert origin.startswith("http://127.0.0.1:")
    with sync_playwright() as tools:
        for touch in (False, True):
            browser = launch_webkit(tools) if touch else launch_chrome(tools)
            page = browser.new_page(viewport={"width": 820 if touch else 1280, "height": 980}, has_touch=touch)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            response = page.goto(origin)
            assert response.headers["x-workspace-build"] == "local"
            expect(page.locator(".workspaceLink")).to_contain_text("Local")
            for title in ["Portfolio", "Team", "Settings", "Overview", "Settings"]:
                control = page.get_by_role("navigation", name="Workspace").get_by_role("link", name=title, exact=True)
                control.tap() if touch else control.click()
                expect(page.locator("h1")).to_have_text(title)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                if title == "Portfolio":
                    views = page.get_by_role("navigation", name="Portfolio views")
                    expect(views.locator("a")).to_have_text(["Initiatives", "Gantt", "Library"])
                    views.get_by_text("Library").click()
                    expect(page.locator(".combinedLibrary .workBlock")).to_have_count(2)
                    expect(page.locator(".combinedLibrary")).to_contain_text("No documents yet.")
                    page.reload()
                    expect(page.locator(".combinedLibrary .workBlock")).to_have_count(2)
                    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                    views.get_by_text("Initiatives").click()
            edit = page.get_by_role("button", name="Edit my profile")
            edit.click()
            name = page.get_by_label("Display name")
            if touch:
                expect(name).to_have_value("Jordan Example")
            name.fill("Jamie Example" if touch else "Jordan Example")
            page.get_by_role("button", name="Save profile").click()
            expect(page.get_by_text("Profile saved.", exact=True)).to_be_visible()
            page.reload()
            edit.click()
            expect(name).to_have_value("Jamie Example" if touch else "Jordan Example")
            assert not errors, errors
            browser.close()
            print("Local sample workspace verified", "tablet WebKit" if touch else "desktop Chrome")
finally:
    server.stdin.close()
    server.wait(timeout=15)
