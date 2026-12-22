"""Touch Gantt regressions in the offline editor, including narrow iPad split views."""
from pathlib import Path

from playwright.sync_api import sync_playwright

starter = (Path(__file__).resolve().parents[1] / "index.html").as_uri()
sizes = [(320, 740), (375, 812), (459, 910), (460, 910), (507, 1024), (656, 944),
         (680, 980), (681, 980), (744, 1133), (759, 960), (760, 960), (768, 1024),
         (810, 1080), (820, 1106), (834, 1194), (1024, 1366), (1024, 768),
         (1133, 744), (1180, 710), (1194, 834), (1366, 1024), (1376, 1032), (1440, 900)]


def check_layout(page, kind):
    page.goto(starter + "?example=" + kind)
    find = page.locator
    find("#ganttTab").tap()
    tools = find("#schedule .timeTools")
    for width, height in sizes:
        page.set_viewport_size({"width": width, "height": height})
        # Let matchMedia and the virtualized date axis settle after rotation.
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")
        assert tools.evaluate("""e=>{
            const box=e.getBoundingClientRect()
            const controls=[...e.querySelectorAll("select,button")].filter(c=>c.offsetWidth)
            return e.scrollWidth<=e.clientWidth && box.height<=55 && controls.every(c=>{
                const r=c.getBoundingClientRect()
                return r.height>=44 && r.width>=44 && r.left>=box.left-1 && r.right<=box.right+1
            })
        }"""), (kind, width, "toolbar")
        assert find("#chart").evaluate("""chart=>{
            const scale=chart.querySelector("#scale").getBoundingClientRect()
            const lane=chart.querySelector(".job .track").getBoundingClientRect()
            return chart.scrollWidth<=chart.clientWidth+1 && Math.abs(lane.left-scale.left)<1 &&
                Math.abs(lane.width-scale.width)<1 && scale.width>=innerWidth*.42 &&
                [...chart.querySelectorAll(".lead button")].every(el=>el.scrollWidth<=el.clientWidth+1)
        }"""), (kind, width, "dates or names")
        assert find("#weeks b:visible").count() >= 7, (kind, width, "date ticks")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        if kind == "role":
            assert tools.locator("#weekStart").is_visible()
    print("PASS", kind, "one toolbar row, names, dates and bars at", len(sizes), "touch sizes")


def rotate_with_filters(page):
    page.set_viewport_size({"width": 507, "height": 1024})
    find = page.locator
    find("#viewOptions").tap()
    sheet = find(".scheduleSheet")
    assert sheet.locator(".timeOptions").is_visible()
    status = page.get_by_label("Filter by status", exact=True)
    status.select_option(label="Done")
    page.set_viewport_size({"width": 1180, "height": 820})
    sheet.wait_for(state="hidden")
    assert find(".timeTools>.timeOptions").is_visible()
    find("#viewOptions").tap()
    assert status.input_value() == "Done"
    assert sheet.locator("select:visible").evaluate_all("items=>items.every(e=>e.offsetHeight>=44)")
    sheet.locator(".taskFilters button").tap()
    sheet.locator(".sheetTitle button").tap()
    page.get_by_label("Timeline scale", exact=True).select_option(label="Days")
    assert find("#chart").evaluate("e=>e.scrollWidth>e.clientWidth")
    page.set_viewport_size({"width": 507, "height": 1024})
    find("#viewOptions").tap()
    assert sheet.get_by_label("Timeline scale", exact=True).input_value() == "day"
    sheet.locator(".sheetTitle button").tap()
    print("PASS filter and zoom state across rotation")


def narrow_week(page):
    page.set_viewport_size({"width": 375, "height": 812})
    find = page.locator
    picker = find("#weekStart")
    before = picker.input_value()
    find("#nextWeek").tap()
    assert picker.input_value() != before
    page.get_by_label("Previous week", exact=True).tap()
    picker.select_option("date")
    assert find("#panel").is_visible() and picker.input_value() == before
    find("#closeDetails").tap()
    find("#overviewTab").tap()
    assert find("header #weekStart").input_value() == before
    find("#ganttTab").tap()
    assert find(".timeTools #weekStart").input_value() == before
    print("PASS compact week picker, calendar jump and tab return")


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page(has_touch=True, is_mobile=True)
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    check_layout(page, "project")
    rotate_with_filters(page)
    check_layout(page, "campaign")
    check_layout(page, "role")
    narrow_week(page)
    assert not errors, errors
    browser.close()
