"""Browser regression for the member sidebar in all three bundled examples."""
from pathlib import Path
from playwright.sync_api import sync_playwright

from browser import launch_chrome

url = (Path(__file__).resolve().parents[1] / "index.html").as_uri()


def team_layout(page):
    """Track header controls, columns and scroll position under the drawer."""
    return page.evaluate("""() => {
        const team = document.querySelector("#team");
        const nodes = document.querySelectorAll(
            "#exampleNav, #exampleNav a, header, #period, #weekPicker, #workspaceTabs, " +
            "#team, #team .directoryTable tr, #team .directoryTable :is(td,th)"
        );
        return [team.scrollTop, ...Array.from(nodes, node => {
            const {x,y,width,height} = node.getBoundingClientRect();
            return [x,y,width,height];
        })];
    }""")


def check_panel(page, width):
    panel = page.locator("#panel.memberDrawer[open]")
    box = panel.bounding_box()
    assert box and box["height"] == 780 and abs(box["x"] + box["width"] - width) < 1, box
    assert panel.evaluate("e => e.scrollWidth <= e.clientWidth"), width
    if width <= 680:
        assert box["width"] == width and panel.evaluate("e => e.matches(':modal')")
    else:
        team = page.locator("#team")
        for element in (team, page.locator("header")):
            rect = element.bounding_box()
            assert rect["x"] < box["x"] < rect["x"] + rect["width"], (width, rect)
            assert element.evaluate("e => e.scrollWidth <= e.clientWidth"), width
        assert 350 <= box["width"] <= 440
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def check_plan(page, kind):
    page.goto(url + "?example=" + kind)
    find = page.locator
    panel = find("#panel")
    agents = find('#team [data-type="agent"] button.memberHeading')
    first = agents.first
    name = first.locator(".memberName").text_content()
    find("#overview").get_by_role("button", name=name).first.click()
    assert find("#detail-title").inner_text() == name
    assert panel.locator(".memberFacts").get_by_text("Supervisor").is_visible()
    if kind == "role":
        assert panel.locator(".memberWeek").inner_text() == find("#weekStart option:checked").inner_text()
    check_panel(page, 1280)
    agents.nth(1).click()
    assert find("#detail-title").inner_text() == agents.nth(1).locator(".memberName").inner_text()
    assert find("#team [aria-current]").count() == 1
    page.keyboard.press("Escape")
    page.wait_for_function("document.activeElement.matches('button.memberHeading')")
    page.get_by_label("Filter by team type").select_option("Agent")
    first.press("Enter")
    for width in (1024, 768, 681, 680, 390, 320):
        page.set_viewport_size({"width": width, "height": 780})
        page.wait_for_function("document.querySelector('#panel').matches(':modal') === (innerWidth<=680)")
        check_panel(page, width)
        assert panel.get_by_role("button", name="Previous member").is_disabled()
    panel.get_by_role("button", name="Next member").tap()
    panel.get_by_role("button", name="Previous member").tap()
    assert find("#detail-title").inner_text() == name
    task = panel.locator(".memberTask").first
    title = task.locator("span").inner_text()
    task.tap()
    check_panel(page, 320)
    assert panel.get_by_label("Work item name").input_value() == title
    panel.get_by_role("button", name="Back to member").tap()
    assert task.evaluate("e => document.activeElement === e")
    assert find("#detail-title").inner_text() == name
    panel.get_by_role("button", name="Edit profile").tap()
    check_panel(page, 320)
    panel.get_by_role("button", name="Back to member").tap()
    panel.get_by_role("button", name="View assigned work").tap()
    assert panel.is_hidden() and find("#listTab").get_attribute("aria-pressed") == "true"
    assert page.get_by_label("Filter by assignee").input_value() == name
    find("#teamTab").tap()
    assert page.get_by_label("Filter by team type").input_value() == "Agent"
    first.tap()
    page.set_viewport_size({"width": 1280, "height": 780})
    page.wait_for_function("!document.querySelector('#panel').matches(':modal')")
    layout = team_layout(page)
    panel.locator(".memberTask").first.click()
    assert panel.evaluate("e => e.matches(':modal')")
    assert team_layout(page) == layout
    panel.get_by_role("button", name="Back to member").click()
    assert not panel.evaluate("e => e.matches(':modal')")
    find("#overviewTab").click()
    assert panel.is_hidden()
    print("PASS", kind, "overview, filters, keyboard, switching, resize, touch, task and back")


def check_gantt_return(page, kind):
    """Opening a profile must preserve the team layout and selected schedule."""
    page.goto(url + "?example=" + kind)
    find = page.locator
    for width, height in ((820,1180), (1180,820), (688,790), (681,980), (507,1024)):
        page.set_viewport_size({"width": width, "height": height})
        find("#ganttTab").tap()
        toolbar = find("#schedule .timeTools")
        chart = find("#chart")
        before = (toolbar.bounding_box(), chart.bounding_box())
        if kind == "role":
            week = find("#weekStart").input_value()
        find("#teamTab").tap()
        rows = find("button.memberHeading")
        layout = team_layout(page)
        rows.first.tap()
        assert find("#panel.memberDrawer").is_visible()
        assert team_layout(page) == layout, (kind, width, "roster moved on open")
        if width > 680:
            # The center of a full-width row can be covered on a narrow tablet.
            rows.nth(1).tap(position={"x": 20, "y": 16})
            assert find("#detail-title").inner_text() == rows.nth(1).locator(".memberName").inner_text()
            assert team_layout(page) == layout, (kind, width, "roster moved on switch")
        find("#closeDetails").tap()
        page.wait_for_function("document.activeElement.matches('button.memberHeading')")
        assert team_layout(page) == layout, (kind, width, "roster moved on close")
        rows.first.tap()
        if kind == "role":
            assert find("header #weekStart").input_value() == week
        if width <= 680:
            find("#closeDetails").tap()
        find("#ganttTab").tap()
        assert find("#panel").is_hidden()
        assert (toolbar.bounding_box(), chart.bounding_box()) == before, (kind, width)
        assert toolbar.evaluate("e => e.scrollWidth <= e.clientWidth+1")
        if kind == "role":
            assert toolbar.locator("#weekStart").input_value() == week
        find("#viewOptions").tap()
        assert find(".scheduleSheet .taskFilters").is_visible()
        find(".sheetTitle button").tap()
        find(".job:visible .name").first.tap()
        assert find("#panel.taskDrawer:not(.memberDrawer)").is_visible()
        assert not find("#panel .memberBack").count()
        find("#closeDetails").tap()
    page.set_viewport_size({"width": 1280, "height": 780})
    print("PASS", kind, "Gantt geometry, filters and task panel after Team on tablet and split screen")


