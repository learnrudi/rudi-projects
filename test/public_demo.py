"""Run the public gallery with its Pages response headers, or verify the deployed origin."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
import sys
from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome
from demo_assets import demo_script
from portfolio_controls import choose_type

root=Path(__file__).resolve().parents[1]
online=len(sys.argv)>1
origin=sys.argv[1].rstrip("/") if online else "https://rudi-projects-demo.pages.dev"
assert origin.startswith("https://")
errors=[]

def open_demo(browser, files, width, touch=True, path="/"):
    page=browser.new_page(viewport={"width":width,"height":820},has_touch=touch,reduced_motion='reduce')
    page.set_default_timeout(6500)
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("console",lambda msg:errors.append(msg.text[:160]) if msg.type=="error" else None)
    def route(request):
        if demo_script(request,origin,None if online else files):
            return
        url=request.request.url
        if request.request.method!="GET" or url.split("?")[0] not in (origin+"/",origin+"/workspace",origin+"/portfolio"):
            errors.append("Unexpected request to "+urlsplit(url).path)
            return request.abort()
        if online:
            return request.continue_()
        headers=dict(line.strip().split(": ",1) for line in (files/"_headers").read_text().split("\n/",1)[0].splitlines()[1:])
        file=(urlsplit(url).path.strip("/") or "index")+".html"
        request.fulfill(path=files/file,headers=headers,content_type="text/html; charset=utf-8")
    page.route("**/*",route)
    reply=page.goto(origin+path)
    assert reply.status==200
    assert "connect-src 'none'" in reply.headers["content-security-policy"]
    return page

def open_gallery(browser,files,width,touch=True):
    page=open_demo(browser,files,width,touch,"/?examples")
    expect(page.locator(".exampleGrid article > a")).to_have_count(3)
    return page


def view(page,key):
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))")
    tab=page.locator("#"+key+"Tab")
    if tab.is_visible():
        tab.click()
    else:
        page.get_by_role("button",name="More views",exact=True).click()
        page.locator("#demoViews").get_by_role("button",name=tab.text_content(),exact=True).click()
    expect(tab).to_have_attribute("aria-pressed","true")
    expect(tab).to_be_visible()
    assert page.locator("#workspaceTabs").evaluate("e=>e.scrollWidth<=e.clientWidth+1")

def check_completion(browser,files):
    for width,touch in [(1366,False),(820,True),(390,True)]:
        page=open_demo(browser,files,width,touch,"/?example=project#tasks")
        find=page.locator
        row=find('.job[data-task="revoke"]')
        toggle=row.get_by_role("checkbox")
        expect(toggle).to_have_accessible_name("Complete Check a revoked editor’s access")
        expect(toggle).not_to_be_checked()
        expect(find(".job:is(.gate,.session) .taskComplete")).to_have_count(0)
        progress=find(".group").filter(has=row).locator(".fold")
        expect(progress).to_have_attribute("aria-description","1 of 3 tasks complete")
        if touch:
            box=toggle.bounding_box()
            assert min(box["width"],box["height"])>=44
            toggle.tap()
        else:
            toggle.click()
            expect(toggle).to_be_focused()
        expect(find("#panel")).to_be_hidden()
        expect(row.locator(".badge")).to_have_text("Done")
        expect(progress).to_have_attribute("aria-description","2 of 3 tasks complete")
        page.reload()
        expect(toggle).to_be_checked()
        row.locator(".taskTitle").click()
        expect(find("#panel.taskReview")).to_be_visible()
        expect(find("#panel").get_by_role("button",name="Next task")).to_be_visible()
        expect(find("#panel")).to_contain_text("Task details")
        page.keyboard.press("Escape")
        # The dialog's close event returns focus to the task row.
        expect(row).to_be_focused()
        toggle.press("Space")
        expect(row.locator(".badge")).to_have_text("In progress")
        find("#undo").click()
        expect(toggle).to_be_checked()
        toggle.click()
        page.reload()
        expect(row.locator(".badge")).to_have_text("In progress")
        page.close()
    print("PASS one-click completion, progress, task sidebar, reopening and Undo on desktop and touch")

def check_personal(browser,files):
    for width,touch in [(1366,False),(390,True),(320,True)]:
        page=open_demo(browser,files,width,touch,"/?example=project#tasks")
        find=page.locator
        def switch(label):
            target=find(".spaceSwitch").get_by_role("link",name=label,exact=True)
            if touch:target.tap()
            else:target.click()
        def add(name):
            field=find(".personalAdd input")
            field.fill(name)
            if touch:find(".personalAdd button").tap()
            else:field.press("Enter")
        title="Pay for parking <today>"
        expect(find(".job .taskComplete").first).to_be_visible()
        assert find("#title").bounding_box()["width"]>=25
        assert find("header").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        switch("Personal")
        expect(page).to_have_url(origin+"/workspace?personal")
        expect(page.get_by_label("Add a personal task")).to_be_visible()
        expect(find("body > nav a")).to_have_text(["Overview","My tasks","Projects","Routines"])
        expect(find("body > nav [aria-current]")).to_have_text("Overview")
        expect(find(".overviewTop .createMenu summary")).to_have_text("+ New")
        expect(find(".overviewLayout .blockTop h2")).to_have_text(["My tasks","Projects","Daily routines","Summary"])
        expect(find(".teamProgress progress")).to_have_attribute("max","4")
        expect(find(".metric strong")).to_have_text(["5","2","1","1"])
        first,second=[find(".workBlock").nth(i).bounding_box()["y"] for i in range(2)]
        assert (first==second)==(width>800)
        expect(find(".workLine .taskComplete")).to_have_count(5)
        add("    ")
        expect(find(".personalRow")).to_have_count(5)
        add(title)
        task=find(".personalRow").filter(has_text=title)
        expect(task).to_have_count(1)
        expect(task.locator(".personalSource")).to_have_count(0)
        expect(find("dialog[open]")).to_have_count(0)
        page.get_by_role("button",name="Clear examples").click()
        expect(find(".personalRow")).to_have_count(1)
        toggle=task.get_by_role("checkbox")
        if touch:
            rect=toggle.bounding_box()
            assert min(rect["width"],rect["height"])>=44
            toggle.tap()
        else:toggle.press("Space")
        expect(toggle).to_be_checked()
        page.reload()
        expect(toggle).to_be_checked()
        toggle.click()
        expect(toggle).not_to_be_checked()
        page.get_by_role("button",name="Undo").click()
        expect(toggle).to_be_checked()
        expect(find(".metric strong")).to_have_text(["0","1","0","0"])
        find(".metric").filter(has_text="Completed tasks").click()
        expect(find(".switchView [aria-current]")).to_have_text("Done")
        expect(toggle).to_be_checked()
        page.get_by_role("link",name="Overview",exact=True).click()
        expect(find(".overviewLayout")).to_be_visible()
        switch("Work")
        expect(page).to_have_url(origin+"/?example=project#tasks")
        expect(find("#listTab")).to_have_attribute("aria-pressed","true")
        expect(find("body")).not_to_contain_text(title)
        expect(find(".job")).to_have_count(9)
        switch("Personal")
        expect(toggle).to_be_checked()
        find(".createMenu summary").click()
        page.get_by_role("link",name="New project",exact=True).click()
        expect(page.get_by_label("New project name")).to_be_focused()
        add("Weekend trip")
        page.get_by_role("link",name="Weekend trip",exact=True).click()
        expect(find("#ganttTab")).to_have_attribute("aria-pressed","true")
        expect(find("#title")).to_have_text("Weekend trip")
        expect(find(".spaceSwitch strong")).to_have_text("Personal")
        expect(find(".spaceSwitch strong")).to_be_visible()
        expect(find("#projectSettings")).to_have_accessible_name("Switch project, Weekend trip")
        assert find("#title").bounding_box()["width"]>=25
        assert find("header").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        expect(find("#onlineAction")).to_have_count(0)
        expect(find("#newPlan")).to_be_hidden()
        find("#addTask").click()
        page.get_by_label("Task name",exact=True).fill("Book a train")
        find("#panel .saveEdit").click()
        expect(find(".job .mark")).to_be_visible()
        view(page,"list")
        expect(find(".job .taskTitle")).to_have_text("Book a train")
        find(".job .taskComplete").click()
        page.reload()
        expect(find(".job .taskComplete")).to_be_checked()
        find(".portfolioLink").click()
        expect(find(".personalProjects progress")).to_have_attribute("value","1")
        page.get_by_role("link",name="Tasks for Weekend trip").click()
        expect(find("#listTab")).to_have_attribute("aria-pressed","true")
        find(".job .taskComplete").click()
        expect(find(".job .taskComplete")).not_to_be_checked()
        find(".demoHome").click()
        expect(find(".overviewLayout")).to_be_visible()
        page.get_by_role("link",name="Routines",exact=True).click()
        expect(page.get_by_label("New daily routine")).to_be_visible()
        add("Water the plants")
        expect(page.get_by_role("button",name="Water the plants",exact=True)).to_be_visible()
        page.get_by_role("link",name="My tasks").click()
        expect(page.get_by_label("Add a personal task")).to_be_visible()
        expect(find(".personalRow")).to_have_count(3)
        expect(find(".personalRow").filter(has_text="Book a train")).to_contain_text("Weekend trip")
        expect(find(".personalRow").filter(has_text="Water the plants")).to_contain_text("Daily")
        if width>930:expect(find(".personalTasks.listLabels")).to_be_visible()
        else:expect(find(".personalTasks .arrow").first).to_be_hidden()
        task.locator(".personalName").click()
        expect(find(".personalEditor")).to_be_visible()
        expect(find(".personalEditor select").first).to_have_value("")
        find(".personalEditor input").fill("Pay parking fee")
        find(".personalEditor .primary").click()
        expect(find(".personalRow").filter(has_text="Pay parking fee")).to_have_count(1)
        find(".switchView a").filter(has_text="Open").click()
        expect(find(".personalRow")).to_have_count(2)
        find(".switchView a").filter(has_text="Done").click()
        expect(find(".personalRow")).to_have_count(1)
        add("Pick up groceries")
        expect(find(".switchView [aria-current]")).to_have_text("All")
        expect(find(".personalRow")).to_have_count(4)
        page.get_by_role("link",name="Overview",exact=True).click()
        expect(find(".metric strong")).to_have_text(["3","1","1","1"])
        page.get_by_role("checkbox",name="Complete Book a train").click()
        expect(find(".teamProgress progress")).to_have_attribute("value","1")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        page.close()
    page=open_demo(browser,files,390,path="/workspace#portfolio")
    page.locator(".spaceSwitch a").click()
    expect(page.locator(".personalAdd")).to_be_visible()
    page.locator(".spaceSwitch a").click()
    expect(page).to_have_url(origin+"/workspace#portfolio")
    page.goto(origin+"/workspace?personal")
    page.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw Error('Unavailable')}})")
    page.reload()
    expect(page.locator(".personalFoot")).to_contain_text("Storage unavailable")
    page.get_by_label("Add a personal task").fill("Temporary")
    page.get_by_role("button",name="Add task",exact=True).click()
    expect(page.locator(".personalRow").filter(has_text="Temporary")).to_have_count(1)
    page.close()
    print("PASS Personal project Gantt and Tasks, title-only task, persistence, edits, optional groups, touch, return to Work and storage failure")

def check_personal_schedule(browser,files):
    page=open_demo(browser,files,1366,False,"/workspace?personal#projects")
    find=page.locator
    page.get_by_role("link",name="Gantt for Italy trip").click()
    expect(find("#ganttTab")).to_have_attribute("aria-pressed","true")
    expect(find("#onlineAction")).to_have_count(0)
    expect(find("#workspaceTabs button[id$=Tab]:visible")).to_have_text(["Overview","Gantt","Tasks","Calendar","Library"])
    find("#moreActions summary").click()
    find("#customizeTabs").click()
    expect(find(".workViews legend")).to_have_text("Project views")
    expect(find(".workViews")).not_to_contain_text("initiative")
    page.keyboard.press("Escape")
    view(page,"calendar")
    expect(find(".calGrid")).to_be_visible()
    find(".calDay:enabled").first.click()
    expect(find(".calDayList")).to_be_visible()
    page.keyboard.press("Escape")
    view(page,"gantt")
    row=find('.job[data-task="flights"]')
    mark=row.locator(".mark")
    expect(mark).to_be_visible()
    before=mark.bounding_box()
    x=before["x"]+before["width"]/2
    y=before["y"]+before["height"]/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+28,y,steps=6)
    page.mouse.up()
    expect(find("#panel")).to_be_hidden()
    moved=mark.bounding_box()["x"]
    assert moved>before["x"]+10
    page.reload()
    expect(mark).to_be_visible()
    assert abs(mark.bounding_box()["x"]-moved)<1
    view(page,"list")
    row.locator(".taskTitle").click()
    expect(find("#panel.taskReview")).to_be_visible()
    find("#panel .taskDetails > summary").click()
    page.get_by_label("Task name",exact=True).fill("Choose flights")
    find("#panel .saveEdit").click()
    expect(row.locator(".taskTitle")).to_have_text("Choose flights")
    row.locator(".taskComplete").click()
    find(".demoHome").click()
    expect(find(".teamProgress progress")).to_have_attribute("value","2")
    page.get_by_role("checkbox",name="Reopen Choose flights").click()
    find(".teamProgress").click()
    expect(find("#ganttTab")).to_have_attribute("aria-pressed","true")
    expect(mark).to_be_visible()
    view(page,"list")
    expect(row.locator(".badge")).to_have_text("In progress")
    find(".spaceSwitch a").click()
    expect(find(".overviewLayout")).to_be_visible()
    expect(find("body")).not_to_contain_text("Choose flights")
    page.goto(origin+"/?personal=unknown#gantt")
    expect(page.get_by_role("link",name="Back to Personal projects")).to_be_visible()
    page.close()
    print("PASS shared Work renderer for Personal, Gantt drag, dates, drawer, dashboard sync, missing project and Work isolation")

def check_dashboard(browser,files):
    page=open_demo(browser,files,390)
    find=page.locator
    expect(page).to_have_url(origin+"/workspace")
    expect(page).to_have_title("Overview · RUDI Workspace")
    expect(find("body > nav a")).to_have_text(["Overview","Portfolio","Team","Settings"])
    expect(find(".demoLogin")).to_have_attribute("href","https://workspace.learnrudi.com/")
    expect(find(".metric strong").first).to_have_text("3")
    expect(find(".teamProgress")).to_have_count(3)
    find(".workLine").first.click()
    expect(page.locator("#panel.taskReview #detail-title")).to_be_visible()
    page.keyboard.press("Escape")
    find(".demoHome").click()
    find(".metric").nth(2).click()
    expect(find("tbody .openPerson:visible")).to_have_count(10)
    page.get_by_role("link",name="Triage Agent",exact=True).click()
    expect(find("#panel")).to_contain_text("Triage Agent")
    expect(find("#panel .memberProfile")).to_contain_text("RUDI Router")
    page.keyboard.press("Escape")
    find(".demoHome").click()
    find("body > nav a[href='#settings']").click()
    page.get_by_label("My work for Inbox Coordinator").select_option("Avery Chen")
    expect(page.get_by_label("My work for Inbox Coordinator")).to_have_value("Avery Chen")
    find("body > nav a[href='#overview']").click()
    find("a[href='#my-work']").click()
    expect(find(".metric strong").first).to_have_text("3")
    find("a[href='#portfolio']").first.click()
    expect(find(".planRow")).to_have_count(3)
    views=page.get_by_role("combobox", name="Portfolio view", exact=True)
    expect(views.locator("option")).to_have_text(["List", "Gantt", "Library"])
    views.select_option("library")
    expect(find(".combinedLibrary .workBlock")).to_have_count(3)
    expect(find(".combinedLibrary")).to_contain_text("Inbox Coordinator job description")
    assert not find(".combinedLibrary a[href^='http']").count()
    page.reload()
    expect(find(".combinedLibrary .workBlock")).to_have_count(3)
    for width in (320,768,1280,390):
        page.set_viewport_size({"width":width,"height":820})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    views.select_option("list")
    page.get_by_role("button",name="Open search").click()
    page.get_by_label("Search initiatives").fill("not here")
    expect(find(".planList")).to_contain_text("No matching initiatives")
    page.get_by_role("button",name="Clear filters").click()
    for width in (320,375,390,768,820,1024,1180,1366):
        page.set_viewport_size({"width":width,"height":820})
        assert find("body > nav").evaluate("e=>e.scrollWidth<=e.clientWidth+1"),width
        if width<=930:
            expect(find(".viewPicker")).to_be_visible()
            expect(find(".portfolioHeading nav")).to_be_hidden()
        else:
            assert find(".portfolioHeading nav").evaluate("e=>e.scrollWidth<=e.clientWidth+1"),width
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    for kind in ("projects","operations","campaigns"):
        find('a[href="#'+kind+'"]').click()
        expect(find(".planRow")).to_have_count(1)
    find(".planName").click()
    expect(find("#overviewTab")).to_have_attribute("aria-pressed","true")
    expect(find("body > #exampleNav")).to_have_count(0)
    for width in (768,820,1180,390,320):
        page.set_viewport_size({"width":width,"height":820})
        for key in ("pipeline","library","overview"):
            view(page,key)
    find(".portfolioLink").click()
    expect(page).to_have_url(origin+"/workspace#portfolio")
    find("body > nav a[href='#overview']").click()
    find(".createMenu summary").click()
    find(".createMenu").get_by_role("link",name="New operation").click()
    page.get_by_label("Operation name",exact=True).fill("Local demo draft")
    page.get_by_role("button",name="Create operation").click()
    expect(find("#title")).to_have_text("Local demo draft")
    find(".demoHome").click()
    expect(find(".metric strong").first).to_have_text("4")
    find(".metric").first.click()
    page.get_by_role("link",name="Local demo draft").click()
    expect(find("#title")).to_have_text("Local demo draft")
    page.close()
    page=open_demo(browser,files,390,path="/workspace#settings")
    page.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw Error('Unavailable')}})")
    page.reload()
    page.get_by_label("My work for Inbox Coordinator").select_option("Avery Chen")
    expect(page.get_by_role("status")).to_contain_text("Browser storage is unavailable")
    page.locator(".workspaceLink").click()
    expect(page.locator(".metric strong").first).to_have_text("3")
    page.close()
    print("PASS root and /workspace, overview, team, settings, portfolio, local drafts and responsive views")

def check_workspace_demo(browser,files):
    page=open_gallery(browser,files,390)
    find=page.locator
    expect(page).to_have_title("RUDI Workspace")
    expect(find(".exampleKind")).to_have_text(["Projects","Campaigns","Operations"])
    expect(find("#demoQueue a")).to_have_count(3)
    expect(find(".demoShortcuts a")).to_have_count(9)
    for width in (320,390,768,1360):
        page.set_viewport_size({"width":width,"height":810})
        assert find("#chart").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert find("#demoQueue").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    find("#startRole").click()
    page.get_by_label("Operation name",exact=True).fill("Daily intake")
    page.get_by_role("button",name="Create operation").click()
    expect(find("#title")).to_have_text("Daily intake")
    page.close()
    page=open_gallery(browser,files,320)
    find=page.locator
    for label,view in [("Team","team"),("Gantt","gantt"),("Library","library"),
                       ("Prospects","prospects"),("Sequences","sequences"),("Pipeline","pipeline"),
                       ("Tasks","list"),("Deliverables","deliverables"),("Analytics","analytics")]:
        find(".demoShortcuts").get_by_role("link",name=label,exact=True).click()
        expect(find("#"+view+"Tab")).to_have_attribute("aria-pressed","true")
        expect(find(".demoHome")).to_have_attribute("href","/workspace")
        assert find("#workspaceTabs").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        if label=="Library":
            page.get_by_label("Search library").fill("#88")
            expect(find(".libraryTitle")).to_have_count(1)
            find(".libraryTask").click()
            expect(page.get_by_label("Work item name")).to_have_value("Check a revoked editor’s access")
            page.keyboard.press("Escape")
        page.go_back()
    for index in range(3):
        task=find("#demoQueue strong").nth(index).inner_text()
        find("#demoQueue a").nth(index).click()
        expect(page.get_by_label("Work item name")).to_have_value(task)
        page.keyboard.press("Escape")
        page.go_back()
    page.close()
    print("PASS Workspace branding, new operation, sample shortcuts, linked release and attention tasks")

def check_profile(browser,files):
    page=open_gallery(browser,files,390)
    f=page.locator
    page.get_by_role("link",name="Open operation example").click()
    expect(f("#overview .projectOverview")).to_be_visible()
    expect(f("#overview .workstream").first).to_be_visible()
    panel=f("#panel")
    f("#accessSettings").click()
    expect(panel.locator(".connectionSummary")).to_contain_text("Supabase")
    panel.get_by_role("button",name="Manage connectors and data sources").click()
    panel.get_by_role("button",name="Add connector",exact=True).click()
    for provider in ("Gmail","Salesforce"):
        panel.get_by_role("button",name=provider,exact=True).click()
    panel.locator(".saveEdit").click()
    page.reload()
    f("#accessSettings").click()
    expect(panel.locator('.assignmentBadge[data-kind="connectors"]')).to_have_text(["Outlook","Supabase","Gmail","Salesforce"])
    page.keyboard.press("Escape")
    f("#teamTab").click()
    member=f('tr[data-name="Triage Agent"] .memberHeading')
    member.click()
    expect(panel.locator(".memberFacts")).to_contain_text("RUDI Router")
    expect(panel.locator(".memberFacts")).not_to_contain_text("Supabase")
    panel.get_by_role("button",name="Edit profile").click()
    expect(panel.get_by_role("button",name="Add connector")).to_have_count(0)
    panel.get_by_role("button",name="Add skill",exact=True).click()
    panel.get_by_role("button",name="Research",exact=True).click()
    panel.locator(".saveEdit").click()
    page.reload()
    member.click()
    expect(panel.locator(".memberFacts")).to_contain_text("Research")
    page.close()
    print("PASS operation settings, local-only connector changes and separate AI skills")

def check_button_sizes(browser,files):
    for width,touch in [(1440,False),(820,True),(390,True),(320,True)]:
        page=open_gallery(browser,files,width,touch)
        find=page.locator
        compact,standard,primary=(44,44,44) if touch else (28,32,36)
        def sizes(selector,height,one_row=False):
            boxes=find(selector).evaluate_all("""els=>els.filter(e=>e.offsetWidth).map(e=>{
                const r=e.getBoundingClientRect()
                return [e.id||e.className, e.offsetHeight, e.offsetWidth, Math.round(r.top)]
            })""")
            assert boxes and all(h==height and w>=height for _,h,w,_ in boxes),(width,selector,boxes)
            if one_row:
                assert len({box[3] for box in boxes})==1,(width,selector,boxes)
        sizes("#empty button",primary)
        page.get_by_role("link",name="Portfolio Gantt").click()
        find(".job:visible .name").first.click()
        sizes("#panel .editActions :is(button,a)",primary,True)
        find("#panel .openProject").click()
        find("#chart .job").first.wait_for()
        sizes("#accessSettings,#moreActions summary,#onlineAction",standard,True)
        sizes(".timeTools .step,#viewOptions,#workActions button",standard,True)
        sizes(".phaseAdd,.phaseRename",compact)
        find("#projectSettings").click()
        sizes("#projectMenu :is(button,a)",standard)
        page.keyboard.press("Escape")
        find(".job:visible .name").first.click()
        sizes("#panel .editActions button",primary,True)
        assert find("#panel").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        page.keyboard.press("Escape")
        view(page,"list")
        sizes(".statusCell button",compact)
        view(page,"library")
        sizes("#records .libraryAdd,#records .librarySwitch button,#records .libraryFilterToggle",standard,True)
        find(".libraryAdd").click()
        sizes("#records .libraryMenu .viewAction",standard)
        expect(find(".libraryMenu .viewAction")).to_have_text(["Upload file","Add link","New folder"])
        page.keyboard.press("Escape")
        find("#projectSettings").click()
        page.get_by_role("link",name="Reach hiring teams",exact=True).click()
        page.wait_for_url(origin+"/?example=campaign*")
        expect(find("#title")).to_have_text("Reach hiring teams")
        view(page,"prospects")
        sizes(".draftLink button",compact)
        page.close()
    print("PASS aligned drawer, toolbar, picker, campaign and task controls on desktop and touch")

def check_drawer(page,width):
    find=page.locator
    row=find(".job:visible").first
    grid=find("#scale").bounding_box()
    row.locator(".name").click()
    drawer=find("#panel.taskDrawer")
    expect(drawer.locator("h2")).to_have_text("Workstream details")
    expect(drawer.locator(".workLink")).to_have_count(3)
    expect(drawer.locator(".editField dd")).to_have_text([
        "Build the shared editor","3 of 3 done","Done","Jan 4, 2027","Jan 11, 2027"
    ])
    drawer.locator(".workLink").first.click()
    expect(drawer.locator(".editField dd").first).to_have_text("Define the handoff between people and AI teammates")
    expect(drawer.locator("input,select,textarea,form,.saveEdit,[contenteditable]")).to_have_count(0)
    expect(drawer.locator(".openProject")).to_have_attribute("href","/?example=project#gantt")
    assert drawer.evaluate("el=>el.scrollWidth<=el.clientWidth && el.offsetHeight===innerHeight")
    assert drawer.evaluate("el=>el.offsetWidth")==(width if width<=480 else 360)
    assert find("#scale").bounding_box()==grid
    drawer.get_by_role("button",name="Back to workstream").click()
    expect(drawer.locator("h2")).to_have_text("Workstream details")
    page.keyboard.press("Escape")
    expect(row).to_be_focused()

def check_portfolio_filters(browser,files):
    for width,height in [(1366,900),(768,1024),(1180,820),(540,820),(320,700)]:
        page=open_demo(browser,files,width,width<1300,"/workspace#portfolio")
        page.set_viewport_size({"width":width,"height":height})
        find=page.locator
        views=page.get_by_role("combobox",name="Portfolio view",exact=True)
        expect(find(".combinedViews")).to_have_count(0)
        for category,name in [("Campaigns","Reach hiring teams"),("Projects","Build RUDI Workspace"),("Operations","Inbox Coordinator")]:
            choose_type(page,category)
            for mode,selector in [("list",".planName"),("gantt",".timelineProject"),("library",".combinedLibrary h2")]:
                views.select_option(mode)
                expect(find(selector)).to_have_text([name])
                expect(find(".fullChart")).to_have_count(0)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),(width,mode)
        choose_type(page,"All Initiatives")
        expect(views).to_have_value("library")
        expect(find(".combinedLibrary h2")).to_have_count(3)
        group=find(".combinedLibrary .workBlock").first
        toggle=group.locator(".moreDocuments")
        expect(group.locator(".workLine:visible")).to_have_count(5)
        toggle.click()
        expect(toggle).to_have_attribute("aria-expanded","true")
        assert group.locator(".workLine:visible").count()>5
        toggle.click()
        expect(group.locator(".workLine:visible")).to_have_count(5)
        docs=page.get_by_label("Search document titles")
        assert docs.bounding_box()["width"]>=170,width
        docs.fill("job description")
        expect(find(".combinedLibrary h2")).to_have_text(["Inbox Coordinator"])
        page.get_by_label("Organize documents").select_option("title")
        expect(find(".combinedLibrary .workLine").first).to_contain_text("Inbox Coordinator")
        docs.fill("no such file")
        expect(find(".combinedLibrary .workLine")).to_have_count(0)
        page.get_by_role("button",name="Clear document search").click()
        expect(docs).to_have_value("")
        if width<=930:
            page.get_by_role("button",name="Open search").click()
        search=page.get_by_label("Search initiatives",exact=True)
        search.fill("hiring")
        for mode,selector in [("gantt",".timelineProject"),("library",".combinedLibrary h2"),("list",".planName")]:
            views.select_option(mode)
            expect(find(selector)).to_have_text(["Reach hiring teams"])
            expect(search).to_have_value("hiring")
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),(width,mode)
        page.go_back()
        expect(views).to_have_value("library")
        page.reload()
        expect(find(".combinedLibrary h2")).to_have_text(["Reach hiring teams"])
        search.fill("no matching initiative")
        expect(find(".combinedLibrary")).to_have_count(0)
        page.get_by_role("button",name="Clear filters").click()
        expect(find(".combinedLibrary h2")).to_have_count(3)
        page.close()
    print("PASS portfolio filters, document search, history and narrow layouts")

def check_portfolio(browser,files):
    page=open_gallery(browser,files,1280)
    find=page.locator
    page.get_by_role("link",name="Portfolio Gantt").click()
    page.wait_for_url(origin+"/portfolio")
    expect(find("#chart .group")).to_have_count(3)
    expect(find(".demoHome")).to_have_attribute("href","/workspace")
    expect(find(".demoLogin")).to_have_attribute("href","https://workspace.learnrudi.com/")
    expect(find("#workspaceTabs .portfolioLink")).to_have_attribute("aria-current","page")
    for width in (1280,820,390,375,320):
        page.set_viewport_size({"width":width,"height":800})
        assert find("#chart .group").count()==3, errors
        assert not find("#saveCopy,#addTask,#accessSettings").count()
        for mode in ("All tasks","Milestones","Workstreams"):
            page.get_by_role("button",name=mode,exact=True).click()
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),(width,mode)
            assert find(".job:visible").count()>=3
        assert find("#workspaceTabs").evaluate("el=>el.scrollWidth<=el.clientWidth+1"),width
        assert not find(".projectPicker").get_attribute("aria-pressed")
        check_drawer(page,width)
    find(".projectPicker").click()
    expect(find("#projectMenu .editBrief")).to_have_count(0)
    page.get_by_role("link",name="Build RUDI Workspace",exact=True).click()
    page.wait_for_url(origin+"/?example=project#gantt")
    assert find("#chart").is_visible()
    find("#projectSettings").click()
    page.get_by_role("link",name="Reach hiring teams",exact=True).click()
    page.wait_for_url(origin+"/?example=campaign#gantt")
    assert find("#chart").is_visible()
    find("#projectSettings").click()
    find(".editBrief:is(button)").click()
    page.get_by_label("Campaign name",exact=True).fill("Local test campaign")
    find("#panel .saveEdit").click()
    find("#projectSettings").click()
    find("#projectMenu .allProjects").click()
    page.get_by_role("link",name="Open Local test campaign Gantt").wait_for()
    page.get_by_role("link",name="Open Inbox Coordinator Gantt").click()
    page.wait_for_url(origin+"/?example=role#gantt")
    assert find("#weekStart").input_value()==""
    assert find("#chart").is_visible()
    page.close()
    print("PASS portfolio, all modes, mobile project menu, local edits and return to Gantt")

def exercise(page):
    f=page.locator
    page.get_by_role("link",name="Open campaign example").click()
    expect(f("#overview .projectOverview .followRow")).to_have_count(3)
    assert "Drew Bell" in f(".followRow").first.inner_text()
    for width in (1280,900,780,681,390,320):
        page.set_viewport_size({"width":width,"height":800})
        for key in ("overview","prospects","sequences","pipeline"):
            view(page,key)
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
            assert f(".screen:visible").evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(width,key)
            if key!="overview":
                assert f("tbody tr.recordLine").count()==(2 if key=="sequences" else 4)
                assert f("tbody tr").evaluate_all("""rows=>rows.every(row=>{
                    const outer=row.getBoundingClientRect()
                    return [...row.cells].every(c=>{
                      const r=c.getBoundingClientRect()
                      return !r.width || r.left>=outer.left-1 && r.right<=outer.right+1
                    })
                })"""),(width,key)
    assert not f(".stageBar").count()
    stage=page.get_by_label("All stages",exact=True)
    assert "Qualified (2)" in stage.inner_text()
    stage.select_option("Qualified")
    assert f("tr.recordLine").count()==2
    stage.select_option("")
    page.get_by_label("Stage for Robin Ellis").select_option("Do not contact")
    f("#overviewTab").click()
    assert f(".followRow b").all_inner_texts()==["Drew Bell","Sky Miller","Avery Chen"]
    view(page,"prospects")
    page.get_by_role("button",name="View draft for Robin Ellis").click()
    assert "Do not contact" in f("#panel").inner_text()
    page.keyboard.press("Escape")
    view(page,"sequences")
    assert "Do not contact" in f(".sequences tbody").inner_text()
    page.get_by_label("Search sequences").fill("Avery")
    assert f("tr.recordLine").count()==1
    page.reload()
    view(page,"pipeline")
    assert page.get_by_label("Stage for Robin Ellis").input_value()=="Do not contact"
    print("PASS campaign tables, filters, follow-ups, draft warning and local persistence")

def check_isolation(browser,files,first):
    page=open_gallery(browser,files,390)
    for kind,tab in (("project","library"),("operation","list"),("campaign","pipeline")):
        page.get_by_role("link",name="Open "+kind+" example").click()
        page.wait_for_url(origin+"/?example="+("role" if kind=="operation" else kind)+"*")
        view(page,tab)
        assert page.locator("#"+tab+"Tab").get_attribute("aria-pressed")=="true"
        if kind=="campaign":
            assert page.get_by_label("Stage for Robin Ellis").input_value()=="Qualified"
        page.go_back()
    for confirm in (False,True):
        first.locator("#moreActions summary").click()
        first.once("dialog",lambda d:d.accept() if confirm else d.dismiss())
        first.get_by_role("button",name="Reset this example").click()
        if confirm:
            expect(first.get_by_label("Stage for Robin Ellis")).to_have_value("Qualified")
            expect(first.locator("#pipelineTab")).to_have_attribute("aria-pressed","true")
        assert first.get_by_label("Stage for Robin Ellis").input_value()==("Qualified" if confirm else "Do not contact")
    print("PASS separate anonymous sessions, three examples, reset and cancel")

def check_company_editor(page,slug):
    find=page.locator
    expect(find("#calendarTab")).to_be_visible()
    page.locator("#listTab").click()
    if slug=="archwell":
        find("#weekStart").select_option("")
    first=find(".taskTitle:visible").first
    expect(find(".axislead span")).to_have_text(["Assigned to"])
    expect(find(".job:visible .assigneeLabel").first).to_be_visible()
    expect(find(".roleLabel")).to_have_count(0)
    expect(page.get_by_label("Filter by role")).to_have_count(0)
    first.click()
    expect(find("#panel").get_by_label("Role",exact=True)).to_have_count(0)
    expect(find(".taskNotes textarea")).to_be_visible()
    expect(find(".taskDetails")).not_to_have_attribute("open","")
    expect(page.get_by_role("button",name="Add link",exact=True)).to_be_visible()
    page.get_by_role("button",name="Next task",exact=True).click()
    page.get_by_role("button",name="Previous task",exact=True).click()
    expect(page.get_by_role("button",name="Previous task",exact=True)).to_be_disabled()
    page.keyboard.press("Escape")
    meeting,start,zone=("Review open invoice exceptions","10:00","America/Chicago") if slug=="archwell" else ("Editorial kickoff","09:00","America/New_York")
    def open_meeting():
        find(".taskTitle:visible").filter(has_text=meeting).first.click()
        find(".taskDetails > summary").click()
        expect(page.get_by_label("Start time",exact=True)).to_have_value(start)
        expect(find(".meetingZone select")).to_have_value(zone)
    open_meeting()
    # Source references and demo-only meeting times must survive the same export.
    find("#panel .taskSources button").click()
    picker=find(".taskDocumentPicker")
    expect(picker).to_contain_text("Add connectors and data sources in Settings")
    picker.locator(".taskDocChoices label").last.locator("input").check()
    picker.locator(".saveEdit").click()
    expect(find("#panel .sourceFile")).to_have_count(1)
    notes=find(".taskNotes textarea")
    draft=notes.input_value()+" Local review."
    notes.fill(draft)
    find("#panel .saveEdit").click()
    page.reload()
    find("#listTab").click()
    if slug=="archwell":
        find("#weekStart").select_option("")
    open_meeting()
    expect(find("#panel .sourceFile")).to_have_count(1)
    expect(notes).to_have_value(draft)
    page.keyboard.press("Escape")
    find('[data-layout="board"]').click()
    find(".boardTitle").first.click()
    expect(find(".taskNotes textarea")).to_be_visible()
    page.keyboard.press("Escape")
    find("#ganttTab").click()
    expect(find("#chart")).to_be_visible()
    find("#moreActions summary").click()
    find("#customizeTabs").click()
    find(".workViews").get_by_label("Show Calendar",exact=True).check()
    find("#panel .saveEdit").click()
    find("#calendarTab").click()
    expect(find(".calGrid")).to_be_visible()
    find("#viewOptions").click()
    find('.scheduleSheet [data-control="agenda"]').click()
    page.keyboard.press("Escape")
    timed=find(".calOpen").filter(has_text=meeting).first
    label="10:00 AM – 10:30 AM · Chicago" if slug=="archwell" else "9:00 AM – 9:45 AM · New York"
    expect(timed.locator(".calKind")).to_have_text(label)
    timed.click()
    expect(notes).to_have_value(draft)
    page.keyboard.press("Escape")

def check_compact_library(page):
    find=page.locator
    for width in [768,390]:
        page.set_viewport_size({"width":width,"height":820})
        find("#teamTab").click()
        actions=find("#team .viewActions")
        assert abs(actions.bounding_box()["x"]-find("#team .directoryTools").bounding_box()["x"])<2
        find("#listTab").click()
        for button in find(".taskLayouts button:visible").all():
            assert button.evaluate("b=>b.offsetHeight>=44 && b.offsetWidth>=44")
        find("#libraryTab").click()
        for mode in ("list","grid"):
            find('.librarySwitch [data-view="'+mode+'"]').click()
            items=find(".libraryTable tbody tr" if mode=="list" else ".documentCard")
            expect(items).to_have_count(6)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
            invoice=items.filter(has_text="INV-1048 · Vendor invoice")
            picker=invoice.locator(".taskPicker")
            expect(picker).to_have_text("4 tasks")
            expect(invoice.locator(".libraryTask:visible")).to_have_count(0)
            before=invoice.bounding_box()["height"]
            if width==768:
                assert before<=(70 if mode=="list" else 220)
                if mode=="grid":
                    assert items.nth(0).bounding_box()["y"]==items.nth(2).bounding_box()["y"]
            picker.press("Enter")
            links=invoice.locator(".libraryTaskList:popover-open")
            expect(links.locator(".libraryTask")).to_have_count(4)
            expect(links.locator(".libraryTask").first).to_be_focused()
            assert invoice.bounding_box()["height"]==before
            assert links.evaluate("""e=>{
                const b=e.getBoundingClientRect()
                return b.left>=0 && b.top>=0 && b.right<=innerWidth && b.bottom<=innerHeight
            }""")
            page.keyboard.press("Escape")
            expect(picker).to_be_focused()
            picker.tap()
            links.get_by_role("button",name="Resolve the $240 delivery charge · Dec 29, 2026").click()
            expect(find("#detail-title")).to_have_text("Resolve the $240 delivery charge")
            expect(find("#weekStart")).to_have_value("2026-12-28")
            page.keyboard.press("Escape")
            find("#libraryTab").click()
    find('.librarySwitch [data-view=list]').click()
    print("PASS compact cards, columns, on-demand task navigation, touch targets and Team alignment")

def check_company_releases(browser, folder):
    run(["node","scripts/package-demo.mjs",folder,"--workspace-host"],cwd=root,check=True)
    host="https://demo.workspace.learnrudi.com"
    rules=(folder/"_headers").read_text()
    for slug,title in [("archwell","Accounts payable"),("blavity","Creator conference")]:
        url=host+"/"+slug
        block=rules.split("\n/"+slug+"\n")[1].split("\n/")[0]
        headers=dict(line.strip().split(": ",1) for line in block.splitlines() if ": " in line)
        assert "noindex" in headers["X-Robots-Tag"]
        page=browser.new_page(viewport={"width":390,"height":820},has_touch=True)
        page.on("pageerror",lambda err:errors.append(str(err)))
        def serve(route):
            if demo_script(route,host,folder):
                return
            if route.request.method!="GET" or route.request.url.split("?")[0]!=url:
                errors.append("Unexpected company request")
                return route.abort()
            route.fulfill(path=folder/(slug+".html"),headers=headers,content_type="text/html; charset=utf-8")
        page.route("**/*",serve)
        page.goto(url)
        expect(page.locator("#title")).to_have_text(title)
        page.reload()
        expect(page.locator("#title")).to_have_text(title)
        check_company_editor(page,slug)
        if slug=="archwell":
            check_compact_library(page)
            page.locator("#libraryTab").click()
            expect(page.locator('a[href="https://careers.archwellhealth.com/job/nashville/finance-accounts-payable-coordinator/46631/104985559360"]').first).to_be_visible()
            page.get_by_role("button",name="Preview Accounts Payable Coordinator · Role summary").click()
            expect(page.locator(".previewText")).to_contain_text("NetSuite")
        else:
            picker=page.get_by_label("Demo initiative")
            expect(picker).to_have_value("project")
            for kind,name in [("campaign","Conference sponsorships"),("operation","Editorial desk"),("project",title)]:
                picker.select_option(kind)
                expect(page.locator("#title")).to_have_text(name)
                expect(picker).to_have_value(kind)
        page.close()
    print("PASS branded company pages, reload, source posting and role summary")

with TemporaryDirectory() as temp,sync_playwright() as pw:
    files=Path(temp)/"site"
    if not online:
        run(["node","scripts/package-demo.mjs",files],cwd=root,check=True)
        assert sorted(f.name for f in files.iterdir() if f.suffix!=".js")==["404.html","_headers","index.html","portfolio.html","workspace.html"]
        assert sum("Cedar Bay Supply" in file.read_text() for file in files.glob("demo-*.js"))>=2
    browser=launch_chrome(pw)
    if not online:
        check_company_releases(browser,Path(temp)/"branded")
    check_completion(browser,files)
    check_personal(browser,files)
    check_personal_schedule(browser,files)
    check_dashboard(browser,files)
    check_workspace_demo(browser,files)
    check_profile(browser,files)
    check_button_sizes(browser,files)
    check_portfolio_filters(browser,files)
    check_portfolio(browser,files)
    first=open_gallery(browser,files,390)
    exercise(first)
    check_isolation(browser,files,first)
    assert not errors,errors
    browser.close()
    print("PASS static public demo with no outbound requests or script errors")
