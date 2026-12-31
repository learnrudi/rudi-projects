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


def review_saved_file(page, origin, kind):
    # The simulator has an isolated database. Exercise the same import and revision checks as the app.
    sample = subprocess.check_output(["node", "--input-type=module", "-e", """
        import {createPlan,encodePlan,validatePlan} from "./src/plan.mjs";
        const plan=createPlan("File review "+process.argv[1],"2027-01");
        plan.team=[];
        plan.tasks=["brief","report"].map(id=>({id,name:id,group:"Writing",kind:"work",status:"Planned",
            assignee:"",lead:"",notes:"Review this file",needs:[],start:"2027-01-01",end:"2027-01-02"}));
        plan.library={folders:[],items:[{id:"sample",title:"Outline",filename:"outline.txt",data:"SGVsbG8="}],
            taskLinks:[{taskId:"brief",documentId:"sample"}]};
        process.stdout.write(encodePlan(validatePlan(plan),process.argv[1]));
    """, kind], cwd=root)
    page.goto(origin+"/workspace/save")
    page.get_by_label("Import plan", exact=True).set_input_files(
        dict(name="review.rudi.json", mimeType="application/json", buffer=sample))
    page.get_by_role("button", name="Save private copy").click()
    link = page.get_by_role("link", name="Open project")
    expect(link).to_be_visible()
    url = origin+link.get_attribute("href")
    page.goto(url+"#task-brief")
    panel = page.locator("#panel")
    expect(panel.locator(".taskPosition")).to_have_text("1 of 2")
    panel.get_by_role("button", name="Preview Outline").click()
    expect(page.locator(".previewText")).to_have_text("Hello")
    page.get_by_role("button", name="Close preview").click()
    panel.get_by_role("button", name="Next task").click()
    panel.get_by_label("Notes", exact=True).fill("Second draft")
    with page.expect_response(lambda r: r.request.method == "POST" and "/workspace/plans/" in r.url) as saved:
        panel.locator(".saveEdit").click()
    assert saved.value.ok
    page.reload()
    expect(panel.locator(".taskPosition")).to_have_text("1 of 2")
    panel.get_by_role("button", name="Next task").click()
    expect(panel.get_by_label("Notes", exact=True)).to_have_value("Second draft")
    page.keyboard.press("Escape")
    requests = []
    page.on("request", lambda req: requests.append(req.url) if "/task-manager/" in req.url else None)
    page.get_by_role("button", name="Project settings", exact=True).click()
    panel.get_by_role("button", name="Task Manager", exact=True).click()
    expect(panel).to_contain_text("Read only · Open copy")
    expect(panel.locator(".managerStats")).to_be_visible()
    expect(panel.get_by_label("Check frequency")).to_be_hidden()
    panel.get_by_role("button", name="Check now").click()
    expect(panel).to_contain_text("No reported changes since the last check")
    expect(panel).to_contain_text("More → Activity log")
    panel.get_by_role("button", name="Back to project settings").click()
    expect(panel.get_by_role("button", name="Task Manager")).to_be_focused()
    assert not requests, requests
    review_retirement(page, url)


def review_retirement(page, url):
    panel = page.locator("#panel")
    page.goto(url+"#task-brief")
    page.reload()
    panel.get_by_role("button", name="Retire task", exact=True).click()
    panel.get_by_label("Reason", exact=True).fill("Private reason")
    panel.get_by_label("Retired by", exact=True).fill("Sample owner")
    with page.expect_response(lambda r: r.request.method == "POST" and r.url == url) as saved:
        panel.locator(".saveEdit").click()
    assert saved.value.ok
    page.goto(url+"/preview/1")
    expect(page.locator(".boardTitle")).to_have_count(1)
    expect(page.locator('option[value="retired"]')).to_have_count(0)
    assert "Private reason" not in page.content()
    page.goto(url+"#tasks")
    page.locator("#listTab").click()
    menu = page.get_by_role("combobox", name="Filter by status", include_hidden=True)
    if not menu.is_visible():
        page.locator("#viewOptions").click()
    menu.select_option("retired")
    panel.get_by_role("button", name="brief", exact=True).click()
    expect(panel).to_contain_text("Private reason")
    with page.expect_response(lambda r: r.request.method == "POST" and r.url == url) as saved:
        panel.get_by_role("button", name="Restore task", exact=True).click()
    assert saved.value.ok
    page.goto(url+"/preview/3#task-brief")
    expect(panel).to_contain_text("brief")
    expect(panel.get_by_role("button", name="Retire task")).to_have_count(0)
    expect(panel.get_by_text("Retirement history", exact=True)).to_have_count(0)
    assert "Private reason" not in page.content()
    page.goto(url+"#task-brief")
    panel.get_by_text("Retirement history", exact=True).click()
    expect(panel).to_contain_text("Private reason")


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
                    views = page.get_by_role("combobox", name="Portfolio view", exact=True)
                    expect(views.locator("option")).to_have_text(["List", "Gantt", "Library"])
                    views.select_option("library")
                    # The second browser also sees the sample imported by the first one.
                    count = 3 if touch else 2
                    expect(page.locator(".combinedLibrary .workBlock")).to_have_count(count)
                    expect(page.locator(".combinedLibrary")).to_contain_text("No documents yet.")
                    if touch:
                        expect(page.locator(".combinedLibrary")).to_contain_text("Outline")
                    page.reload()
                    expect(page.locator(".combinedLibrary .workBlock")).to_have_count(count)
                    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                    views.select_option("list")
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
            review_saved_file(page, origin, "webkit" if touch else "chromium")
            # A staging preview cannot change a membership or send an invitation.
            page.goto(origin+"/#settings/access")
            page.get_by_label("Preview as",exact=True).select_option("2")
            page.get_by_role("link",name="Preview",exact=True).first.click()
            expect(page.locator("#workspaceTabs button:visible")).to_have_text(["Gantt"])
            page.goto(origin+"/workspace/plans/w-"+"1"*64+"#permissions")
            box=page.locator("#panel")
            box.get_by_role("button", name="Select viewer@example.org").click()
            expect(box.get_by_role("button", name="Save permissions")).to_be_hidden()
            with page.expect_popup() as opened:
                box.get_by_role("button", name="Preview saved tabs").click()
            expect(opened.value.locator("#workspaceTabs button:visible")).to_have_text(["Gantt"])
            opened.value.close()
            box.get_by_label("Initiative role", exact=True).select_option("manager")
            box.get_by_label("Calendar", exact=True).select_option("view")
            box.get_by_label("Open first", exact=True).select_option("calendar")
            with page.expect_popup() as draft:
                box.get_by_role("button", name="Preview changes").click()
            expect(draft.value.locator(".workCalendar")).to_be_visible()
            expect(draft.value.locator("#accessSettings")).to_be_hidden()
            draft.value.close()
            assert not errors, errors
            browser.close()
            print("Local sample workspace verified", "tablet WebKit" if touch else "desktop Chrome")
finally:
    server.stdin.close()
    server.wait(timeout=15)
