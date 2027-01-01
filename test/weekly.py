"""Exercise weekly role navigation, repeat scheduling, carryover and explicit reviews offline."""
from pathlib import Path

from playwright.sync_api import sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
with sync_playwright() as pw:
    browser = launch_chrome(pw)
    page = browser.new_page(viewport={"width": 1280, "height": 844}, reduced_motion="reduce")
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: errors.append(r.url) if r.url.startswith("http") else None)
    find = page.locator
    # The operation example has tasks and deliverables in the week of January 11.
    page.clock.set_fixed_time("2027-01-13T12:00:00")
    page.goto((root / "index.html").as_uri() + "?example=role")
    picker = find("#weekStart")
    assert picker.input_value() == "2027-01-11"
    assert picker.locator("option:checked").inner_text().count("2027") == 1

    def field(name):
        if name in ("Responsibility", "Status", "Review outcome", "Repeat"):
            return find("#panel").get_by_role("combobox", name=name, exact=True)
        return find("#panel").get_by_label(name, exact=True)

    def save():
        find("#panel .saveEdit").click()
        assert not find("#panel").is_visible(), find("#panel .editInfo").inner_text()

    find("#listTab").click()
    find("#addTask").click()
    field("Work item name").fill("Check exceptions")
    field("Responsibility").select_option(label="Resolve exceptions")
    field("Repeat").select_option("weekdays")
    save()
    for week in ["2027-01-25", "2027-02-01", "2027-02-08", "2027-02-15"]:
        picker.select_option(week)
        assert find(".job").filter(has_text="Check exceptions").count() == 5
        assert find(".job").filter(has_text="Sort morning messages").count() == 5
        assert find(".job").filter(has_text="Find the order for T-44").count() == 1
    picker.select_option("2027-02-01")
    find("#deliverablesTab").click()
    assert find(".recordLine").filter(has_text="Weekly inbox handoff").count() == 1
    find("#records").get_by_role("button", name="Add deliverable", exact=True).click()
    field("Name").fill("Exception summary")
    field("Repeat").select_option("weekly")
    save()
    page.get_by_role("button", name="Next week").click()
    assert find(".recordLine").filter(has_text="Exception summary").count() == 1
    page.get_by_role("button", name="Previous week").click()
    find("#analyticsTab").click()
    assert find(".errorRate").inner_text() == "—"
    find(".activeWork").get_by_text("Find the order for T-44", exact=True).click()
    page.locator(".taskDetails > summary").click()
    field("Status").select_option("Done")
    field("Completed on").fill("2027-02-01")
    field("Review outcome").select_option("error")
    save()
    assert find(".errorRate").inner_text() == "100%"
    grouping = page.get_by_role("combobox", name="Group work by")
    grouping.select_option("Responsibility")
    assert "Resolve exceptions" in find(".contributions tbody").inner_text()
    grouping.select_option("People and AI teammates")
    assert "Person" in find(".contributions tbody").inner_text()
    grouping.select_option("Assignee")
    assert find(".dayBar b").first.inner_text() == "1"
    find(".reviewList summary").click()
    find(".reviewList .activityRow").first.click()
    page.locator(".taskDetails > summary").click()
    field("Review outcome").select_option("correct")
    save()
    assert find(".errorRate").inner_text() == "0%"
    picker.select_option("2027-01-11")
    assert "Find the order for T-44" in find(".activeWork").inner_text()
    page.reload()
    picker.select_option("2027-02-01")
    find("#analyticsTab").click()
    assert find(".errorRate").inner_text() == "0%"
    picker.select_option("")
    assert "Completed by week" in find("#records").inner_text()
    assert sum(int(n) for n in find(".dayBar b").all_inner_texts()) == 5
    for width in [1320, 960, 768, 390, 320]:
        page.set_viewport_size({"width": width, "height": 820})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert find("#records").evaluate("el=>el.scrollWidth<=el.clientWidth")

    # Follow local Mondays even if the role remains open overnight.
    timed = browser.new_page(timezone_id="UTC", reduced_motion="reduce")
    timed.on("pageerror", lambda e: errors.append(str(e)))
    timed.clock.install(time="2027-01-31T23:59:40Z")
    timed.goto((root / "index.html").as_uri() + "?example=role")
    start = timed.locator("#weekStart")
    assert start.input_value() == "2027-01-25"
    timed.clock.fast_forward(25000)
    assert start.input_value() == "2027-02-01"
    start.select_option("2027-01-11")
    timed.clock.fast_forward(604800000)
    assert start.input_value() == "2027-01-11"
    timed.close()
    # A role open on the last Sunday of its initial schedule crosses into April.
    spring = browser.new_page(timezone_id="UTC", reduced_motion="reduce")
    spring.set_default_timeout(4500)
    spring.on("pageerror", lambda e: errors.append(str(e)))
    spring.clock.install(time="2027-04-04T23:59:40Z")
    spring.goto((root / "index.html").as_uri() + "?example=role")
    lookup = spring.locator
    weeks = lookup("#weekStart")
    assert weeks.input_value() == "2027-03-29"
    lookup("#listTab").click()
    assert lookup(".job").filter(has_text="Sort morning messages").count() == 5
    spring.clock.fast_forward(25000)
    assert weeks.input_value() == "2027-04-05"
    assert lookup(".job").filter(has_text="Sort morning messages").count() == 5
    lookup("#ganttTab").click()
    assert "Apr 5" in lookup("#period").inner_text()
    lookup('.job[data-task="triage-0-on-2027-04-05"]').click()
    dialog = lookup("#panel")
    dialog.locator(".taskDetails > summary").click()
    dialog.get_by_role("combobox", name="Status", exact=True).select_option("Done")
    dialog.get_by_role("combobox", name="Review outcome").select_option("error")
    dialog.get_by_label("Notes", exact=True).fill("Recorded in April")
    lookup("#panel .saveEdit").click()
    lookup("#deliverablesTab").click()
    lookup(".recordLine").filter(has_text="Weekly inbox handoff").locator("button").first.click()
    dialog.get_by_role("combobox", name="Status", exact=True).select_option("Accepted")
    lookup("#panel .saveEdit").click()
    lookup("#nextWeek").click()
    assert weeks.input_value() == "2027-04-12"
    handoff = lookup(".deliveryTable tr").filter(has_text="Weekly inbox handoff").locator("select")
    assert handoff.input_value() == "Planned"
    handoff.select_option("In review")
    assert handoff.input_value() == "In review"
    spring.reload()
    assert weeks.input_value() == "2027-04-05"
    lookup("#analyticsTab").click()
    assert lookup(".errorRate").inner_text() == "100%"
    lookup("#deliverablesTab").click()
    assert handoff.input_value() == "Accepted"
    lookup("#nextWeek").click()
    assert handoff.input_value() == "In review"
    lookup("#nextWeek").click()
    assert handoff.count() == 2
    carried = lookup(".deliveryTable tr").filter(has_text="Weekly inbox handoff").filter(has_text="Carried over")
    assert carried.locator("select").input_value() == "In review"
    assert sorted(handoff.evaluate_all("els=>els.map(el=>el.value)")) == ["In review", "Planned"]
    spring.get_by_role("button",name="Go to date").click()
    dialog.get_by_label("Date", exact=True).fill("2030-01-10")
    lookup("#panel .saveEdit").click()
    assert weeks.input_value() == "2030-01-07"
    lookup("#listTab").click()
    lookup('.job[data-task="triage-0-on-2030-01-07"] .name').click()
    dialog.locator(".taskDetails > summary").click()
    dialog.get_by_role("combobox", name="Status", exact=True).select_option("Done")
    lookup("#panel .saveEdit").click()
    weeks.select_option("")
    lookup("#analyticsTab").click()
    assert lookup(".dayBar b").count() <= 14
    assert sum(int(n) for n in lookup(".dayBar b").all_inner_texts()) == 6
    spring.set_viewport_size({"width": 320, "height": 820})
    assert spring.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert lookup("#records").evaluate("el=>el.scrollWidth<=el.clientWidth")
    spring.set_viewport_size({"width": 1280, "height": 844})
    spring.get_by_role("button",name="Go to date").click()
    dialog.get_by_label("Date", exact=True).fill("2030-01-10")
    lookup("#panel .saveEdit").click()
    lookup("#nextWeek").click()
    assert weeks.input_value() == "2030-01-14"
    spring.get_by_role("button",name="Go to date").click()
    dialog.get_by_label("Date", exact=True).fill("2027-01-11")
    lookup("#panel .saveEdit").click()
    lookup("#analyticsTab").click()
    assert lookup(".errorRate").inner_text() == "0%"
    assert "Find the order for T-44" in lookup(".activeWork").inner_text()
    spring.close()
    assert not errors, errors
    print("PASS weekly sections, tasks, deliverables, completion dates, review corrections, history, reload and mobile")
    browser.close()