def check_access(page):
    page.goto(url + "?example=project")
    find = page.locator
    panel = find("#panel")
    find("#teamTab").click()
    row = find('#team [data-type="human"] button.memberHeading').first
    row.click()
    panel.get_by_role("button", name="Edit profile").click()
    field = panel.get_by_label("Name", exact=True)
    field.fill("Alex, Rivera")
    panel.locator(".saveEdit").click()
    assert panel.locator(".editInfo.warning").is_visible()
    field.fill("Alex Smith")
    panel.locator(".saveEdit").click()
    page.wait_for_function("document.activeElement.textContent.includes('Alex Smith') && document.activeElement.matches('.memberHeading')")
    page.set_viewport_size({"width": 320, "height": 780})
    row.tap()
    labels = panel.locator(".viewAction span")
    assert labels.all_inner_texts() == ["Edit profile", "Permissions"]
    assert labels.evaluate_all("items => items.every(e => e.offsetWidth > 50 && getComputedStyle(e).clipPath === 'none')")
    panel.get_by_role("button", name="Permissions").tap()
    check_panel(page, 320)
    for label in ("Board", "Calendar"):
        assert panel.get_by_label(label, exact=True).input_value() == "hidden"
    for label in ("Gantt", "Tasks"):
        panel.get_by_label(label, exact=True).select_option("hidden")
    panel.locator(".saveEdit").click()
    find("#accessSettings").click()
    panel.get_by_label("Preview as Alex Smith").click()
    row.click()
    assert panel.get_by_text("View only", exact=True).is_visible()
    assert not panel.locator(".memberWork, .viewAction").count()
    assert not find("#team .memberLoad").count()
    page.keyboard.press("Escape")
    print("PASS invalid name, saved rename, focus restoration and restricted team preview")


def check_visibility(page):
    page.goto(url + "?example=project")
    panel = page.locator("#panel")
    def open_permissions():
        page.locator("#teamTab").tap()
        member = page.locator('#team [data-type="human"] button.memberHeading').first
        member.tap()
        panel.get_by_role("button", name="Permissions", exact=True).tap()

    def choose(label):
        panel.get_by_role("button", name=label, exact=True).tap()

    def levels():
        return panel.locator(".accessRow select").evaluate_all("menus=>menus.map(m=>m.value)")

    open_permissions()
    check_panel(page, 320)
    role = panel.get_by_label("Project role")
    role.select_option("owner")
    assert set(levels()) == {"edit"}
    assert not panel.get_by_role("button", name="Hide all").is_visible()
    role.select_option("contributor")
    before = levels()
    assert "edit" in before
    panel.get_by_label("Tasks", exact=True).select_option("hidden")
    choose("Show all")
    assert panel.get_by_label("Tasks", exact=True).input_value() == "view"
    assert panel.get_by_label("Gantt", exact=True).input_value() == "edit"
    choose("Hide all")
    assert set(levels()) == {"hidden"}
    choose("Show all")
    assert set(levels()) == {"view"}
    choose("Cancel")
    open_permissions()
    assert role.input_value() == "viewer"
    choose("Hide all")
    panel.get_by_label("Tasks", exact=True).select_option("view")
    choose("Save profile")
    page.reload()
    page.locator("#accessSettings").tap()
    panel.get_by_label("Preview as Alex Smith").tap()
    assert page.locator("#workspaceTabs button:visible").all_text_contents() == ["Tasks"]
    page.get_by_role("button", name="Exit preview").tap()
    page.locator("#accessSettings").tap()
    choose("Customize tabs")
    choose("Add tab")
    panel.get_by_label("Tab name", exact=True).last.fill("New private list")
    choose("Save tabs")
    open_permissions()
    assert panel.get_by_label("New private list", exact=True).input_value() == "hidden"
    assert levels().count("view") == 1
    panel.get_by_label("Team", exact=True).select_option("view")
    choose("Save profile")
    page.locator("#accessSettings").tap()
    panel.get_by_label("Preview as Alex Smith").tap()
    assert page.locator("#workspaceTabs button:visible").all_text_contents() == ["Team", "Tasks"]
    print("PASS bulk changes, owner lock, edit preservation, cancel, reload and one or more tabs")


with sync_playwright() as pw:
    browser = launch_chrome(pw)
    page = browser.new_page(viewport={"width": 1280, "height": 780}, has_touch=True, reduced_motion="reduce")
    page.clock.set_fixed_time("2027-01-13T18:00:00Z")
    page.set_default_timeout(3500)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    for plan_type in ("project", "role", "campaign"):
        check_plan(page, plan_type)
        check_gantt_return(page, plan_type)
    check_access(page)
    check_visibility(page)
    assert not errors, errors
    browser.close()
