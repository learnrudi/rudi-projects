"""Exercise customization in real standalone editors with isolated browser storage."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome, launch_webkit

ROOT = Path(__file__).resolve().parents[1]


def fixture(folder, kind):
    html = check_output(["node", "--input-type=module", "-e", """
        import {createPlan, encodePlan} from "./src/plan.mjs";
        import {build} from "./scripts/package.mjs";
        const p = createPlan("Sample", "2027-01", process.argv[1]);
        p.team.push({type:"human",name:"Guest",access:{role:"viewer",tabs:{overview:"view"}}});
        if (p.prospects) p.prospects.push({id:"one",name:"Contact",company:"Sample"});
        process.stdout.write(build({mode:"editor",snapshot:encodePlan(p,"sample")}));
    """, kind], cwd=ROOT)
    target = Path(folder) / (kind + ".html")
    target.write_bytes(html)
    return target.as_uri()


def check(page, kind):
    core = ["Overview", "Team", "Gantt", "Tasks"]
    extra = ["Library", "Decisions", "Deliverables", "Analytics"] if kind == "project" else [
        "Prospects", "Sequences", "Pipeline", "Analytics", "Library"]
    def tabs():
        return page.locator("#workspaceTabs button:visible").all_text_contents()

    def customize():
        page.locator("#moreActions summary").click()
        page.locator("#moreActions").get_by_role("button", name="Customize tabs", exact=True).click()

    def press(label):
        page.get_by_role("dialog").get_by_role("button", name=label, exact=True).click()

    assert tabs() == core + extra, tabs()
    page.get_by_role("button", name=extra[0], exact=True).click()
    customize()
    for label in extra:
        page.get_by_label("Show " + label, exact=True).uncheck()
    press("Save tabs")
    assert tabs() == core and page.locator("#overview").is_visible()
    page.reload()
    assert tabs() == core
    customize()
    page.get_by_label("Show " + extra[0], exact=True).check()
    press("Save tabs")
    assert tabs() == core + [extra[0]]
    page.get_by_role("button", name=extra[0], exact=True).click()
    if kind == "campaign":
        assert page.get_by_text("Contact", exact=True).is_visible()
        assert not page.get_by_text("Draft sequence", exact=True).is_visible()
    print("PASS core tabs and visibility", kind)
    customize()
    if kind == "project":
        press("Remove empty tab")
    press("Add tab")
    page.get_by_label("Tab name", exact=True).fill("Tasks")
    press("Save tabs")
    assert page.get_by_text("Choose a unique tab name.", exact=True).is_visible()
    page.get_by_label("Tab name", exact=True).fill("Releases")
    press("Move Releases up")
    press("Save tabs")
    assert tabs() == core + ["Releases", extra[0]]
    page.locator("#workspaceTabs").get_by_text("Releases").click()
    page.get_by_role("button", name="Add item", exact=True).click()
    page.get_by_label("Item title", exact=True).fill("Pilot")
    page.get_by_label("Notes", exact=True).fill("Check dates")
    press("Save item")
    page.get_by_label("Complete Pilot", exact=True).check()
    page.reload()
    assert page.get_by_role("button", name="Releases", exact=True).get_attribute("aria-pressed") == "true"
    assert page.get_by_label("Complete Pilot", exact=True).is_checked()
    assert not page.get_by_text("Check dates", exact=True).is_visible()
    page.get_by_role("button",name="Notes for Pilot").click()
    assert page.get_by_text("Check dates", exact=True).is_visible()
    customize()
    page.get_by_label("Tab name", exact=True).fill("Upcoming")
    press("Cancel")
    assert tabs() == core + ["Releases", extra[0]]
    page.set_viewport_size({"width": 320, "height": 640})
    customize()
    assert page.locator("#panel").evaluate("el => el.scrollWidth <= el.clientWidth")
    page.get_by_label("Tab name", exact=True).fill("Upcoming")
    page.get_by_label("Show Upcoming", exact=True).uncheck()
    press("Save tabs")
    assert tabs() == core + [extra[0]]
    page.reload()
    # Both types use the same overview and More menu.
    customize()
    page.get_by_label("Show Upcoming", exact=True).check()
    press("Save tabs")
    page.locator("#workspaceTabs").get_by_text("Upcoming").click()
    assert page.get_by_label("Complete Pilot", exact=True).is_checked()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 1280, "height": 800})
    print("PASS create, reorder, cancel, rename, hide, restore and mobile", kind)


def all_tabs(browser, folder, kind, width):
    context = browser.new_context(viewport={"width": width, "height": 790}, has_touch=width < 900)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(5000)
    url = fixture(folder, kind)
    page.goto(url)
    panel = page.locator("#panel")
    first = panel.get_by_label("Open first", exact=True)
    buttons = "#workspaceTabs button:visible"
    active = "#workspaceTabs button[aria-pressed=true]"

    def open_tabs():
        page.locator("#accessSettings").click()
        press("Customize tabs")
        assert panel.evaluate("el=>el.scrollWidth<=el.clientWidth")

    def press(label):
        panel.get_by_role("button", name=label, exact=True).click()

    def show(name):
        return panel.get_by_label("Show " + name, exact=True)

    def fresh(name, suffix=""):
        other = context.new_page()
        other.goto(url + suffix)
        expect(other.locator(active)).to_have_text(name)
        other.close()

    initial = page.locator(buttons).all_text_contents()
    extras = {"project": ["Library", "Decisions", "Deliverables", "Analytics"],
              "campaign": ["Prospects", "Sequences", "Pipeline", "Analytics", "Library"],
              "role": ["Deliverables", "Analytics", "Library"]}[kind]
    assert initial == ["Overview", "Team", "Gantt", "Tasks", *extras]
    open_tabs()
    checkbox_names = panel.locator(".tabOption > input").evaluate_all(
        "boxes=>boxes.map(box=>box.getAttribute('aria-label').slice(5))")
    assert checkbox_names == [*initial[:4], "Calendar", *extras]
    show("Calendar").check()
    assert first.locator("option").all_text_contents() == [
        "Overview", "Team", "Gantt", "Tasks · List", "Tasks · Board", "Calendar", *extras]
    press("Move Team up")
    for _ in range(4):
        press("Move " + extras[0] + " up")
    first.select_option("team")
    press("Save tabs")
    expected = ["Team", extras[0], "Overview", "Gantt", "Tasks", "Calendar", *extras[1:]]
    expect(page.locator(buttons)).to_have_text(expected)
    expect(page.locator(active)).to_have_text("Team")
    assert page.evaluate("Object.keys(localStorage).every(key=>!key.startsWith('rudi-projects:v1:'))")
    page.reload()
    expect(page.locator(buttons)).to_have_text(expected)
    fresh("Team")
    fresh("Calendar", "#calendar")

    open_tabs()
    show("Team").uncheck()
    show("Overview").uncheck()
    assert "Team" not in first.locator("option").all_text_contents()
    first.select_option("board")
    press("Save tabs")
    expect(page.locator(".taskBoard")).to_be_visible()
    page.reload()
    expect(page.locator(".taskBoard")).to_be_visible()
    expect(page.locator("#teamTab")).to_be_hidden()
    expect(page.locator("#overviewTab")).to_be_hidden()

    # A local layout is not an access grant or a restriction for another person.
    page.locator("#accessSettings").click()
    press("Preview as Guest")
    expect(page.locator(buttons)).to_have_text(["Overview"])
    expect(page.locator("#moreActions")).to_be_hidden()
    page.get_by_role("button", name="Exit preview").click()
    expect(page.locator(".taskBoard")).to_be_visible()

    open_tabs()
    for box in panel.locator(".tabOption > input:checked").all()[::-1]:
        box.uncheck()
    expect(first).to_be_disabled()
    press("Save tabs")
    expect(panel.locator(".editInfo.warning")).to_have_text("Keep at least one tab visible.")
    show("Library").check()
    expect(first).to_have_value("library")
    press("Save tabs")
    expect(page.locator(buttons)).to_have_text(["Library"])
    fresh("Library")
    open_tabs()
    press("Add tab")
    new_tab = panel.locator(".tabName").evaluate_all("names=>names.findIndex(n=>n===document.activeElement)")
    assert new_tab >= 0
    name = panel.locator(".tabName").nth(new_tab)
    name.fill("Review")
    first.select_option(label="Review")
    name.fill("Review notes")
    expect(first.locator("option:checked")).to_have_text("Review notes")
    press("Save tabs")
    fresh("Review notes")
    open_tabs()
    show("Review notes").uncheck()
    show("Team").check()
    first.select_option("team")
    press("Save tabs")
    fresh("Team")
    assert not errors, errors
    context.close()
    print("PASS", kind, width, "full order, opening choices, shared lists, permissions and last tab")


def storage_checks(browser, folder):
    page = browser.new_page()
    page.set_default_timeout(5000)
    url = fixture(folder, "project")
    page.goto(url)
    key = "'rudi:work-views:v1:'+location.pathname+location.search"
    page.evaluate("localStorage.setItem(" + key + ",JSON.stringify({show:['board'],first:'board'}))")
    # Start a new history entry. Reloading explicitly restores the current tab.
    page.goto("about:blank")
    page.goto(url)
    expect(page.locator(".taskBoard")).to_be_visible()
    expect(page.locator("#teamTab")).to_be_visible()
    page.evaluate("localStorage.setItem(" + key + """,JSON.stringify({
        show:[],hidden:['overview','team'],slots:['team',null,'team'],first:'custom-missing'}))""")
    page.reload()
    expect(page.locator("#libraryTab")).to_have_attribute("aria-pressed", "true")
    page.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw Error('denied')}})")
    page.reload()
    page.locator("#moreActions summary").click()
    page.locator("#customizeTabs").click()
    page.get_by_label("Open first", exact=True).select_option("team")
    page.locator("#panel .saveEdit").click()
    expect(page.locator("#teamTab")).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#notice")).to_contain_text("Browser storage unavailable")
    page.close()
    print("PASS old and stale preferences, unavailable browser storage")


with TemporaryDirectory() as folder, sync_playwright() as driver:
    browser = launch_chrome(driver)
    page = browser.new_page()
    page.set_default_timeout(3000)
    for kind in ("project", "campaign"):
        page.goto(fixture(folder, kind))
        check(page, kind)
    # Switch a customized legacy outreach plan to delivery and back.
    def tools(value):
        page.locator("#projectSettings").click()
        page.get_by_role("combobox", name="Plan tools", exact=True).select_option(value)
        page.get_by_label("Domain", exact=True).fill("Marketing")
        page.locator("#panel .saveEdit").click()
        page.reload()

    tools("deliverables")
    assert page.locator("#deliverablesTab").is_visible()
    assert page.locator("#prospectsTab").is_hidden()
    assert page.get_by_role("button", name="Upcoming", exact=True).is_visible()
    tools("outreach")
    page.locator("#prospectsTab").click()
    assert page.get_by_text("Contact", exact=True).is_visible()
    assert page.locator("#sequencesTab").is_hidden()
    tools("deliverables,outreach")
    page.locator("#moreActions summary").click()
    page.locator("#customizeTabs").click()
    for name in ("Prospects", "Sequences", "Pipeline", "Deliverables"):
        expect(page.get_by_label("Show " + name, exact=True)).to_be_visible()
    for box in page.locator(".tabOption > input:checked").all()[::-1]:
        if box.get_attribute("id") != "show-prospects":
            box.uncheck()
    page.locator("#panel .saveEdit").click()
    expect(page.locator("#workspaceTabs button:visible")).to_have_text(["Prospects"])
    tools("deliverables")
    expect(page.locator("#workspaceTabs button:visible")).to_have_text(["Overview"])
    tools("deliverables,outreach")
    expect(page.locator("#workspaceTabs button:visible")).to_have_text(["Prospects"])
    expect(page.get_by_text("Contact", exact=True)).to_be_visible()
    print("PASS combined tools, last tab disabled, hidden records and saved campaign layout")
    browser.close()
    for launch in (launch_chrome, launch_webkit):
        browser = launch(driver)
        for kind, width in (("project", 1360), ("campaign", 820), ("role", 360)):
            all_tabs(browser, folder, kind, width)
        storage_checks(browser, folder)
        browser.close()
