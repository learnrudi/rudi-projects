"""Exercise linked project schedules in Chrome using disposable plans and the loopback server."""
from datetime import date, timedelta
import json
import re
from os import environ
from pathlib import Path
from subprocess import PIPE, Popen, check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
today = date.today()
ids = ["permits", "dock", "launch"]


def shot(page, name):
    if environ.get("PORTFOLIO_SCREENSHOTS"):
        page.screenshot(path=root / "output/playwright/portfolio" / (name + ".png"), animations="disabled")


def cli(command, project, **args):
    data = {"id": project, **args}
    if command != "create" and command != "read":
        data["revision"] = cli("read", project)["revision"]
    return json.loads(check_output(["node", "scripts/projects.mjs", command, json.dumps(data), "--dir", str(folder)],
                                   cwd=root, text=True))


def task(project, name, start, **fields):
    day = (today + timedelta(days=start)).isoformat()
    plan = cli("task", project, task=dict(name=name, start=day, end=day, **fields))["plan"]
    return next(item["id"] for item in plan["tasks"] if item["name"] == name)


def link(project, task_id, source, requirement):
    cli("prerequisite", project, taskId=task_id, prerequisite={"project": source, "task": requirement})


def plans():
    start = (today - timedelta(days=5)).strftime("%Y-%m")
    for key, name in zip(ids, ["City Permits", "Dock Repair", "Harbor Opening"]):
        cli("create", key, name=name, type="project", month=start)
    grant = task("permits", "Permit granted", 1, kind="decision", group="Approvals")
    task("permits", "Site visit", 0, group="Approvals")
    build = task("dock", "Repair the dock", 2, group="Construction")
    test = task("dock", "Test the lights", 0, group="Construction")
    task("dock", "Order timber", 1, group="Materials")
    opening = task("launch", "Open the harbor", 5, kind="decision", group="Opening")
    link("dock", build, "permits", grant)
    link("dock", test, "permits", grant)
    link("launch", opening, "dock", build)
    link("launch", opening, "dock", test)
    return grant


def refresh(page):
    with page.expect_response(lambda r: r.request.headers.get("accept") == "application/json") as event:
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    return event.value


def check_same_day(page):
    # Two prerequisites for one task. Only the decision needs the pending label.
    decision = task("permits", "Authorize pickup", 0, kind="decision", group="Approvals")
    pack = task("permits", "Pack supplies", 0, group="Approvals")
    collect = task("launch", "Collect materials", 0, group="Opening")
    for source in (decision, pack):
        link("launch", collect, "permits", source)
    assert refresh(page).ok
    progress = page.locator("#progress")
    expect(progress).to_contain_text("2 open same-day handoffs")
    pending = page.locator(".job", has_text="Collect materials")
    expect(pending.locator(".portfolioHold")).to_contain_text("Pending decision")
    expect(pending.locator("button.name")).to_have_accessible_name(re.compile("Pending decision"))
    shot(page, "same-day-rows")
    page.locator(".job", has_text="Authorize pickup").locator("button.name").click()
    drawer = page.locator("#panel")
    expect(drawer).to_contain_text("Authorize pickup before Collect materials")
    page.keyboard.press("Escape")
    page.get_by_label("Filter by project").select_option(label="Harbor Opening")
    page.get_by_label("Timeline scale").select_option("month")
    expect(progress).to_contain_text("2 open same-day handoffs")
    pending.locator("button.name").click()
    expect(drawer.locator(".handoffState")).to_have_count(2)
    expect(drawer.get_by_text("Same day · Pending decision")).to_have_count(1)
    expect(drawer).to_contain_text("Authorize pickup before Collect materials")
    expect(drawer).to_contain_text("Pack supplies before Collect materials")
    expect(drawer.locator(".dateConflict")).to_have_count(0)
    shot(page, "same-day-details")
    page.set_viewport_size({"width": 375, "height": 812})
    expect(drawer.get_by_role("link", name="Open Authorize pickup in City Permits")).to_be_visible()
    assert drawer.evaluate("e => e.scrollWidth <= e.clientWidth + 1")
    shot(page, "same-day-phone")
    page.keyboard.press("Escape")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    page.set_viewport_size({"width": 1360, "height": 850})
    page.get_by_role("button", name="Clear", exact=True).click()
    for source, status, count in [(decision, "Done", 1), (pack, "Done", 0), (decision, "Planned", 1)]:
        cli("task", "permits", task={"id": source, "status": status})
        assert refresh(page).ok
        suffix = "" if count == 1 else "s"
        expect(progress).to_contain_text(f"{count} open same-day handoff{suffix}")
        expect(pending.locator(".portfolioHold")).to_have_count(int(count > 0))
        expect(pending.get_by_text("Pending decision", exact=False)).to_have_count(int(status == "Planned"))
        if status == "Done" and count == 1:
            shot(page, "same-day-one")
    print("PASS same-day order, decision, distinct handoffs, completion and reopening")


