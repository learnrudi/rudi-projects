"""Exercise Settings as a nested dialog in disposable browser profiles."""
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit


def exercise(browser, kind, title, width, height):
    page = browser.new_page(viewport={"width": width, "height": height}, has_touch=width < 1000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.set_default_timeout(6000)
    url = (Path(__file__).resolve().parents[1] / "index.html").as_uri() + "?example=" + kind
    page.goto(url)
    panel = page.locator("#panel")
    heading = panel.locator("#detail-title")
    page.locator("#accessSettings").click()
    settings = title + " settings"
    initial_history = page.evaluate("history.length")

    def control(label):
        return panel.get_by_role("button", name=label, exact=True)

    def fits():
        assert panel.evaluate("p => p.scrollWidth <= p.clientWidth")

    back = control("Back to " + settings.lower())

    def enter(label):
        expect(heading).to_have_text(settings)
        fits()
        control(label).click()
        expect(back).to_be_focused()
        assert page.url == url
        fits()

    def returned(label):
        expect(heading).to_have_text(settings)
        expect(control(label)).to_be_focused()
        expect(panel).to_be_visible()
        assert page.evaluate("history.length") <= initial_history + 1
        assert page.url == url

    def confirm(accept):
        def respond(dialog):
            assert dialog.type == "confirm" and "Discard unsaved changes" in dialog.message
            dialog.accept() if accept else dialog.dismiss()
        page.once("dialog", respond)

    brief = "Dates & brief"
    enter(brief)
    panel.evaluate("p => p.scrollTop=p.scrollHeight")
    assert back.bounding_box()["y"] < panel.bounding_box()["y"] + 50
    back.press("Enter")
    returned(brief)
    enter(brief)
    objective = panel.get_by_label("Objective", exact=True)
    objective.fill("Keep my draft")
    confirm(False)
    page.go_back()
    expect(objective).to_have_value("Keep my draft")
    confirm(False)
    page.keyboard.press("Escape")
    expect(objective).to_have_value("Keep my draft")
    confirm(True)
    control("Cancel").click()
    returned(brief)
    enter(brief)
    expect(objective).not_to_have_value("Keep my draft")
    page.go_back()
    returned(brief)
    enter("Customize tabs")
    control("Gantt only").click()
    confirm(False)
    back.click()
    expect(panel.get_by_label("Open first", exact=True)).to_have_value("gantt")
    confirm(True)
    page.keyboard.press("Escape")
    returned("Customize tabs")
    enter("Branding")
    panel.get_by_label("Accent color", exact=True).fill("#563293")
    expect(panel.locator(".brandColor").last).to_contain_text("#563293")
    expect(panel.locator(".brandTabs span").last).to_have_css("background-color", "rgb(86, 50, 147)")
    panel.get_by_label("Upload logo").set_input_files({"name": "test.png", "mimeType": "image/png", "buffer": b"invalid"})
    expect(control("Save branding")).to_be_disabled()
    expect(panel.locator(".editInfo.warning")).to_be_visible()
    confirm(False)
    page.locator("#closeDetails").click()
    expect(panel.locator(".brandSample")).to_be_visible()
    confirm(True)
    back.click()
    returned("Branding")
    enter("Manage connectors and data sources")
    control("Cancel").click()
    returned("Manage connectors and data sources")
    enter("Task Manager")
    expect(panel.locator(".managerStats")).to_be_visible()
    expect(panel.locator(".managerHelp")).to_contain_text("Checks stop")
    expect(panel).not_to_contain_text("Activity log")
    control("Check now").click()
    page.keyboard.press("Escape")
    returned("Task Manager")
    enter(brief)
    name = panel.get_by_label(title + " name", exact=True)
    name.fill("Untitled project")
    control("Save brief").click()
    expect(panel.locator(".editInfo.warning")).to_contain_text("Choose another name")
    name.fill("Design review")
    control("Save brief").click()
    # Saving must never start a competing browser history navigation.
    page.reload()
    expect(panel).not_to_be_visible()
    expect(page.locator("#title")).to_have_text("Design review")
    page.locator("#moreActions summary").click()
    page.locator("#moreActions").get_by_role("button", name="Customize tabs", exact=True).click()
    expect(back).to_have_count(0)
    page.keyboard.press("Escape")
    expect(panel).not_to_be_visible()
    assert not errors, errors
    page.close()
    print("PASS", title, width, "Back, Escape, Cancel, edits, branding, report, save and direct entry")


with sync_playwright() as pw:
    for launch in (launch_chrome, launch_webkit):
        browser = launch(pw)
        for scenario in (("project", "Project", 1440, 900), ("campaign", "Campaign", 820, 1050),
                         ("role", "Operation", 390, 844), ("project", "Project", 320, 660)):
            exercise(browser, *scenario)
        browser.close()
