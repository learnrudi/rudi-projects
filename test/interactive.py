"""Browser checks for the synthetic editor, including ephemeral permission previews."""
from subprocess import Popen, PIPE
from pathlib import Path
import json
from playwright.sync_api import sync_playwright

from browser import launch_chrome

def check_phone_rows(page):
    """Both views share a compact row. The status target grows inside its own task."""
    row = page.locator('[data-task="t15"]')
    for width in (680, 390, 320):
        page.set_viewport_size({"width": width, "height": 650})
        page.locator("#ganttTab").click()
        gantt = row.bounding_box()["height"]
        page.locator("#listTab").click()
        tasks = row.bounding_box()["height"]
        assert abs(gantt-tasks) < 1, (width, gantt, tasks)
        if width >= 390:
            assert tasks <= 78, (width, tasks)
        hits = row.evaluate("""row=>{
            row.scrollIntoView({block:"center"})
            const badge=row.querySelector("button.badge"),box=badge.getBoundingClientRect(),own=row.getBoundingClientRect()
            const clear=Array.from(row.querySelectorAll(".name,.assigneeLabel")).every(el=>{
                const r=el.getBoundingClientRect()
                return [r.left+2,(r.left+r.right)/2,r.right-2].every(x=>
                    el.contains(document.elementFromPoint(x,(r.top+r.bottom)/2)))
            })
            const low=badge.contains(document.elementFromPoint(box.right-4,box.bottom-4))
            return {height:box.height,width:box.width,inside:box.top>=own.top-1&&box.bottom<=own.bottom+1,clear,low}
        }""")
        assert hits["height"] >= 44 and hits["width"] >= 44, (width, hits)
        assert hits["inside"] and hits["clear"], (width, hits)
        if width >= 390:
            assert hits["low"], (width, hits)
    page.locator("#ganttTab").click()
    print("PASS compact phone rows, matching views and separate task controls")

