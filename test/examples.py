"""Exercise the offline starter in a fresh browser with synthetic data."""
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
out = root / "output/playwright"
out.mkdir(parents=True, exist_ok=True)
url = (root / "index.html").as_uri()
with sync_playwright() as pw, TemporaryDirectory() as folder:
    browser = launch_chrome(pw)
    page = browser.new_page(viewport={"width": 1320, "height": 816})
    page.set_default_timeout(4500)
    errors, network = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: network.append(r.url) if r.url.startswith("http") else None)
    find = page.locator

    def snap(label):
        page.screenshot(path=out / (label + ".png"))
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), label

    # The operation example has tasks and deliverables in the week of January 11.
    page.clock.set_fixed_time("2027-01-13T12:00:00")
    page.goto(url)
    assert find(".exampleGrid a").count() == 3
    snap("home")
    page.get_by_role("link", name="Open project example").click()
    expect(find("#title")).to_have_text("Build RUDI Workspace", use_inner_text=True)
    snap("project")
    find("#libraryTab").click()
    rows = find(".libraryTable tbody tr")
    assert rows.count() == 2
    assert find(".folderToggle").get_attribute("aria-expanded") == "false"
    assert 44 <= rows.first.bounding_box()["height"] <= 64
    find(".folderToggle").click()
    assert rows.count() == 19
    find(".folderToggle").click()
    snap("compact-library")
    assert find(".libraryTask").count() == 2
    find(".folderToggle").press("Enter")
    page.get_by_role("button", name="Grid view").click()
    assert find(".folderToggle").get_attribute("aria-expanded") == "true"
    assert find(".libraryTitle").count() == 19
    find(".folderToggle").click()
    search = page.get_by_label("Search library")
    search.fill("#14")
    assert find(".libraryTitle").count() == 1
    find(".libraryTask").click()
    assert page.get_by_label("Work item name").input_value() == "Build the task details drawer"
    page.keyboard.press("Escape")
    find("#libraryTab").click()
    search.clear()
    page.get_by_role("button", name="List view").click()
    assert find(".folderToggle").get_attribute("aria-expanded") == "false"
    location = page.get_by_label("Filter by folder or section")
    kind = page.get_by_label("Filter by document type")
    kind.select_option(label="Pull request")
    assert rows.count() == 17
    page.get_by_label("Search library").fill("#17")
    assert rows.count() == 1 and rows.locator("a").get_attribute("href").endswith("/pull/17")
    location.select_option(label="Review the release")
    assert page.get_by_text("No matching documents.", exact=True).is_visible()
    page.goto(url + "?example=project#library")
    page.reload()
    assert rows.count() == 2
    assert find(".folderToggle").get_attribute("aria-expanded") == "false"
    page.get_by_label("Options for Task handoff example").click()
    page.get_by_label("File Task handoff example under").select_option(label="Check team permissions")
    find("#ganttTab").click()
    page.get_by_label("Rename section Check team permissions").click()
    page.get_by_label("Section name", exact=True).fill("Verify permissions")
    find("#panel .saveEdit").click()
    page.reload()
    assert find("#ganttTab").get_attribute("aria-pressed") == "true"
    find("#libraryTab").click()
    location.select_option(label="Verify permissions")
    assert rows.locator(".libraryTitle").all_text_contents() == ["Task handoff example"]
    page.get_by_label("Options for Task handoff example").click()
    rows.get_by_role("button", name="Edit").click()
    page.get_by_label("Document type", exact=True).fill("Guide")
    find("#panel .saveEdit").click()
    kind.select_option(label="Guide")
    assert rows.count() == 1
    page.reload()
    assert rows.first.locator(".libraryDetail").inner_text() == "TXT"
    kind.select_option(label="Guide")
    assert rows.locator(".libraryTitle").all_text_contents() == ["Task handoff example"]
    find("#ganttTab").click()
    assert find(".job:visible").count() == 9
    assert not find(".sourceCell:visible").count()
    find('#exampleNav a[href="?example=campaign"]').click()
    expect(find("#title")).to_have_text("Reach hiring teams", use_inner_text=True)
    find("#pipelineTab").click()
    assert find(".recordLine").count() == 4
    snap("campaign")
    find("#sequencesTab").click()
    assert find(".recordLine").count() == 2
    find('#exampleNav a[href="?example=role"]').click()
    expect(find("#title")).to_have_text("Inbox Coordinator", use_inner_text=True)
    snap("role")
    page.get_by_role("button", name="Operation brief", exact=True).click()
    assert "Job description" in find("#overview").inner_text()
    assert "Proposed AI teammates" in find("#overview").inner_text()
    snap("role-brief")
    page.get_by_role("button", name="View Triage Agent on Team").click()
    profile = find("#panel.memberDrawer")
    assert profile.get_by_role("heading", name="Triage Agent").is_visible()
    assert "RUDI Router" in profile.inner_text() and "Jamie Brooks" in profile.inner_text()
    assert "Outlook" not in profile.inner_text()
    page.keyboard.press("Escape")
    find("#overviewTab").click()
    page.get_by_role("button", name="Resolve exceptions, ").click()
    assert find(".job:visible").count() == 2
    find("#viewOptions").click()
    find("#filter").select_option("all")
    find(".sheetTitle button").click()
    assert find(".job .sourceCell:visible").count() == 10
    snap("tasks")
    for width in [1000, 920, 768, 390, 320]:
        page.set_viewport_size({"width": width, "height": 833})
        assert find("#chart").evaluate("el=>el.scrollWidth<=el.clientWidth"), width
        if width <= 390:
            row = find(".job").first
            assert row.locator(".sourceCell").is_visible()
            assert row.locator(".compactRange").is_visible()
            snap("tasks"+str(width))
            find("#viewOptions").click()
            details = page.get_by_label("Show detailed rows")
            assert not details.is_checked()
            details.check()
            find(".sheetTitle button").click()
            sources = row.locator(".sourceCell").bounding_box()
            dates = row.locator(".compactRange").bounding_box()
            assert dates["y"] + dates["height"] <= sources["y"] + 1
            assert row.locator(".fromCell,.endCell").evaluate_all("cells=>cells.every(c=>!c.clientWidth)")
            assert find("header").evaluate("el=>el.scrollWidth<=el.clientWidth")
            assert row.locator(".assigneeLabel").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
            find("#viewOptions").click()
            assert find(".sheetTimeline").is_hidden()
            assert find(".taskFilters").is_visible()
            details.uncheck()
            find(".sheetTitle button").click()
            assert row.locator(".sourceCell").is_visible()
    page.set_viewport_size({"width": 1320, "height": 816})
    find('[data-task="refund"] .name').click()
    panel = find("#panel")
    expect(panel.locator(".taskSources")).to_contain_text("T-43, order 1843")
    panel.get_by_label("Edit data sources").click()
    entry = page.get_by_label("Existing source text")
    expect(entry).to_have_value("T-43, order 1843")
    entry.fill("Updated sample log")
    find(".taskDocumentPicker .saveEdit").click()
    find("#panel .saveEdit").click()
    page.reload()
    find("#listTab").click()
    assert find('[data-task="refund"] .sourceCell').inner_text() == "Updated sample log"
    find("#analyticsTab").click()
    assert "Find the order for T-44" in find("#records").inner_text()
    find("#libraryTab").click()
    assert rows.count() == 4
    for width in [320, 390, 768, 1280]:
        page.set_viewport_size({"width": width, "height": 800})
        assert find("#records").evaluate("el=>el.scrollWidth<=el.clientWidth")
        if width == 390:
            snap("role-library-mobile")
    kind.select_option(label="CSV")
    assert rows.count() == 2
    location.select_option(label="Triage the inbox")
    assert rows.count() == 2
    page.get_by_role("button", name="Preview Wednesday inbox").click()
    with page.expect_download() as inbox:
        page.locator(".previewDownload").click()
    page.locator(".previewClose").click()
    assert "T-43" in inbox.value.path().read_text()
    find("#deliverablesTab").click()
    assert find(".recordLine").count() == 4
    find("#moreActions summary").click()
    with page.expect_download() as download:
        find("#saveCopy").click()
    saved = Path(folder) / "role.html"
    download.value.save_as(saved)
    assert "Juniper Field Co." not in saved.read_text()
    find('#exampleNav a[href="?example=project"]').click()
    expect(find("#title")).to_have_text("Build RUDI Workspace", use_inner_text=True)
    assert "Updated sample log" not in find("#rows").inner_text()
    find("#backToExamples").click()
    page.set_viewport_size({"width": 390, "height": 833})
    snap("home390")
    find("#startRole").click()
    page.get_by_label("Operation name", exact=True).fill("Daily operations")
    page.get_by_label("Job description", exact=True).fill("Check requests.\nRoute to the team.")
    find("#panel .saveEdit").click()
    page.reload()
    expect(find("#title")).to_have_text("Daily operations", use_inner_text=True)
    page.get_by_role("button", name="Operation brief", exact=True).click()
    assert "Route to the team." in find("#overview").inner_text()
    assert not find("#exampleNav").is_visible()
    page.goto(saved.as_uri() + "?example=campaign")
    expect(find("#title")).to_have_text("Inbox Coordinator", use_inner_text=True)
    assert not find("#exampleGallery").count()
    find("#listTab").click()
    assert find('[data-task="refund"] .sourceCell').inner_text() == "Updated sample log"
    page.goto(url + "?example=unknown")
    assert find("#exampleGallery").is_visible()
    assert not errors and not network, (errors, network)
    print("PASS gallery, navigation, task editing, isolated persistence, local copies, new operations and offline use")
    browser.close()
