"""Create each initiative, confirm supervision and check the saved Team."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from browser import launch_chrome


def check(browser, kind, width):
    page = browser.new_page(viewport={"width": width, "height": 820})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(5000)
    page.goto((Path(__file__).resolve().parents[1] / "index.html").as_uri())
    find = page.locator
    start = find("#start" + ("Role" if kind == "Operation" else kind))
    expect(start).to_have_text("New " + kind.lower())
    start.click()
    title = page.get_by_label(kind+" name", exact=True)
    title.fill("Untitled project")
    find("#panel .saveEdit").click()
    expect(title).to_be_visible()
    title.fill("Sample "+kind)
    find("#panel .saveEdit").click()
    find("#teamTab").click()
    expected = {"Project": "Project Manager", "Campaign": "Campaign Manager", "Operation": "Operations Manager"}[kind]
    manager = find("#team .member").filter(has_text=expected)
    expect(manager).to_have_count(1)
    expect(manager).to_contain_text("Setup required")
    page.get_by_role("button", name="Add person", exact=True).first.click()
    find("#panel").get_by_label("Name", exact=True).fill("Sam")
    find("#panel .saveEdit").click()
    expect(manager).to_contain_text("Setup required")
    manager.locator(".memberHeading").click()
    page.get_by_role("button", name="Edit profile", exact=True).click()
    find("#panel select").select_option(label="Sam")
    find("#panel .saveEdit").click()
    page.reload()
    find("#teamTab").click()
    expect(manager).to_have_count(1)
    expect(manager).to_contain_text("Adaptive team review")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    manager.locator(".memberHeading").click()
    expect(find("#panel .memberFacts").get_by_text("Sam", exact=True)).to_be_visible()
    assert not errors, errors
    page.close()
    print("PASS", kind, width)


with sync_playwright() as pw:
    browser = launch_chrome(pw)
    for width in (1280, 390):
        for kind in ("Project", "Campaign", "Operation"):
            check(browser, kind, width)
    browser.close()
