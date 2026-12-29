"""Exercise the real editor with synthetic plans and intercepted outbound navigation."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from browser import launch_chrome

ROOT = Path(__file__).resolve().parents[1]


def fixture(kind):
    return check_output(["node", "--input-type=module", "-e", """
        import {createPlan,encodePlan,updateTask} from "./src/plan.mjs";
        import {build} from "./scripts/package.mjs";
        let p=createPlan("Quarterly roadmap", "2027-01",process.argv[1]);
        p.team=[{name:"Ari",type:"human"},{name:"Design",type:"agent",supervisor:"Ari"}];
        p.objective="Keep the brief and milestones visible.";
        for(const [id,name,parentId,group] of [
          ["a","Design links",null,"Phase 1"],["b","Check titles","a","Phase 1"],
          ["c","Verify keyboard","a","Phase 1"],["d","Send for review",null,"Phase 1"],
          ["e","Build editor",null,"Phase 2"],["f","Test empty state","e","Phase 2"]
        ]){
          p=updateTask(p,{id,name,...(parentId?{parentId}:{}),group,kind:"work",assignee:"Design",lead:"",
            start:"2027-01-03",end:"2027-01-10",status:id==="b"?"Done":"Planned",notes:"",needs:[]});
        }
        process.stdout.write(build({mode:"editor",snapshot:encodePlan(p,"test")}));
    """,kind],cwd=ROOT)


def check_tree(page):
    page.locator("#ganttTab").click()
    folds = page.locator(".taskFold")
    expand = page.get_by_role("button", name="Expand all", exact=True)
    collapse = page.get_by_role("button", name="Collapse all", exact=True)
    picker = page.get_by_role("combobox", name="Section", exact=True)
    visible = page.locator(".subtask:visible")
    assert folds.count() == 2 and visible.count() == 0
    assert page.locator(".childCount").all_text_contents() == ["1 / 2", "0 / 1"]
    assert picker.locator("option:checked").inner_text() == "All sections"
    folds.first.press("Space")
    assert visible.count() == 2
    overall = page.locator("#scheduleProgress")
    assert overall.locator(".sectionTotal").inner_text() == "1/6 done"
    assert overall.locator(".completionPercent").inner_text() == "17%"
    picker.select_option(label="Phase 2")
    assert overall.locator(".sectionTotal").inner_text() == "1/6 done"
    assert page.locator(".group:visible").count() == 1 and visible.count() == 0
    expand.press("Enter")
    assert visible.locator(".taskTitle").all_text_contents() == ["Test empty state"]
    page.locator("#listTab").click()
    assert picker.locator("option:checked").inner_text() == "Phase 2"
    collapse.click()
    assert not page.locator(".job:visible").count()
    picker.select_option(label="All sections")
    assert visible.count() == 2, "The hidden section lost its expansion state"
    collapse.press("Space")
    assert not page.locator(".job:visible").count()
    assert not page.locator('.fold[aria-expanded="true"],.taskFold[aria-expanded="true"]').count()
    counts = page.locator(".fold .sectionTotal")
    assert page.locator(".fold .completionPercent").all_inner_texts() == ["25%", "0%"]
    assert page.locator(".fold progress").first.evaluate("bar => bar.position") == 0.25
    assert counts.all_inner_texts() == ["1/4 done", "0/2 done"]
    picker.select_option(label="Phase 2")
    assert page.locator(".job:visible").count() == 1 and visible.count() == 0
    picker.select_option(label="All sections")
    expand.press("Enter")
    assert visible.count() == 3
    parent = page.locator(".parentTask .statusCell").first
    assert parent.inner_text() == "In progress"
    parent.get_by_role("button").click()
    choices = page.locator(".assignmentPicker .pickerChoices")
    for value in ("Planned", "Done"):
        assert choices.get_by_role("button", name=value, exact=True).is_disabled()
    assert choices.get_by_role("button", name="Blocked").is_enabled()
    page.locator(".assignmentPicker .cancel").click()
    page.locator("#rows").get_by_text("Design links",exact=True).click()
    page.locator(".taskDetails > summary").click()
    status = page.locator("#panel").get_by_role("combobox", name="Status")
    assert status.input_value() == "In progress"
    assert status.locator('option[value="Planned"]').evaluate("option => option.disabled")
    page.locator("#panel .cancel").click()
    assert page.evaluate("localStorage.length") == 0
    page.get_by_text("Check titles",exact=True).click()
    page.locator(".taskDetails > summary").click()
    assert page.get_by_label("Parent task").locator("option:checked").inner_text()=="Design links"
    page.locator("#panel .cancel").click()
    collapse.click()
    page.locator(".fold").first.click()
    page.locator("#rows").get_by_text("Send for review",exact=True).click()
    page.locator("#panel .addSubtask").click()
    page.get_by_label("Work item name").fill("Collect proof")
    page.locator("#panel .saveEdit").click()
    assert page.locator(".subtask:visible .taskTitle").all_text_contents()==["Collect proof"]
    assert page.locator("#progress").inner_text().startswith("7 of 7 assigned · 1 done")
    page.reload()
    page.locator("#ganttTab").click()
    assert page.locator(".taskFold").count()==3
    assert visible.count() == 0
    expand.click()
    assert visible.count() == 4
    page.locator("#rows").get_by_text("Verify keyboard",exact=True).click()
    page.locator(".taskDetails > summary").click()
    page.locator("#panel").get_by_role("combobox",name="Status").select_option(label="Done")
    page.locator("#panel .saveEdit").click()
    assert page.locator(".parentTask .childCount").first.inner_text()=="2 / 2"
    assert page.locator(".parentTask .statusCell").first.inner_text()=="Done"
    notice = page.locator("#notice").bounding_box()
    assert notice["y"] + notice["height"] <= page.locator("footer").bounding_box()["y"]
    assert overall.locator(".completionPercent").inner_text() == "43%"
    assert page.locator(".fold .completionPercent").first.inner_text() == "60%"
    assert counts.first.inner_text() == "3/5 done", "Parent and subtask should both count"
    page.locator("#ganttTab").click()
    assert page.locator(".parentTask .statusMark").first.inner_text()=="✓"
    page.locator("#rows").get_by_text("Verify keyboard",exact=True).click()
    page.locator(".taskDetails > summary").click()
    page.locator("#panel").get_by_role("combobox",name="Status").select_option(label="Planned")
    page.locator("#panel .saveEdit").click()
    assert page.locator(".parentTask .statusMark").first.inner_text()=="◐"
    assert counts.first.inner_text() == "1/5 done"
    assert page.locator(".parentTask .childCount").first.inner_text()=="1 / 2"
    assert parent.text_content()=="In progress"
    for width in [1600,1440,1024,768,390,320]:
        page.set_viewport_size({"width":width,"height":720})
        for key in ("gantt","list"):
            page.locator("#"+key+"Tab").click()
            compact = page.locator("#viewOptions").is_visible()
            if compact:
                page.locator("#viewOptions").click()
            assert expand.is_visible() and collapse.is_visible() and picker.is_visible()
            assert picker.bounding_box()["width"] >= 72
            if not compact:
                assert picker.bounding_box()["y"] < page.locator("#rows").bounding_box()["y"]
            else:
                assert picker.evaluate("e=>e.closest('dialog').open")
            assert page.locator("#chart").evaluate("el=>el.scrollWidth<=el.clientWidth")
            collapse.click()
            assert not visible.count()
            expand.click()
            if compact:
                page.locator(".sheetTitle button").click()
            assert page.locator("#chart button:visible").first.is_enabled()
            assert page.locator(".subtask:visible").count()==4
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert page.locator("#chart").evaluate("el => getComputedStyle(el).scrollbarWidth==='none'")
            assert page.locator("footer").bounding_box()["y"] < 720

    page.locator("#viewOptions").click()
    picker.select_option(label="Phase 2")
    page.locator(".sheetTitle button").click()
    page.locator("#addTask").click()
    assert page.get_by_role("combobox", name="Phase", exact=True).locator("option:checked").inner_text() == "Phase 2"
    page.locator("#panel .cancel").click()
    page.locator(".group:visible .phaseRename").click()
    page.get_by_label("Section name").fill("Release")
    page.locator("#panel .saveEdit").click()
    assert page.locator("#filter option:checked").text_content() == "Release"
    assert page.locator(".group:visible").count() == 1
    page.locator(".group:visible .subtask .job .name").click()
    assert page.locator("#panel").evaluate("e=>e.scrollWidth<=e.clientWidth")
    assert page.locator("#panel .taskEditor").bounding_box()["height"] <= 575
    assert page.locator("#panel .saveEdit").bounding_box()["y"] < 680
    page.locator("#panel .saveEdit").click()
    page.locator("#viewOptions").click()
    assert picker.locator("option:checked").inner_text() == "Release"
    picker.select_option(label="All sections")
    page.locator(".sheetTitle button").click()


def check_links(page, requests):
    page.locator("#overviewTab").click()
    dialog=page.locator("#panel")
    resources=page.locator("#overview .detailToggle").filter(has_text="Resources")
    if resources.count():
        resources.click()
    rows=page.locator(".projectLink")
    url="https://docs.google.com/spreadsheets/d/sample?a=1&b=2#sheet"
    for i,title in enumerate(["Tracker","Research","Budget","Brief"]):
        page.get_by_role("button",name="Add link",exact=True).click()
        dialog.get_by_label("Link title").fill(title)
        address=dialog.get_by_label("URL",exact=True)
        if not i:
            address.fill("https://user@example.org")
            dialog.locator(".saveEdit").click()
            assert dialog.locator(".warning").is_visible()
        address.fill(url if not i else "https://example.org/"+str(i))
        dialog.get_by_label("Description").fill("Reference "+str(i))
        dialog.locator(".saveEdit").click()
    assert rows.count()==4
    page.reload()
    if resources.count():
        resources.click()
    assert rows.filter(visible=True).count()==3
    page.locator(".toggleLinks").click()
    assert rows.filter(visible=True).count()==4
    a=rows.first.locator("a")
    assert a.get_attribute("href")==url and "noreferrer" in a.get_attribute("rel")
    assert "Google Sheets" in rows.first.inner_text()
    rows.nth(1).get_by_role("button",name="Move Research up").press("Enter")
    assert page.get_by_role("button",name="Move Research down").evaluate("el=>document.activeElement===el")
    assert "Research" in rows.first.inner_text()
    assert not requests, requests
    rows.first.get_by_role("button",name="Edit Research").click()
    dialog.get_by_label("Link title").fill("Findings")
    dialog.locator(".saveEdit").click()
    rows.first.get_by_role("button",name="Edit Findings").click()
    dialog.get_by_label("Link title").fill("Cancelled change")
    dialog.locator(".cancel").click()
    rows.first.get_by_role("button",name="Edit Findings").click()
    dialog.get_by_text("Remove link",exact=True).click()
    dialog.get_by_text("Confirm removal",exact=True).click()
    page.reload()
    if resources.count():
        resources.click()
    assert rows.count()==3 and "Tracker" in rows.first.inner_text()
    assert not requests, requests
    with page.expect_popup() as opened:
        rows.first.locator("a").click()
    other=opened.value
    other.wait_for_load_state()
    assert other.url==url
    assert other.evaluate("window.opener===null && document.referrer===''")
    other.close()
    assert all(x.startswith(url.split("#")[0]) for x in requests) and requests
    assert page.locator("#overview").is_visible()


with TemporaryDirectory() as folder,sync_playwright() as pw:
    browser=launch_chrome(pw)
    for kind in ("project","campaign"):
        path=Path(folder)/(kind+".html")
        path.write_bytes(fixture(kind))
        context=browser.new_context(viewport={"width":1600,"height":800})
        requests=[]
        errors=[]

        def intercept(route):
            if route.request.url.startswith("http"):
                requests.append(route.request.url)
                route.fulfill(status=403,body="Access denied")
            else:
                route.continue_()

        context.route("**/*",intercept)
        page=context.new_page()
        page.on("pageerror",lambda error:errors.append(str(error)))
        page.set_default_timeout(3500)
        page.goto(path.as_uri())
        check_tree(page)
        check_links(page,requests)
        assert not errors,errors
        context.close()
        print("PASS",kind,"nested tasks, global folding, keyboard, scrolling, links and denied navigation")
    browser.close()