def check(page, pilot, roadmap):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(3000)
    page.goto(pilot)
    page.locator("#ganttTab").click()
    page.locator("#expandAll").click()
    chart = page.locator("#chart")
    child = page.locator('[data-task="t15"]')
    child.hover()
    page.mouse.wheel(0, 140)
    page.wait_for_function("document.querySelector('#chart').scrollTop>0")
    assert page.locator(".subtask:visible").count() == 5
    for width in [1340, 838, 390, 320]:
        page.set_viewport_size({"width": width, "height": 650})
        child.scroll_into_view_if_needed()
        chart.evaluate("el=>el.scrollTop=180")
        pos = child.bounding_box()["y"]
        page.locator("#listTab").click()
        delta = abs(child.bounding_box()["y"]-pos)
        assert delta < 12, (width, delta)
        assert page.locator(".subtask:visible").count() == 5
        page.locator("#ganttTab").click()
    print("PASS stable subtask tree and scroll position across Gantt and Tasks")
    check_phone_rows(page)
    page.set_viewport_size({"width": 1600, "height": 830})
    page.locator("#collapseAll").click()
    before=chart.bounding_box()["y"]
    page.get_by_label("Filter by assignee").select_option(label="Scout")
    assert chart.bounding_box()["y"]==before, "Clear must not move the schedule"
    assert child.is_visible() and page.locator(".contextOnly:visible").count() == 1
    assert page.locator(".contextOnly .parentContext").is_visible()
    assert page.locator(".contextOnly .assigneeLabel").is_hidden()
    page.locator("#filter").select_option(label="Recruitment")
    page.get_by_label("Filter by role").select_option(label="Research assistant")
    page.get_by_label("Filter by status").select_option(label="Done")
    assert page.locator("#noMatches").is_visible()
    page.get_by_label("Filter by status").select_option(label="In progress")
    assert child.is_visible()
    page.locator("#listTab").click()
    assert page.locator(".subtask:visible").count() == 1
    page.locator(".taskFilters button").click()
    assert not page.locator(".subtask:visible").count()
    page.locator("#expandAll").click()
    print("PASS matching child, context parent, combined filters and restored folds")

    panel = page.locator("#panel")
    child.click()
    panel.locator(".discussion summary").click()
    panel.get_by_label("Add a comment").fill("Verify the mentor roster.")
    panel.locator(".saveEdit").click()
    page.reload()
    page.locator("#ganttTab").click()
    page.locator("#expandAll").click()
    child.click()
    assert panel.locator(".discussion[open]").is_visible()
    assert "Verify the mentor roster." in panel.inner_text()
    page.once("dialog", lambda dlg: dlg.accept())
    panel.get_by_label("Delete task").click()
    assert child.count() == 0
    page.locator("#undo").click()
    assert child.count() == 1
    print("PASS saved comments, delete and undo")

    def drag(edge, days):
        mark = child.locator(".mark")
        target = mark.locator('[data-edge="'+edge+'"]') if edge else mark
        target.scroll_into_view_if_needed()
        box = target.bounding_box()
        x = box["x"] + box["width"]/2
        y = box["y"] + box["height"]/2
        unit = child.locator(".track").bounding_box()["width"]/90
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x+unit*days, y, steps=4)
        page.mouse.up()
        assert not panel.is_visible()
    drag("", 2)
    drag("start", -1)
    drag("end", 1)
    assert "Feb 6 – 13, 2027" in child.locator(".when").inner_text()
    print("PASS drag and resize both ends of a subtask")

    page.locator("#libraryTab").click()
    page.get_by_label("Options for Cohort brief").click()
    page.get_by_role("button", name="Assign to tasks").click()
    chooser = page.locator(".taskDocumentPicker[open]")
    chooser.get_by_role("checkbox", name="Interview instructors").check()
    chooser.locator(".saveEdit").click()
    page.locator("#ganttTab").click()
    clip = page.locator('[data-task="t1"] .taskDocCount')
    assert clip.inner_text() == "1"
    page.locator("#accessSettings").click()
    panel.get_by_label("Permissions for Ada Brooks").click()
    panel.get_by_label("Library", exact=True).select_option("hidden")
    panel.get_by_label("Gantt", exact=True).select_option("view")
    panel.locator(".saveEdit").click()
    page.reload()
    page.locator("#ganttTab").click()
    documents = page.get_by_label("Filter by documents", exact=True)
    documents.select_option(label="Has documents")
    page.locator("#accessSettings").click()
    panel.get_by_label("Preview as Ada Brooks").click()
    assert page.locator("#libraryTab").is_hidden()
    assert documents.is_hidden() and documents.input_value() == ""
    assert not page.locator(".taskDocCount,.taskDocAttach,.name[aria-description]").count()
    page.locator("#ganttTab").click()
    assert page.locator("#addTask").is_hidden()
    assert not page.locator(".grip:visible").count()
    page.locator("#listTab").click()
    assert page.locator("#addTask").is_visible()
    first = page.locator('[data-task="t1"]')
    first.click()
    panel.locator(".taskDetails > summary").click()
    panel.get_by_label("Work item name").fill("Preview edit")
    panel.locator(".saveEdit").click()
    assert "Preview edit" in first.inner_text()
    page.locator(".exitPreview").click()
    page.locator("#ganttTab").click()
    assert clip.inner_text() == "1"
    assert documents.is_visible() and documents.input_value() == ""
    assert "Interview instructors" in first.inner_text()
    page.reload()
    page.locator("#listTab").click()
    assert "Interview instructors" in first.inner_text()
    page.locator("#libraryTab").click()
    page.get_by_label("Filter by folder").select_option(label="Decisions")
    assert page.locator(".libraryTable tbody tr").count() == 1
    assert page.locator(".libraryTable a").get_attribute("rel") == "noopener noreferrer"
    page.locator("#accessSettings").click()
    panel.get_by_label("Permissions for Ada Brooks").click()
    panel.get_by_label("Library", exact=True).select_option("edit")
    panel.get_by_label("Tasks", exact=True).select_option("view")
    panel.locator(".saveEdit").click()
    page.locator("#accessSettings").click()
    panel.get_by_label("Preview as Ada Brooks").click()
    page.locator("#libraryTab").click()
    page.locator(".cardOptions").first.click()
    menu = page.locator(".cardMenu:popover-open")
    assert menu.get_by_text("Edit", exact=True).is_visible()
    assert not menu.get_by_text("Assign to tasks", exact=True).count()
    page.keyboard.press("Escape")
    page.locator(".exitPreview").click()
    task_links = page.get_by_label("Filter by task links", exact=True)
    task_links.select_option(label="Not linked to tasks")
    page.locator("#accessSettings").click()
    panel.get_by_label("Permissions for Ada Brooks").click()
    for tab in ("Tasks", "Gantt"):
        panel.get_by_label(tab, exact=True).select_option("hidden")
    panel.locator(".saveEdit").click()
    page.locator("#accessSettings").click()
    panel.get_by_label("Preview as Ada Brooks").click()
    page.locator("#libraryTab").click()
    assert not task_links.count() and not page.locator(".libraryTask").count()
    assert page.locator(".libraryTable tbody tr").count() == 1
    page.locator(".exitPreview").click()
    assert task_links.input_value() == ""
    print("PASS per-tab edits, schedule restrictions, isolated preview, folders and links")
    page.locator("#deliverablesTab").click()
    page.get_by_role("button",name="Add deliverable").click()
    panel.get_by_label("Name", exact=True).fill("Evaluation brief")
    panel.locator(".saveEdit").click()
    assert page.get_by_text("Evaluation brief", exact=True).is_visible()
    page.locator("#analyticsTab").click()
    assert page.locator("#records .metrics b").first.inner_text() == "4"
    print("PASS creating a deliverable updates analytics")
    page.locator("#projectSettings").click()
    panel.get_by_label("Project finish").fill("2034-12-31")
    panel.locator(".saveEdit").click()
    page.locator("#ganttTab").click()
    assert chart.get_attribute("data-range-end") == "2034-12-31"
    page.get_by_label("Timeline range").select_option("3")
    assert chart.get_attribute("data-range-end") == "2027-03-31"
    page.locator("#projectSettings").click()
    assert panel.get_by_label("Project finish").input_value() == "2034-12-31"
    panel.get_by_label("Project finish").fill("2027-01-10")
    panel.locator(".saveEdit").click()
    assert panel.locator(".editInfo").inner_text().startswith("Keep all task dates")
    page.goto(roadmap)
    page.locator("#ganttTab").click()
    assert chart.get_attribute("data-range-end") == "2034-12-31"
    assert page.locator('[data-task="t25"] .mark').is_visible()
    assert not errors, errors
    print("PASS eight-year fit, quarter zoom and invalid finish rejection")

    # A title opens details. Its adjacent assignment button is independent.
    for width in (1340, 838, 390, 320):
        page.set_viewport_size({"width": width, "height": 760})
        if width==390:
            assert first.locator(".roleLabel").is_hidden()
            page.locator("#viewOptions").click()
            page.get_by_label("Show detailed rows").check()
            page.locator(".sheetTitle button").click()
        for tab in ("gantt", "list"):
            page.locator("#"+tab+"Tab").click()
            if width>=681:
                assert page.locator(".axislead").is_visible()
                assert first.locator(".lead").bounding_box()["x"]>=first.locator(".name").bounding_box()["width"]
            role=first.locator(".roleLabel")
            person=first.locator(".assigneeLabel")
            if width<=680:
                for field,label in [(role,"Role"),(person,"Assigned to")]:
                    assert label in field.evaluate("e=>getComputedStyle(e,'::before').content")
            a,b=role.bounding_box(),person.bounding_box()
            assert a["x"]+a["width"]<=b["x"]+1 and abs(a["y"]-b["y"])<2
            role.click()
            roles=page.get_by_role("dialog",name="Change role")
            assert roles.is_visible() and "Learning design" in roles.inner_text()
            assert "Iris Chen" not in roles.inner_text() and "Project owner" not in roles.inner_text()
            page.keyboard.press("Escape")
            first.locator(".name").click()
            assert panel.locator(".taskEditor").is_visible()
            page.keyboard.press("Escape")
            first.locator(".assigneeLabel").click()
            picker=page.get_by_role("dialog",name="Assign work")
            assert picker.is_visible() and not panel.is_visible()
            box=picker.bounding_box()
            assert box["x"]>=0 and box["x"]+box["width"]<=width
            assert box["y"]>=0 and box["y"]+box["height"]<=760
            picker.get_by_role("button",name="Scout",exact=True).click()
            assert "Program director" not in picker.inner_text()
            assert "Research assistant" not in picker.inner_text()
            assert not picker.locator("input").count()
            page.keyboard.press("Escape")
            assert "Iris Chen" in first.locator(".lead").inner_text()
    print("PASS separate assignment and title targets from 320px through desktop")
    first.locator(".assigneeLabel").press("Enter")
    picker.get_by_role("button",name="Scout",exact=True).click()
    picker.get_by_role("button",name="Apply").click()
    assert first.locator(".roleLabel").inner_text()=="Program director"
    assert first.locator(".badge").inner_text()=="Done"
    page.locator("#viewOptions").click()
    role_menu=page.get_by_label("Filter by role")
    assert "Contributor" not in role_menu.inner_text() and "Project owner" not in role_menu.inner_text()
    role_menu.select_option(label="Research assistant")
    assert not first.is_visible(), "A member profile must not override the task role"
    page.locator(".taskFilters button").click()
    page.locator(".sheetTitle button").click()
    first.locator(".roleLabel").click()
    roles.get_by_label("Custom role").fill("Research lead")
    roles.get_by_role("button",name="Apply").click()
    assert first.locator(".assigneeLabel").inner_text()=="Scout"
    first.locator(".badge").click()
    state=page.get_by_role("dialog",name="Change status")
    assert "Scout" not in state.inner_text() and "Research lead" not in state.inner_text()
    state.get_by_role("button",name="Blocked",exact=True).click()
    state.get_by_role("button",name="Apply").click()
    assert first.locator(".badge").inner_text()=="Blocked"
    page.locator("#viewOptions").click()
    page.get_by_label("Filter by status").select_option(label="Done")
    assert not first.is_visible()
    before=chart.bounding_box()["y"]
    page.get_by_label("Filter by status").select_option(label="All statuses")
    page.keyboard.press("Escape")
    assert chart.bounding_box()["y"]==before, "Status filtering must keep the header in place"
    assert first.is_visible() and first.locator(".badge").inner_text()=="Blocked"
    page.locator('[data-task="t2"] .badge').click()
    assert state.get_by_role("button",name="Planned",exact=True).is_disabled()
    page.keyboard.press("Escape")
    print("PASS independent role, assignee and status changes, filters and parent completion")
    page.reload()
    page.locator("#ganttTab").click()
    assert first.locator(".roleLabel").inner_text()=="Research lead"
    assert first.locator(".agentName").inner_text()=="Scout"
    assert first.locator(".badge").text_content()=="Blocked"
    first.locator(".assigneeLabel").click()
    picker.get_by_role("button",name="Unassigned",exact=True).click()
    picker.get_by_role("button",name="Apply").click()
    assert first.locator(".roleLabel").inner_text()=="Research lead"
    assert first.locator(".assigneeLabel").inner_text()=="Unassigned"
    page.locator("#teamTab").click()
    for label,count in [("Agent",1),("Human",4),("",5)]:
        page.get_by_label("Filter by team type").select_option(label)
        assert page.locator("#team .member:visible").count()==count
        if label=="Agent":
            member=page.locator("#team .member:visible")
            assert not member.locator(".supervisor").is_visible()
            member.locator(".memberHeading").click()
            assert page.locator("#panel .memberFacts").get_by_text("Miles Reed",exact=True).is_visible()
            page.keyboard.press("Escape")
            assert page.locator("#team .member:visible progress").is_visible()
    print("PASS agent assignment, role-only work, roster filtering and supervision")
    page.locator("#libraryTab").click()
    page.get_by_label("Options for Cohort brief").click()
    page.get_by_label("File Cohort brief under").select_option(label="Recruitment")
    page.locator("#ganttTab").click()
    page.get_by_label("Rename section Recruitment").click()
    panel.get_by_label("Section name").fill("Outreach")
    panel.locator(".saveEdit").click()
    page.reload()
    page.locator("#libraryTab").click()
    page.get_by_role("button", name="Filters", exact=True).click()
    page.get_by_label("Filter by folder or section").select_option(label="Outreach")
    assert page.locator(".libraryTable tbody .libraryTitle").all_text_contents()==["Cohort brief"]
    page.get_by_role("button",name="Grid view").click()
    assert page.locator(".documentGrid .libraryTitle").all_text_contents()==["Cohort brief"]
    page.get_by_role("button",name="List view").click()
    page.get_by_label("Filter by document type").select_option(label="Website")
    assert page.get_by_text("No matching documents.",exact=True).is_visible()
    page.get_by_label("Filter by folder or section").select_option(label="Decisions")
    assert page.locator(".libraryTable tbody .libraryTitle").all_text_contents()==["Accessibility guidelines"]
    assert not errors, errors
    print("PASS quick filing, section rename, reload, folder and type filters")

