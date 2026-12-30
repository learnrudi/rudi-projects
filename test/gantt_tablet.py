"""Gantt regressions for resizing desktop windows and narrow iPad split views."""
from pathlib import Path

from playwright.sync_api import sync_playwright

from browser import launch_chrome

starter = (Path(__file__).resolve().parents[1] / "index.html").as_uri()
sizes = [(320, 740), (375, 812), (459, 910), (460, 910), (507, 1024), (656, 944),
         (680, 980), (681, 980), (744, 1133), (759, 960), (760, 960), (768, 1024),
         (810, 1080), (820, 1106), (834, 1194), (1024, 1366), (1024, 768),
         (1133, 744), (1180, 710), (1194, 834), (1366, 1024), (1376, 1032), (1440, 900)]


def check_counts(page):
    # Read every row, including work hidden by a filter or a collapsed section.
    assert page.locator("#rows .group:visible").evaluate_all("""groups => groups.length && groups.every(group => {
        const states = [...group.querySelectorAll(".job .badge")]
        const done = states.filter(s => s.textContent === "Done").length
        const total = states.length
        const fold = group.querySelector(".fold")
        const count = fold.querySelector(".sectionTotal")
        const expected = done+"/"+total+(innerWidth<=680?"":" done")+(total && total===done?"✓":"")
        const r = count.getBoundingClientRect()
        return fold.querySelectorAll(".sectionTotal").length===1 && count.innerText===expected &&
            fold.getAttribute("aria-description")===done+" of "+total+" tasks complete" &&
            r.width>0 && r.height<22 && r.left>=fold.querySelector(".sectionName").getBoundingClientRect().right &&
            r.right<=fold.querySelector("svg").getBoundingClientRect().left+1 &&
            fold.scrollWidth<=fold.clientWidth+1 && r.right<=innerWidth
    })"""), page.viewport_size


def check_layout(page, kind):
    page.goto(starter + "?example=" + kind)
    find = page.locator
    find("#ganttTab").tap()
    tools = find("#schedule .timeTools")
    for width, height in sizes:
        page.set_viewport_size({"width": width, "height": height})
        # Wait for the chart ResizeObserver as well as the browser viewport on rotation.
        page.wait_for_function("""width => {
            const chart = document.querySelector("#chart")
            return innerWidth === width && chart.style.getPropertyValue("--chart-width") === chart.clientWidth + "px"
        }""", arg=width)
        check_counts(page)
        assert tools.evaluate("""e=>{
            const box=e.getBoundingClientRect()
            const controls=[...e.querySelectorAll("select,button")].filter(c=>c.offsetWidth)
            return e.scrollWidth<=e.clientWidth && box.height<=55 && controls.every(c=>{
                const r=c.getBoundingClientRect()
                return r.height>=44 && r.width>=44 && r.left>=box.left-1 && r.right<=box.right+1
            })
        }"""), (kind, width, "toolbar")
        if width > 680:
            assert find("#period").is_hidden(), (kind, width, "duplicate date")
            assert find("header .identity").evaluate("""el =>
                el.getBoundingClientRect().bottom <= document.querySelector("#workspaceTabs").getBoundingClientRect().top
            """), (kind, width, "title overlaps tabs")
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
    for action in ("collapseAll", "expandAll"):
        find("#viewOptions").tap()
        find("#"+action).tap()
        find(".sheetTitle button").tap()
        if action == "collapseAll":
            for tab in ("listTab", "ganttTab"):
                find("#"+tab).tap()
                for width in (320, 390, 507, 820, 1180, 1376, 340, 1440):
                    page.set_viewport_size({"width": width, "height": 900})
                    if width in (320, 340):
                        # Look for a transient horizontal scrollbar during a split-view resize.
                        assert page.evaluate("""async () => {
                            for (let i=0; i<3; i++) {
                                await new Promise(requestAnimationFrame)
                                if (document.documentElement.scrollWidth>innerWidth+1) return false
                            }
                            return true
                        }"""), (kind, tab, width, "resize overflow")
                    assert not find(".job:visible").count()
                    check_counts(page)
    print("PASS", kind, "toolbar, dates, bars and section counts at", len(sizes), "touch sizes")


def rotate_with_filters(page):
    page.set_viewport_size({"width": 507, "height": 1024})
    find = page.locator
    find("#viewOptions").tap()
    sheet = find(".scheduleSheet")
    assert sheet.locator(".timeOptions").is_visible()
    status = page.get_by_label("Filter by status", exact=True)
    status.select_option(label="Done")
    check_counts(page)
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
    counts = find(".sectionTotal").all_inner_texts()
    find("#nextWeek").tap()
    assert picker.input_value() != before
    check_counts(page)
    assert find(".sectionTotal").all_inner_texts() != counts
    page.get_by_label("Previous week", exact=True).tap()
    picker.select_option("date")
    assert find("#panel").is_visible() and picker.input_value() == before
    find("#closeDetails").tap()
    find("#overviewTab").tap()
    assert find("header #weekStart").input_value() == before
    find("#ganttTab").tap()
    assert find(".timeTools #weekStart").input_value() == before
    print("PASS compact week picker, calendar jump and tab return")


