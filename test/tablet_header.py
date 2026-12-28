"""Shared touch checks for the hosted editor and the reviewed company portal."""


def check_tablet_header(page, *, editor):
    page.locator("#ganttTab").tap()
    # Completed sections can start folded. Measure a visible first task.
    page.locator("#viewOptions").tap()
    expand = page.locator("#expandAll")
    if expand.is_visible() and expand.is_enabled():
        expand.tap()
    page.locator(".sheetTitle button").tap()
    page.locator("#rows .job").first.wait_for()
    progress = page.locator("#scheduleProgress")
    assert progress.count() == 1
    initial = progress.text_content()
    for width, height in [(744, 1133), (1133, 744), (820, 1180), (1180, 820), (1024, 1366), (1366, 1024)]:
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")
        assert page.locator("#period").is_hidden()
        assert page.locator("#addTask").is_visible() == editor
        assert page.locator(".timeTools>#scheduleProgress").is_visible()
        assert progress.text_content() == initial
        assert page.evaluate("""() => {
            const rect = selector => document.querySelector(selector).getBoundingClientRect()
            const top = rect("header"), tabs = rect("#workspaceTabs"), row = rect(".timeTools")
            const controls = [...document.querySelectorAll(".timeTools :is(button,select), #scheduleProgress")]
                .filter(el => el.offsetWidth)
            const fits = controls.every(el => {
                const b = el.getBoundingClientRect()
                return b.top >= row.top - 1 && b.bottom <= row.bottom + 1 &&
                    b.left >= row.left - 1 && b.right <= row.right + 1 &&
                    (el.id === "scheduleProgress" || (b.width >= 44 && b.height >= 44))
            })
            return fits && tabs.top - top.top === 44 && tabs.height === 44 && row.height === 44 &&
                row.top === tabs.bottom && rect("#chart .axis").top === row.bottom &&
                rect("#rows .job").top - top.top <= 220 && document.documentElement.scrollWidth <= innerWidth + 1
        }"""), (width, height, editor)
    page.locator("#viewOptions").tap()
    assert page.get_by_label("Search sections or tasks").is_visible()
    page.locator(".sheetTitle button").tap()
    print("PASS three-row touch Gantt in portrait and landscape", "editor" if editor else "viewer")