def check(page, grant):
    def mode(name):
        page.get_by_role("button", name=name, exact=True).click()

    def row(name):
        return page.locator(".job", has=page.locator(".taskTitle", has_text=name))

    expect(row("Construction").locator(".portfolioHold")).to_contain_text("2 on hold")
    mode("All tasks")
    build = row("Repair the dock")
    expect(build.locator(".portfolioHold")).to_contain_text("Waiting City Permits")
    expect(row("Test the lights").locator(".portfolioHold")).to_contain_text("Blocked City Permits")
    expect(row("Permit granted").locator(".portfolioImpact")).to_have_text("Holds up 2 tasks")
    expect(page.locator("#progress")).not_to_contain_text("same-day")
    row("Test the lights").locator("button.name").click()
    expect(page.locator(".dateConflict")).to_have_text("Due after this task starts.")
    page.keyboard.press("Escape")
    # The dialog close event restores row focus asynchronously. Wait for it
    # before using Enter on a different task, even without a screenshot.
    expect(row("Test the lights")).to_be_focused()
    shot(page, "overview")
    row("Permit granted").locator("button.name").press("Enter")
    drawer = page.locator("#panel")
    expect(drawer).to_contain_text("Downstream work (3)")
    expect(drawer.locator(".portfolioEndpoint", has_text="Open the harbor")).to_have_count(1)
    expect(drawer).to_contain_text("Indirect")
    shot(page, "impact")
    page.keyboard.press("Escape")
    menu = page.get_by_label("Filter by dependency")
    menu.select_option(label="Holding up work")
    expect(page.locator(".job:visible")).to_have_count(3)
    menu.select_option(label="Blocked")
    expect(page.locator(".job:visible")).to_have_count(1)
    menu.select_option(label="Waiting")
    expect(page.locator(".job:visible")).to_have_count(2)
    menu.select_option(label="Blocked or waiting")
    expect(page.locator(".job:visible")).to_have_count(3)
    page.get_by_label("Filter by project").select_option(label="Dock Repair")
    expect(page.locator(".job:visible")).to_have_count(2)
    shot(page, "filtered")
    # The permit is outside both the selected project and the narrowed time window.
    page.get_by_label("Timeline range").select_option("custom")
    page.get_by_label("Range start").fill((today + timedelta(days=2)).isoformat())
    page.get_by_label("Range finish").fill((today + timedelta(days=5)).isoformat())
    mode("Apply range")
    expect(build.locator(".portfolioHold")).to_contain_text("City Permits")
    build.locator("button.name").click()
    source = drawer.get_by_role("link", name="Open Permit granted in City Permits")
    expect(source).to_have_attribute("href", re.compile(r"^/plan/[0-9a-f-]{36}#task-" + re.escape(grant) + "$"))
    shot(page, "source")
    source.click()
    expect(page.locator("#panel").get_by_label("Work item name")).to_have_value("Permit granted")
    assert page.url.endswith("#task-" + grant)
    shot(page, "destination")
    page.go_back()
    mode("Milestones")
    expect(row("Permit granted").locator(".portfolioImpact")).to_have_text("Holds up 2 tasks")
    mode("All tasks")
    cli("task", "permits", task={"id": grant, "status": "Done"})
    assert refresh(page).ok
    expect(build.locator(".portfolioHold")).to_have_count(0)
    expect(row("Permit granted").locator(".portfolioImpact")).to_have_count(0)
    cli("task", "permits", task={"id": grant, "status": "Planned"})
    assert refresh(page).ok
    expect(build.locator(".portfolioHold")).to_have_count(1)
    page.set_viewport_size({"width": 390, "height": 844})
    mode("View options")
    menu.select_option(label="Blocked or waiting")
    mode("Done")
    expect(page.locator(".job:visible")).to_have_count(3)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    shot(page, "mobile")
    build.locator("button.name").click()
    expect(source).to_be_visible()
    page.keyboard.press("Escape")
    page.set_viewport_size({"width": 1360, "height": 850})
    mode("Clear")
    # A plan edit can change the fitted portfolio range without changing membership.
    later = (today + timedelta(days=40)).isoformat()
    task("launch", "Follow-up review", 40, group="Opening")
    assert refresh(page).ok
    expect(row("Follow-up review")).to_be_visible()
    # Fit is hidden when the chart already shows the whole schedule at auto scale.
    page.get_by_label("Timeline scale").select_option("month")
    mode("Fit portfolio")
    assert page.locator("#chart").get_attribute("data-range-end") >= later
    check_same_day(page)
    build.locator("button.name").click()
    (folder / "permits.rudi.json").rename(folder / "permits.away")
    assert refresh(page).ok
    expect(drawer).not_to_be_visible()
    mode("All tasks")
    expect(build.locator(".portfolioHold")).to_contain_text("Unavailable")
    assert "City Permits" not in page.content() and grant not in page.content()
    expect(page.locator("#progress")).not_to_contain_text("same-day")
    expect(page.locator(".portfolioHold", has_text="Pending decision")).to_have_count(0)
    build.locator("button.name").click()
    expect(drawer.locator(".portfolioEndpoint a")).to_have_count(1)  # downstream only
    expect(drawer).to_contain_text("cannot be checked")
    shot(page, "unavailable")


with TemporaryDirectory() as directory, sync_playwright() as pw:
    folder = Path(directory)
    grant = plans()
    before = (folder / "dock.rudi.json").read_bytes()
    process = Popen(["node", "scripts/projects.mjs", "portfolio", *ids, "--dir", directory],
                    cwd=root, text=True, stdout=PIPE)
    browser = launch_chrome(pw)
    try:
        url = process.stdout.readline().strip()
        page = browser.new_page(viewport={"width": 1360, "height": 850})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        check(page, grant)
        assert not errors, errors
        assert before == (folder / "dock.rudi.json").read_bytes()
        print("PASS portfolio holds, downstream impact, filtering, exact source, refresh and missing access")
    finally:
        browser.close()
        process.terminate()
        process.wait()