def custom_tablet_range(page):
    page.set_viewport_size({"width": 768, "height": 1024})
    page.goto(starter + "?example=project")
    page.locator("#ganttTab").tap()
    page.get_by_label("Timeline range", exact=True).select_option("custom")
    sheet = page.locator(".scheduleSheet")
    sheet.wait_for()
    start = sheet.get_by_label("Range start")
    finish = sheet.get_by_label("Range finish")
    start.fill("2027-01-03")
    finish.fill("2027-01-01")
    sheet.get_by_role("button", name="Apply range").tap()
    assert not finish.evaluate("field => field.validity.valid")
    finish.fill("2027-02-28")
    sheet.get_by_role("button", name="Apply range").tap()
    sheet.locator(".sheetTitle button").tap()
    for width, height in [(768, 1024), (1024, 768), (507, 1024), (768, 1024)]:
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")
        assert page.locator("#chart").get_attribute("data-range-start") == "2027-01-03"
        assert page.locator("#chart").get_attribute("data-range-end") == "2027-02-28"
        assert page.locator(".timeTools").evaluate("el=>el.offsetHeight<=54 && el.scrollWidth<=el.clientWidth+1")
        assert page.locator("#scheduleProgress").count() == 1
        assert page.locator(".timeTools>#scheduleProgress").is_visible() == (width > 680)
        page.locator("#viewOptions").tap()
        assert start.is_visible() and finish.is_visible()
        sheet.locator(".sheetTitle button").tap()
    page.locator("#listTab").tap()
    assert not page.locator("#scheduleProgress").is_visible()
    page.locator("#ganttTab").tap()
    assert page.locator(".timeTools>#scheduleProgress").is_visible()
    print("PASS custom dates, validation and progress across tablet rotation and split view")


def wider_text(page):
    """Fallback fonts and other systems draw wider labels. The tablet toolbar stays on one line."""
    page.goto(starter + "?example=project")
    page.locator("#ganttTab").tap()
    # All dates has no previous or next interval. Measure the arrows on an actual month.
    page.get_by_label("Timeline range").select_option("1")
    style = page.add_style_tag(content=".timeTools :is(button,select,strong) {letter-spacing:.6px}")
    for width in (760, 768, 820):
        page.set_viewport_size({"width": width, "height": 1024})
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")
        size = page.locator("#schedule .timeTools").evaluate("""e=>{
            // The date label may use two lines, as on phones, but its text is never cut off.
            const dates=e.querySelector(".periodNav strong"),box=e.getBoundingClientRect(),label=dates.getBoundingClientRect()
            const whole=dates.scrollWidth<=dates.clientWidth && label.top>=box.top && label.bottom<=box.bottom
            return {height:e.offsetHeight,fits:e.scrollWidth<=e.clientWidth,whole,
                steps:[...e.querySelectorAll(".periodNav .step")].every(b=>b.offsetWidth>=44)}
        }""")
        assert size["height"] <= 55 and size["fits"] and size["whole"] and size["steps"], (width, size)
    style.evaluate("e=>e.remove()")
    print("PASS single-line tablet toolbar with wider text")


def desktop_toolbar(browser):
    page = browser.new_page(viewport=dict(width=1600, height=900))
    page.set_default_timeout(4000)
    page.goto(starter + "?example=project")
    page.locator("#ganttTab").click()
    options = page.locator("#viewOptions")
    status = page.get_by_label("Filter by status", exact=True)
    status.select_option(label="Done")
    sheet = page.get_by_role("dialog", name="View options")
    for width in (1461, 1460, 1440, 1280, 1240, 1100, 1024, 960, 930, 768, 681, 680, 390, 320, 1280, 1600):
        page.set_viewport_size(dict(width=width, height=850))
        compact = width <= 1460
        options.wait_for(state="visible" if compact else "hidden")
        # View options stays visible across 680px as the timeline controls move.
        page.locator(".timeTools>.timeOptions").wait_for(state="visible" if width > 680 else "detached")
        assert status.is_visible() != compact
        assert page.locator("#scheduleProgress").count() == 1
        assert page.locator(".timeTools").evaluate("""bar=>{
            const box=bar.getBoundingClientRect()
            const controls=[...bar.querySelectorAll("button,select,input")].filter(el=>el.offsetWidth)
            return box.height<=55 && bar.scrollWidth<=bar.clientWidth && controls.every(el=>{
                const r=el.getBoundingClientRect()
                return Math.abs(r.top+r.height/2-box.top-box.height/2)<1
            })
        }"""), width
        if compact:
            options.click()
            assert sheet.evaluate("s=>s.scrollWidth<=s.clientWidth")
        assert status.input_value() == "Done"
        search = page.get_by_label("Search sections or tasks")
        assert search.is_visible()
        if compact and width > 680:
            assert search.bounding_box()["y"] == page.locator("#filter").bounding_box()["y"]
        if compact:
            page.keyboard.press("Escape")
    page.locator(".taskFilters button").click()
    page.set_viewport_size(dict(width=1024, height=800))
    options.wait_for()
    page.get_by_label("Timeline range").select_option("custom")
    assert sheet.get_by_label("Range start").is_visible()
    page.set_viewport_size(dict(width=1600, height=900))
    sheet.wait_for(state="hidden")
    assert page.get_by_label("Range start").is_visible()
    page.close()
    print("PASS one desktop action row, preserved filters and custom dates across resizing")


with sync_playwright() as pw:
    browser = launch_chrome(pw)
    desktop_toolbar(browser)
    page = browser.new_page(has_touch=True, is_mobile=True)
    page.clock.set_fixed_time("2027-01-13T18:00:00Z")
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    check_layout(page, "project")
    rotate_with_filters(page)
    check_layout(page, "campaign")
    check_layout(page, "role")
    narrow_week(page)
    custom_tablet_range(page)
    wider_text(page)
    assert not errors, errors
    browser.close()
