"""Native menu geometry across touch and desktop layouts in the packaged app."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from browser import launch_chrome


def check_controls(page, tab, target, visible):
    controls = page.locator("select:visible").evaluate_all("""els => els
        .filter(el => getComputedStyle(el).opacity !== '0')
        .map(el => {
            const css = getComputedStyle(el)
            const height = el.getBoundingClientRect().height
            return [el.id || el.getAttribute('aria-label'), height,
                height - parseFloat(css.borderTopWidth) - parseFloat(css.borderBottomWidth),
                css.backgroundImage.includes("gradient"),
                !!el.closest(".timeTools,#team .directoryTools,#team .directoryStatus,.deliveryChoices,.libraryChoices") && !el.closest("dialog"), parseFloat(css.fontSize)]
        })""")
    assert controls, tab
    for name, hit, box, arrow, inline, font in controls:
        expected = visible
        if inline:
            expected = 32 if target == 44 else 28
            assert font == (13 if target == 44 else 12)
        assert (hit, box, arrow) == (target, expected, True), (tab, name, hit, box, arrow)


def exercise(browser, width, height, touch, visible):
    page = browser.new_page(viewport=dict(width=width, height=height), is_mobile=touch,
                            has_touch=touch, reduced_motion="reduce")
    page.set_default_timeout(5000)
    page.goto((Path(__file__).resolve().parents[1] / "index.html").as_uri() + "?example=project")
    target = 44 if touch else 32
    for tab in ("team", "library", "deliverables", "analytics", "gantt"):
        page.locator("#" + tab + "Tab").click()
        if tab == "gantt" and width > 680:
            check_controls(page, tab, target, visible)
            assert page.get_by_label("Timeline range").evaluate("""el=>{
                const r=el.getBoundingClientRect()
                return [r.top+1,r.bottom-1].every(y=>document.elementFromPoint(r.left+r.width/2,y)===el)
            }""")
        for panel in ("#viewOptions", ".libraryFilterToggle"):
            if page.locator(panel).is_visible():
                page.locator(panel).click()
        check_controls(page, tab, target, visible)
        if tab == "team":
            picker = page.locator(".directoryTools select:visible").first
            assert picker.evaluate("""el => {
                const r = el.getBoundingClientRect()
                return [r.top + 1, r.bottom - 1].every(y =>
                    document.elementFromPoint(r.left + r.width / 2, y) === el)
            }"""), width
            picker.select_option(index=1)
            assert picker.evaluate("el=>el.selectedIndex") == 1
            picker.select_option(index=0)
    if page.locator(".scheduleSheet").is_visible():
        page.keyboard.press("Escape")
    page.locator("#addTask").click()
    check_controls(page, "editor", target, visible)
    page.close()


with sync_playwright() as pw:
    browser = launch_chrome(pw)
    for size in [(320, 730, True, 34), (390, 844, True, 34), (768, 1024, True, 36),
                 (1180, 820, True, 36), (1366, 900, False, 32), (1600, 900, False, 32)]:
        exercise(browser, *size)
    browser.close()