def responsive(browser, url):
    page=browser.new_page(viewport={"width":1024,"height":800})
    page.set_default_timeout(4000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.goto(url)
    overview=page.locator("#overview")
    dates=overview.locator(".briefDates time")
    assert overview.get_by_role("heading",name="Project brief").is_visible()
    assert dates.all_text_contents()==["Dec 1, 2026","Feb 28, 2027"]
    for width,height in [(320,568),(360,640),(390,844),(430,820),(510,760),(511,760),
                         (568,320),(680,680),(681,740),(768,1024),(844,390),(890,750),(891,750),
                         (948,800),(1024,768),(1280,800),(1440,900),(1920,1080)]:
        page.set_viewport_size({"width":width,"height":height})
        for tab in ("overview","gantt","list"):
            page.locator("#"+tab+"Tab").click()
            bad=page.evaluate("""() => {
              const nodes = document.querySelectorAll('header,#title,#period,#workspaceTabs button,.screen,.timeTools,.axislead span,.taskTitle');
              return [...nodes].filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+1)
                .map(e=>e.id||e.className)
            }""")
            assert not bad,(width,tab,bad)
            assert page.locator("#period").is_visible()==(width>680)
            assert page.locator("#companyLogo").bounding_box()["width"]<=46
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
            if tab!="overview":
                assert page.locator("#chart").bounding_box()["height"]>=145
                for key in ["#addTask","#addSection"]:
                    assert page.locator(key).is_visible()
                    assert page.locator(key).evaluate("e=>e.closest('.timeTools')!==null")
            if tab=="gantt" and width==320:
                assert page.locator("#weeks b:visible").count()>=8
    print("PASS header, visible date ticks, project tabs and work actions across 18 viewports")
    for width,height in [(1280,800),(390,844),(320,568)]:
        page.set_viewport_size({"width":width,"height":height})
        page.locator("#overviewTab").click()
        overview.get_by_role("button",name="Edit brief").click()
        dialog=page.locator("#panel")
        assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth")
        assert dialog.get_by_label("Project finish").input_value()=="2027-02-28"
        for label in ["Objective","Scope and approach","Success measure"]:
            field=dialog.get_by_label(label)
            assert field.evaluate("e=>e.tagName==='TEXTAREA' && e.clientWidth>=200 && e.scrollWidth<=e.clientWidth+1")
        page.keyboard.press("Escape")
    page.locator("#projectSettings").click()
    start=dialog.get_by_label("Starting month")
    finish=dialog.get_by_label("Project finish")
    start.fill("2026-11")
    assert finish.input_value()=="2027-01-31"
    finish.fill("2027-08-16")
    start.fill("2026-12")
    assert finish.input_value()=="2027-08-16"
    dialog.locator(".saveEdit").click()
    page.reload()
    assert dates.all_text_contents()==["Dec 1, 2026","Aug 16, 2027"]
    overview.get_by_role("button",name="Edit brief").click()
    dialog.get_by_role("button",name="Use three months").click()
    assert finish.input_value()=="2027-02-28"
    dialog.locator(".saveEdit").click()
    page.reload()
    assert dates.all_text_contents()==["Dec 1, 2026","Feb 28, 2027"]
    assert not errors,errors
    print("PASS default and custom finish dates, reset, reload and readable brief fields")
    page.close()

def check_launch(page, launch):
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.on("request",lambda req:errors.append(req.url) if req.url!=launch else None)
    page.goto(launch)
    for width in [320,390,768,1280]:
        page.set_viewport_size({"width":width,"height":760})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert page.locator("#db").inner_text()=="Create rudi-projects-db"
    page.get_by_label("Client",exact=True).fill("Sample Studio")
    assert page.locator("#db").inner_text()=="Create sample-studio-workspace-db"
    assert page.locator("#bucket").inner_text()=="Create sample-studio-workspace-files"
    assert page.locator("#address").inner_text().startswith("https://sample-studio.learnrudi.com/")
    page.get_by_role("combobox",name="Workspace",exact=True).select_option("reuse")
    page.get_by_label("Client",exact=True).fill("Sample Studio")
    page.get_by_label("Project",exact=True).fill("Pilot one")
    assert page.locator("#address").inner_text()=="https://sample-studio-projects.learnrudi.com/projects/pilot-one"
    bucket=page.locator("#bucket").inner_text()
    assert bucket=="Reuse sample-studio-projects-files"
    page.locator("#project").fill("Pilot two")
    assert page.locator("#bucket").inner_text()==bucket
    assert "pilot-two/" in page.locator("#prefix").inner_text()
    page.locator("#client").fill("!!!")
    assert page.locator("#save").is_disabled()
    page.locator("#client").fill("Sample Studio")
    page.locator("#role").select_option("viewer")
    assert "Read approved" in page.locator("#rights").inner_text()
    with page.expect_download() as event:
        page.locator("#save").click()
    data=json.loads(event.value.path().read_text())
    assert data["previewOnly"] and not data["agentAccess"]
    assert data["invitedRole"]=="viewer" and data["action"]=="reuse"
    assert data["database"]=="sample-studio-projects-db"
    assert not errors,errors
    print("PASS local Cloudflare preview, reuse, access plan, invalid names and offline download")

server = Popen(["node","scripts/demo.mjs"],stdout=PIPE,text=True,cwd=Path(__file__).resolve().parents[1])
try:
    pilot,roadmap,projects,launch = [server.stdout.readline().strip() for _ in range(4)]
    with sync_playwright() as pw:
        browser = launch_chrome(pw)
        check(browser.new_page(viewport={"width":1600,"height":650}), pilot, roadmap)
        responsive(browser,projects)
        demo=browser.new_page(viewport={"width":820,"height":700})
        demo.goto(projects)
        demo.set_default_timeout(4000)
        assert demo.locator('a[href="'+launch+'"]').count()==1
        demo.locator("#teamTab").click()
        assert demo.locator("#team button.memberHeading").count()==5
        assert "Brandon Z. Hoff" in demo.locator("#team").inner_text()
        demo.locator("#libraryTab").click()
        demo.get_by_label("Filter by document type").select_option(label="Pull request")
        assert demo.locator(".libraryTable tbody a").count()==17
        demo.get_by_label("Search library").fill("#17")
        assert demo.locator(".libraryTable tbody a").get_attribute("href").endswith("/pull/17")
        demo.locator(".libraryTask").click()
        assert demo.locator("#panel .taskDocOpen").get_attribute("href").endswith("/pull/17")
        demo.keyboard.press("Escape")
        demo.locator("#libraryTab").click()
        demo.locator("#ganttTab").click()
        demo.locator("#viewOptions").click()
        demo.locator("#expandAll").click()
        assert demo.locator("#title").inner_text()=="Building RUDI Projects"
        assert demo.locator(".agentName:visible").count()>=2
        demo.get_by_label("Filter by status").select_option(label="Blocked")
        demo.locator(".sheetTitle button").click()
        assert demo.locator(".job:visible").count()==1
        assert "Confirm pilot scope and domain" in demo.locator(".job:visible").inner_text()
        print("PASS Building RUDI Projects roster, linked pull requests and blocked work")
        check_launch(demo,launch)
        browser.close()
finally:
    server.terminate()
    server.wait()
