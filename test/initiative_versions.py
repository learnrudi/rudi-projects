"""Run the owner experience over loopback using disposable D1, R2 and synthetic plans."""
import json
import os
from pathlib import Path
from subprocess import PIPE, Popen, check_output
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit

ROOT = Path(__file__).resolve().parents[1]


def click(root, text):
    root.get_by_role("button", name=text, exact=True).click()


def menu_action(page, version, label):
    click(page, "More actions for " + version)
    click(page.locator(".historyMenu"), label)


def history(page):
    drawer = page.locator(".versionHistory")
    if not drawer.is_visible():
        page.locator(".versionHistoryButton").click()
    expect(drawer.locator(".historyEntry").first).to_be_visible()
    expect(drawer.locator(".historyCurrent")).to_have_count(1)
    return drawer


def inspect_example(browser, origin, width, height):
    page = browser.new_page(viewport={"width": width, "height": height}, has_touch=width < 1200)
    errors, writes = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: writes.append(request.url) if request.method == "POST" else None)
    page.set_default_timeout(8000)
    base = origin + "/workspace/plans/w-" + "1" * 64
    page.goto(base)

    def frame(label):
        if os.environ.get("VERSION_SCREEN_DIR"):
            page.screenshot(path=os.path.join(os.environ["VERSION_SCREEN_DIR"], str(width) + "-" + label + ".png"))
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), width
        if page.locator(".historyPreview").count():
            assert page.locator(".historyPreview").bounding_box()["y"] < height / 2

    frame("current")
    drawer = history(page)
    expect(drawer.locator(".historyEntry")).to_have_count(3)
    expect(page.locator(".versionPicker")).to_have_count(0)
    frame("history")
    click(drawer, "More actions for V1")
    frame("menu")
    page.keyboard.press("Escape")
    expect(page.locator(".historyMenu")).to_be_hidden()
    with page.expect_navigation():
        click(drawer, "View V1")
    expect(page.locator("#overviewTab")).to_have_attribute("aria-pressed", "true")
    expect(page.locator(".historyPreview")).to_contain_text("One Saturday workshop")
    assert page.locator(".versionHistory").is_visible() == (width >= 1000)
    frame("overview")
    page.locator("#ganttTab").click()
    frame("gantt")
    page.locator("#listTab").click()
    branch = page.locator("#rows .taskFold")
    if branch.get_attribute("aria-expanded") == "false":
        branch.click()
    child = page.locator("#rows .taskTitle").filter(has_text="Print the workshop guides")
    expect(child).to_be_visible()
    frame("tasks")
    page.locator("#rows .taskTitle").filter(has_text="Host the Saturday workshop").click()
    panel = page.locator("#panel")
    expect(panel).to_contain_text("Depends on")
    expect(panel).to_contain_text("Reserve the library")
    expect(panel.get_by_role("textbox")).to_have_count(0)
    page.keyboard.press("Escape")
    page.locator("#custom-decisionsTab").click()
    expect(page.locator("#records")).to_contain_text("Approve the room capacity")
    expect(page.locator("#records .decisionState input")).to_be_disabled()
    page.locator("#deliverablesTab").click()
    expect(page.locator("#records")).to_contain_text("Workshop guide")
    expect(page.get_by_role("button", name="Add deliverable")).to_have_count(0)
    frame("deliverables")
    assert writes == [base + "/versions"], writes
    click(page.locator(".historyPreview"), "Restore this version")
    expect(panel).to_contain_text("Restore this version?")
    frame("confirm")
    click(panel, "Cancel")
    expect(panel).to_be_hidden()
    with page.expect_navigation():
        click(history(page), "View V2")
    expect(page.locator("#deliverablesTab")).to_have_attribute("aria-pressed", "true")
    with page.expect_navigation():
        click(history(page), "View V3")
    expect(page.locator(".historyPreview")).to_have_count(0)
    assert page.url.split("#")[0] == base
    assert not errors, errors
    page.close()
    print("PASS historical tabs", width, height, flush=True)


