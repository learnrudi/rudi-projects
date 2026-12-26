"""Exercise customization in real standalone editors with isolated browser storage."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from browser import launch_chrome

ROOT = Path(__file__).resolve().parents[1]


def fixture(folder, kind):
    html = check_output(["node", "--input-type=module", "-e", """
        import {createPlan, encodePlan} from "./src/plan.mjs";
        import {build} from "./scripts/package.mjs";
        const p = createPlan("Sample", "2027-01", process.argv[1]);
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
    if kind=="project":
        customize()
    else:
        page.locator("#overview").get_by_text("Customize tabs").click()
    page.get_by_label("Show Upcoming", exact=True).check()
    press("Save tabs")
    page.locator("#workspaceTabs").get_by_text("Upcoming").click()
    assert page.get_by_label("Complete Pilot", exact=True).is_checked()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 1280, "height": 800})
    print("PASS create, reorder, cancel, rename, hide, restore and mobile", kind)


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
    print("PASS campaigns preserve hidden records and saved layout when switching tools")
    browser.close()
