"""Drive owner and non-owner workspaces with synthetic local D1 and R2 only."""
import json
import sys
from pathlib import Path
from subprocess import PIPE, Popen
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
host = "https://rudi-projects.learnrudi.com"
home = host + "/workspace"
owner = "owner@example.org"


def exercise(browser, pipe):
    issues = []

    def session(email):
        ctx = browser.new_context(viewport={"width": 1240, "height": 820}, service_workers="block")
        ctx.set_default_timeout(10000)

        def route_request(route):
            req = route.request
            if not req.url.startswith((home, host + "/projects/")):
                issues.append("Off-site request")
                return route.abort()
            info = dict(path=urlsplit(req.url).path, email=email, origin=req.headers.get("origin"))
            if req.method == "POST":
                info["body"] = req.post_data_json
            print(json.dumps(info), file=pipe.stdin, flush=True)
            route.fulfill(**json.loads(pipe.stdout.readline()))

        ctx.route("**/*", route_request)
        page = ctx.new_page()
        page.on("pageerror", lambda err: issues.append(str(err)))
        page.goto(home)
        page.get_by_role("heading", name="Overview", exact=True).wait_for()
        return page

    page = session(owner)

    def click(text, container=None):
        (container or page).get_by_role("button", name=text, exact=True).click()

    def named(text):
        page.get_by_role("heading", name=text, exact=True).wait_for()

    def new_client(name):
        click("New client")
        page.get_by_label("Client name").fill(name)
        click("Create client")
        named(name)

    def project(title):
        click("New project")
        page.get_by_label("Project name").fill(title)
        page.get_by_label("Start month").fill("2027-03")
        click("Create project")
        page.get_by_text("Project created.", exact=True).wait_for()
        # A preceding creation can still have the same success message while the list refreshes.
        row = page.locator(".justFiled").filter(has_text=title)
        return row.locator("a").first.get_attribute("href")

    def fit(name):
        for width in (320, 390, 615, 801, 1280):
            page.set_viewport_size(dict(width=width, height=830))
            assert page.locator("header").count() == page.locator("body > nav").count() == 1
            assert page.evaluate("""document.documentElement.scrollWidth<=innerWidth &&
              [...document.querySelectorAll('main,dialog[open],.clientEntry,.clientActions')].every(
                el=>el.scrollWidth<=el.clientWidth+1)"""), (name, width)
            if len(sys.argv) > 1 and width in (390, 1280):
                path = Path(sys.argv[1]) / (name + "-" + str(width) + ".png")
                path.parent.mkdir(exist_ok=True, parents=True)
                page.screenshot(path=path, animations="disabled")

    page.get_by_role("link", name="Settings", exact=True).click()
    page.get_by_role("link", name="Manage existing client labels").click()
    named("Clients")
    page.get_by_text("Unassigned", exact=True).wait_for()
    click("Onboard customer")
    page.get_by_label("Organization name").fill("Workspace")
    page.get_by_label("First initiative").fill("Outreach")
    click("Review setup")
    page.get_by_text("This organization address is reserved.", exact=False).wait_for()
    page.get_by_label("Organization name").fill("Sample Studio")
    page.get_by_label("Starting month").fill("2027-01")
    fit("onboard")
    click("Review setup")
    page.get_by_text("sample-studio.learnrudi.com", exact=True).wait_for()
    assert page.get_by_role("dialog").locator("dd").all_text_contents() == [
        "sample-studio-workspace", "sample-studio-workspace-db", "sample-studio-workspace-files", "sample-studio-workspace"]
    assert json.loads(page.get_by_label("Setup text").input_value()) == dict(
        version=1, client="Sample Studio", project="Outreach", mode="campaign", month="2027-01")
    fit("onboard-review")
    click("Edit")
    assert page.get_by_label("First initiative").input_value() == "Outreach"
    click("Cancel")
    assert "Sample Studio" not in page.locator("main").inner_text()
    new_client("Riverbend Studio")
    first = project("AI workshop")
    page.locator(".clientEntry").filter(has_text="AI workshop").wait_for()
    second = project("Leadership follow-up")
    assert first != second
    page.reload()
    named("Riverbend Studio")
    assert page.locator(".clientEntry").count() == 2
    assert not page.get_by_role("button", name="Remove", exact=True).count()
    fit("projects")
    page.get_by_text("← All clients").click()
    new_client("Northwood")
    click("Rename")
    page.get_by_label("Client name").fill("riverbend studio")
    click("Save name")
    page.get_by_text("A client with this name already exists.").wait_for()
    page.get_by_label("Client name").fill("Northwood Learning")
    click("Save name")
    named("Northwood Learning")
    third = project("AI workshop")
    assert third not in (first, second)
    click("Add existing")
    page.get_by_label("Plan", exact=True).select_option(value="launch-verification")
    click("Add plan")
    page.get_by_text("Plan added.", exact=True).wait_for()
    assert page.locator('a[href="/projects/launch-verification"]').count() == 2
    page.get_by_text("← All clients").click()
    named("Clients")
    fit("clients")
    page.get_by_label("Search clients or plans").fill("leadership")
    assert page.locator(".clientEntry").count() == 1
    page.get_by_text("Riverbend Studio", exact=True).click()
    named("Riverbend Studio")
    page.get_by_label("Search client plans").fill("AI workshop")
    assert page.locator(".clientWork").count() == 1
    click("Move")
    fit("move")
    page.get_by_label("Client", exact=True).select_option(label="Northwood Learning")
    click("Save placement")
    named("Northwood Learning")
    assert page.locator(".clientEntry").count() == 3
    assert page.locator(".justFiled a").first.get_attribute("href") == first
    click("Move", page.locator(".justFiled"))
    page.get_by_label("Client", exact=True).select_option(label="Unassigned")
    click("Save placement")
    named("Unassigned")
    click("Assign", page.locator(".justFiled"))
    page.get_by_label("Client", exact=True).select_option(label="Riverbend Studio")
    click("Save placement")
    named("Riverbend Studio")
    page.locator(".justFiled a").first.click()
    page.locator("#title").wait_for()
    assert page.locator("#title").inner_text() == "AI workshop"
    assert page.url == host + first

    page.goto(home + "/import")
    plan = dict(name="Sample workshop", type="project", month="2027-04", tasks=[], team=[], deliverables=[],
                objective="", strategy="", target="")
    page.get_by_label("Import plan").set_input_files(dict(name="sample.rudi.json", mimeType="application/json",
        buffer=json.dumps(dict(version=1, plan=plan)).encode()))
    page.get_by_label("Client", exact=True).select_option(label="Riverbend Studio")
    click("Save private copy")
    named("Saved online")
    page.goto(home + "#projects")
    named("Projects")
    assert "Riverbend Studio" not in page.locator(".planList").inner_text()
    page.get_by_label("Search projects").fill("Sample workshop")
    assert page.locator(".planRow").count() == 1
    fit("category")
    page.goto(home + "#clients")
    named("Clients")
    new_client("Temporary client")
    page.once("dialog", lambda dialog: dialog.accept())
    click("Remove")
    named("Clients")
    assert "Temporary client" not in page.locator("main").inner_text()
    staff = session("staff@example.org")
    staff.goto(home + "#clients")
    staff.get_by_role("heading", name="Overview", exact=True).wait_for()
    assert not staff.get_by_role("link", name="Clients", exact=True).count()
    assert not staff.get_by_role("button", name="Onboard customer").count()
    assert "Riverbend Studio" not in staff.locator("body").inner_text()
    assert not issues, issues
    print("PASS client creation, projects, import, moves, privacy, search, reload and responsive layouts")


with sync_playwright() as pw:
    worker = Popen(["node", "cloudflare/workspace-bridge.mjs"], cwd=root, stdin=PIPE, stdout=PIPE, text=True)
    chrome = launch_chrome(pw)
    try:
        exercise(chrome, worker)
    finally:
        chrome.close()
        worker.stdin.close()
        worker.wait(timeout=12)