def journey(browser, origin, kind, width, height):
    inspect_example(browser, origin, width, height)
    page = browser.new_page(viewport={"width": width, "height": height}, has_touch=width < 1200)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    script = 'import {createPlan} from "./src/plan.mjs"; console.log(JSON.stringify(createPlan("Garden ' + str(width) + '", "2027-02", "' + kind + '","Jordan Example")))'
    plan = json.loads(check_output(["node", "--input-type=module", "-e", script], cwd=ROOT))
    plan["objective"] = "Work with schools"
    choices = [{"name": person["name"], "profileId": None} for person in plan["team"]]
    result = page.request.post(origin + "/workspace/api", data={"action": "save", "plan": plan, "teamChoices": choices},
                               headers={"Origin": origin})
    assert result.ok, (result.status, result.text()[:128])
    base = origin + "/workspace/plans/" + result.json()["slug"]
    page.goto(base)
    panel = page.locator("#panel")

    def name_version(version, name):
        menu_action(page, version, "Name this version")
        panel.get_by_label("Version name").fill(name)
        click(panel, "Save")
        expect(drawer).to_contain_text(name)
        expect(panel).to_be_hidden()

    def edit_brief():
        page.locator("#projectSettings").click()
        if page.locator("button.editBrief").is_visible():
            page.locator("button.editBrief").click()

    page.locator("#moreActions summary").click()
    click(page.locator("#moreActions"), "Version history")
    drawer = history(page)
    expect(drawer.locator(".historyEntry")).to_have_count(1)
    drawer.locator("select").select_option("named")
    expect(drawer).to_contain_text("No named versions")
    drawer.locator("select").select_option("all")
    name_version("current version", "Garden plan")
    expect(drawer.locator(".historyEntry")).to_have_count(1)
    if width < 1000:
        click(drawer, "Close version history")
    edit_brief()
    panel.get_by_label("Objective", exact=True).fill("Work with neighbors")
    with page.expect_response(lambda r: r.url == base and r.request.method == "POST") as saved:
        click(panel, "Save brief")
    assert saved.value.ok
    history(page)
    expect(drawer.locator(".historyEntry")).to_have_count(2)
    name_version("current version", "Community expansion")
    name_version("V1", "Garden launch")
    expect(drawer.locator(".historyEntry")).to_have_count(2)
    menu_action(page, "V1", "Compare versions")
    expect(panel).to_contain_text("Before · Work with schools")
    expect(panel).to_contain_text("After · Work with neighbors")
    page.keyboard.press("Escape")
    menu_action(page, "V1", "View saved details")
    expect(panel.locator("#detail-title")).to_have_text("Saved details")
    expect(panel).to_contain_text("Work with schools")
    page.keyboard.press("Escape")
    with page.expect_navigation():
        click(drawer, "View V1")
    expect(page.locator(".historyPreview")).to_contain_text("V1 · Garden launch")
    expect(page.locator("#moreActions")).to_be_hidden()
    expect(page.locator("#projectSettings")).to_be_disabled()
    assert page.url.startswith(base + "/versions/1#")
    assert "Work with neighbors" not in page.locator("#baseline").text_content()
    assert "Work with schools" in page.locator("#baseline").text_content()
    page.locator("#listTab").click()
    expect(page.locator("#addTask")).to_be_hidden()
    click(page.locator(".historyPreview"), "Restore this version")
    expect(panel).to_contain_text("After · Work with schools")
    assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth+1"), width
    with page.expect_navigation():
        click(panel, "Restore")
    assert page.url.split("#")[0] == base
    expect(page.locator("#listTab")).to_have_attribute("aria-pressed", "true")
    history(page)
    expect(drawer.locator(".historyEntry")).to_have_count(3)
    expect(drawer.locator("[aria-current=true]")).to_contain_text("V3")
    expect(drawer).not_to_contain_text("Restored from")
    drawer.locator("select").select_option("named")
    expect(drawer.locator(".historyEntry")).to_have_count(2)
    drawer.locator("select").select_option("all")
    menu_action(page, "V2", "Delete this and older versions")
    click(panel, "Cancel")
    expect(drawer.locator(".historyEntry")).to_have_count(3)
    menu_action(page, "V2", "Delete this and older versions")
    click(panel, "Move to Trash")
    expect(panel).to_be_hidden()
    expect(drawer.locator(".historyEntry")).to_have_count(1)
    click(drawer, "Recover 2 versions from Trash")
    expect(drawer.locator(".historyEntry")).to_have_count(3)
    menu_action(page, "V2", "Make a copy")
    panel.get_by_label("Initiative name").fill("Garden copy " + str(width))
    with page.expect_navigation():
        click(panel, "Make a copy")
    assert page.url.split("#")[0] != base
    expect(page.locator("#title")).to_contain_text("Garden copy")
    assert "Work with neighbors" in page.locator("#baseline").text_content()
    page.goto(base + "#versions")
    history(page)
    page.route("**/versions", lambda route: route.fulfill(status=409, json={}), times=1)
    menu_action(page, "V2", "Restore this version")
    expect(drawer).to_contain_text("Reload and review")
    click(drawer, "Close version history")
    edit_brief()
    expect(panel.get_by_label("Objective", exact=True)).to_have_value("Work with schools")
    if kind == "project":
        panel.get_by_label("Objective", exact=True).fill("A draft that cannot be saved")
        page.route(base, lambda route: route.fulfill(status=409, json={}), times=1)
        with page.expect_response(lambda r: r.url == base and r.request.method == "POST"):
            click(panel, "Save brief")
        page.locator(".versionHistoryButton").click()
        expect(drawer).to_contain_text("Finish saving")
        assert "/versions/" not in page.url
    else:
        page.keyboard.press("Escape")
        history(page)
        menu_action(page, "V2", "Restore this version")
        with page.expect_navigation():
            click(panel, "Restore")
        expect(panel).to_be_hidden()
        expect(history(page).locator("[aria-current=true]")).to_contain_text("V4")
        assert "Work with neighbors" in page.locator("#baseline").text_content()
    assert not errors, errors
    page.close()
    print("PASS", kind, width, height, flush=True)


if __name__ == "__main__":
    with Popen(["node", "cloudflare/local.mjs", "--versions"], cwd=ROOT,
               env={**os.environ, "PORT": "0"}, stdout=PIPE, text=True) as server:
        try:
            origin = server.stdout.readline().strip().split()[-1].replace("localhost", "127.0.0.1")
            with sync_playwright() as runtime:
                chrome = launch_chrome(runtime)
                journey(chrome, origin, "project", 1360, 900)
                journey(chrome, origin, "campaign", 390, 844)
                journey(chrome, origin, "role", 600, 820)
                chrome.close()
                webkit = launch_webkit(runtime)
                journey(webkit, origin, "project", 768, 1024)
                journey(webkit, origin, "role", 1180, 820)
                webkit.close()
        finally:
            server.terminate()
