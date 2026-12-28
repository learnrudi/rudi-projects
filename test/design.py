"""Regression checks for the shared header, action rail and lists in the example editor."""
from pathlib import Path
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright

from browser import launch_chrome
import os

def check_columns(pane, key, width):
    """A row can fit the viewport and still have missing or misaligned labels."""
    phone = width <= 680
    def labels(selector, expected):
        actual = pane.locator(selector).evaluate_all("""cells => cells.filter(cell =>
            cell.getClientRects().length && getComputedStyle(cell).clipPath === 'none'
        ).map(cell => cell.innerText.trim())""")
        assert actual == expected, (key, width, actual, expected)

    def aligned(head, row, fields):
        boxes = pane.evaluate("""(pane, args) => {
            const [heading, body, selectors] = args
            const starts = (parent, index) => selectors.map(pair =>
                pane.querySelector(parent).querySelector(pair[index]).getBoundingClientRect().left)
            return [starts(heading, 0), starts(body, 1)]
        }""", [head, row, fields])
        assert all(abs(h-v) <= 1 for h,v in zip(*boxes)), (key, width, boxes)

    if key == "overview":
        counts=[int(n) for n in pane.locator(".statusFilters b").all_inner_texts()]
        assert counts==[20,1,7,1], counts
        assert "20 of 29 done" in pane.locator(".progressToggle").get_attribute("aria-label")
        assert pane.locator('.overviewMembers [title*="10 tasks"]').count()>=1
        assert pane.locator(".workstream").count()==3
        for row in pane.locator(".workstream").all():
            meter=row.locator("progress")
            assert row.locator("small").inner_text()==meter.get_attribute("value")+"/"+meter.get_attribute("max")
    elif key == "team":
        table=pane.locator(".directoryTable")
        assert table.is_visible()
        assert pane.get_by_label("Sort team by").is_visible()==phone
        assert table.locator("thead button").first.is_visible()!=phone
        if not phone:
            labels("thead th",["Name","Type","Role","Supervisor","Access level","Tasks done"])
            for kind in ("human","agent"):
                fields=["personName","memberType","memberRole","supervisor","memberAccess","personProgress"]
                aligned("thead tr", f'tbody [data-type="{kind}"]',[("."+f, "."+f) for f in fields])
        assert pane.locator(".member .memberLoad").filter(has_text="1 blocked").count()>=1
    elif key in ("gantt", "list"):
        if phone:
            row = pane.locator(".job:visible").first
            assert row.locator(".roleLabel").is_hidden()
            person = row.locator(".assigneeLabel")
            assert person.is_visible()
            assert "Assigned to" not in person.evaluate("e=>getComputedStyle(e,'::before').content")
            if key == "list":
                assert pane.locator(".axis").is_hidden()
                dates = row.locator(".compactRange")
                assert dates.is_visible() and row.locator(".badge").is_visible()
                who, when = person.bounding_box(), dates.bounding_box()
                title, status = row.locator(".name").bounding_box(), row.locator(".badge").bounding_box()
                assert who["x"]+who["width"] <= when["x"]
                assert when["x"]+when["width"] <= status["x"]
                assert title["y"]+title["height"] <= min(who["y"],status["y"])+1
        else:
            compact = pane.locator("#viewOptions").is_visible()
            if compact:
                pane.locator("#viewOptions").click()
            assert pane.locator(".taskFilters #filter").is_visible()
            widths = pane.locator(".taskFilters select").evaluate_all("items=>items.map(el=>el.clientWidth)")
            assert all(w >= minimum for w,minimum in zip(widths,[82,65,94,80])), (key,width,widths)
            if compact:
                pane.locator(".sheetTitle button").click()
            labels(".axis #workLabel,.axislead span,.axis .listOnly",
                   ["Work item","Role","Assigned to"] + (["Start","Finish","Status"] if key=="list" else []))
            aligned(".axis", ".job", [(".axislead span:first-child",".roleLabel"),(".axislead span:last-child",".assigneeLabel")])
    elif key == "library":
        if phone:
            assert pane.locator(".libraryTable thead").first.evaluate("e=>getComputedStyle(e).clipPath!=='none'")
        else:
            labels(".libraryTable thead th", ["Document","Location",""])
            aligned("thead tr","tbody tr",[("th:nth-child(2)",".libraryFiling")])
        assert pane.locator("thead th[aria-label=Actions]").count()==1
    elif key == "custom-decisions":
        labels(".columnHead > span", ["Decision","Status","Notes"])
        aligned(".columnHead",".tabItem",[("span:first-child",".workLink"),("span:nth-child(2)",".decisionState"),("span:last-child",".noteToggle")])
    elif key == "deliverables":
        compact = width <= 780
        labels("thead th", ["Deliverable","Status"] if compact else ["Deliverable","Owner","Due","Status","Link"])
        aligned("thead tr","tbody tr",[("th:first-child","th"),("th:nth-child(4)",".itemState")])
        assert pane.locator(".itemOwner .fieldLabel").first.is_visible() == compact
        assert pane.locator(".itemDue .fieldLabel").first.is_visible() == compact
        if compact:
            assert pane.locator("tbody tr").evaluate_all("""rows=>rows.every(row => {
                const box = i => row.cells[i].getBoundingClientRect()
                return box(1).top >= box(0).bottom-1 && box(2).top >= box(3).bottom-1
            })""")
    elif key == "analytics":
        labels(".contributions thead th", ["Assignee","Done","Reviewed","Errors","Error rate"])
        active = ["Work item","Status"] if phone else ["Work item","Assigned to","Status","Dates"]
        labels(".activeWork .columnHead > span", active*2)
        pane.locator(".reviewList summary").click()
        labels(".reviewList .columnHead > span", ["Work item","Review outcome"] if phone else
               ["Work item","Assigned to","Finish date","Review outcome"])
        for group in (".activeWork", ".reviewList"):
            aligned(group+" .columnHead", group+" .activityRow", [(".activityState",".activityState")])
            assert pane.locator(group+" .activityOwner .fieldLabel").first.is_visible() == phone
        pane.locator(".reviewList summary").click()

def check_commands(page):
    find = page.locator
    trigger = find("#moreActions summary")
    for width,height in [(1280,800),(390,780),(320,680),(700,320)]:
        page.set_viewport_size({"width":width,"height":height})
        trigger.press("Enter")
        menu = find("#moreActions .commands")
        assert menu.evaluate("""e=>{
            const r=e.getBoundingClientRect()
            return r.left>=0 && r.bottom<=innerHeight && e.scrollWidth<=e.clientWidth
        }"""), width
        assert menu.locator(".commandLabel").all_text_contents()==["This plan","Save & export"]
        assert menu.locator("button:visible svg").count()==menu.locator("button:visible").count()
        assert not menu.locator(".workspaceHome").count()
        page.keyboard.press("Escape")
        assert menu.is_hidden() and trigger.evaluate("e=>e===document.activeElement")
        for command in ("workspaceSettings","customizeTabs"):
            trigger.click()
            find("#"+command).click()
            panel = find("#panel")
            assert panel.is_visible() and menu.is_hidden()
            if command=="customizeTabs":
                assert panel.locator(".columnHead span").all_text_contents()==["Show","Tab name","Order"]
                panel.locator(".tabAdd").click()
                assert panel.locator(".tabGrid").evaluate_all("""rows=>{
                    const col=e=>getComputedStyle(e).gridTemplateColumns
                    return rows.every(e=>col(e)===col(rows[0]) && e.scrollWidth<=e.clientWidth)
                }""")
                assert panel.locator(".tabName").last.bounding_box()["width"]>=100
                panel.locator(".tabRemove").last.click()
            else:
                assert panel.get_by_text("Header preview").is_visible()
            assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth"),(command,width)
            page.keyboard.press("Escape")
    print("PASS grouped More menu, keyboard, branding and tab grids at desktop and phone widths")


def check_phone(page, url):
    page.set_viewport_size({"width":390,"height":780})
    page.goto(url)
    find = page.locator
    strip = find("#workspaceTabs")
    strip.hover()
    page.mouse.wheel(270, 0)
    page.wait_for_function("document.getElementById('workspaceTabs').scrollLeft>100")
    assert page.evaluate("scrollX===0 && scrollY===0")
    find("#analyticsTab").click()
    find("#overviewTab").click()
    assert strip.evaluate("el=>el.scrollLeft<1")
    find("#libraryTab").click()
    brief = find(".libraryTable tbody tr").first
    assert brief.locator(".libraryTitle").inner_text()=="Project brief"
    assert brief.locator(".libraryTitle").count()==1 and brief.bounding_box()["height"]<95
    brief.get_by_role("button", name="Preview Project brief").click()
    with page.expect_download() as download:
        page.locator(".previewDownload").click()
    page.locator(".previewClose").click()
    assert download.value.suggested_filename.endswith(".md")
    brief.locator(".cardOptions").click()
    assert brief.locator(".libraryMove select").is_visible()
    assert brief.locator(".libraryMove").inner_text().startswith("Move to")
    for label in ("Edit","Remove"):
        assert brief.get_by_role("button",name=label,exact=True).is_visible()
    page.keyboard.press("Escape")
    find("#teamTab").click()
    owner = find("#team .member").filter(has_text="Project owner").first
    assert owner.locator(".memberAccess").is_hidden()
    drawer = find("#panel.memberDrawer")
    owner.locator(".memberHeading").click()
    assert drawer.get_by_text("Project owner",exact=True).is_visible() and "1 blocked" in drawer.inner_text()
    drawer.get_by_role("button",name="Close details").click()
    page.get_by_label("Filter by team type").select_option("Agent")
    agent = find("#team .member:visible").first
    agent.locator(".memberHeading").click()
    assert drawer.get_by_text("Brandon Z. Hoff",exact=True).is_visible()
    assert not drawer.get_by_text("Access level",exact=True).count()
    page.keyboard.press("Escape")
    assert find("#team .directorySort").is_visible()
    find("#ganttTab").click()
    find("#viewOptions").click()
    assert find(".scheduleSheet").evaluate("d=>d.open && d.scrollWidth<=d.clientWidth")
    if os.getenv("PROJECTS_SHOTS"):
        page.screenshot(path=str(Path(os.environ["PROJECTS_SHOTS"])/"options390.png"))
    status = page.get_by_label("Filter by status")
    status.select_option(label="Done")
    page.set_viewport_size({"width":768,"height":780})
    find(".scheduleSheet").wait_for(state="hidden")
    find("#viewOptions").click()
    assert status.is_visible() and status.input_value()=="Done"
    find(".sheetTitle button").click()
    page.set_viewport_size({"width":390,"height":780})
    find("#viewOptions").click()
    assert status.input_value()=="Done"
    find(".taskFilters button").click()
    find(".sheetTitle button").click()
    row = find(".job:visible").first
    bar = row.locator(".mark")
    original = row.locator(".when").inner_text()
    for edge,commit in (("start",False),("end",False),("move",False),("end",True)):
        target = bar if edge=="move" else bar.locator("[data-edge="+edge+"]")
        rect = target.bounding_box()
        x,y = rect["x"]+rect["width"]/2,rect["y"]+rect["height"]/2
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x+(-32 if edge=="start" else 36),y,steps=8)
        preview = row.locator(".when").inner_text()
        assert preview!=original and row.locator(".grip").count()==2
        assert (" – " in preview)==(edge!="move")
        if edge=="end" and os.getenv("PROJECTS_SHOTS"):
            page.screenshot(path=str(Path(os.environ["PROJECTS_SHOTS"])/"resize390.png"))
        if not commit:
            page.keyboard.press("Escape")
        page.mouse.up()
        assert find("#panel").is_hidden()
        assert row.locator(".when").inner_text()==(preview if commit else original)
    page.reload()
    find("#ganttTab").click()
    assert row.locator(".when").inner_text()==preview
    print("PASS mobile tab scroll, single document target, member drawer, filter rotation and bar resizing")

root = Path(__file__).resolve().parents[1]
demo = Popen(["node", "scripts/demo.mjs"], cwd=root, stdout=PIPE, text=True)
try:
    _, _, url, _, gallery = [demo.stdout.readline().strip() for _ in range(5)]
    with sync_playwright() as pw:
        browser = launch_chrome(pw)
        page = browser.new_page()
        page.set_default_timeout(3200)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url)
        find = page.locator
        for width in (1600, 1280, 1440, 1024, 890, 768, 681, 568, 511, 390, 320):
            page.set_viewport_size({"width":width,"height":810})
            nav = find("#workspaceTabs").bounding_box()
            for key in ("overview","team","library","custom-decisions","deliverables","analytics","gantt","list"):
                find("#"+key+"Tab").click()
                assert find("#workspaceTabs").bounding_box()==nav
                if width<=680:
                    assert nav["height"]==44
                    assert find("#title").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
                    assert find("#period").is_hidden()
                    assert find("#"+key+"Tab").evaluate("""el=>{
                        const t=el.getBoundingClientRect(), s=el.parentElement.getBoundingClientRect()
                        return t.left>=s.left-1 && t.right<=s.right+1
                    }""")
                assert not find("header :is(#addSection,#addTask):visible").count()
                assert find("header #moreActions summary").bounding_box()["width"]<=44
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                pane = find(".screen:visible,#schedule:visible")
                assert abs(pane.bounding_box()["x"]-nav["x"])<=1,(key,width)
                assert pane.evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(key,width)
                if os.getenv("PROJECTS_SHOTS") and width in (1280,768,390,320):
                    page.screenshot(path=str(Path(os.environ["PROJECTS_SHOTS"])/(key+str(width)+".png")))
                check_columns(pane, key, width)
                if key in ("gantt","list"):
                    assert find(".timeTools #addTask").is_visible()
                    assert find(".timeTools #addSection").is_visible()
                    continue
                heading = pane.locator(".viewHeading h2").bounding_box()
                if key=="overview":
                    assert pane.locator(".progressToggle").bounding_box()["x"]==heading["x"]
                    assert pane.locator(".overviewMembers").bounding_box()["x"]>=heading["x"]+heading["width"]
                    continue
                assert heading["width"]<=1 and heading["height"]<=1,(key,width,heading)
                for button in pane.locator(".viewActions button:visible").all():
                    box = button.bounding_box()
                    assert box["x"]>=nav["x"]-1,(key,width)
                    assert box["x"]+box["width"]<=width
                    assert button.evaluate("el=>getComputedStyle(el).backgroundColor")=="rgba(0, 0, 0, 0)"
                if key in ("library","deliverables","analytics"):
                    assert pane.locator("tbody tr").evaluate_all("""rows=>rows.every(row=>{
                        const box=row.getBoundingClientRect()
                        return Array.from(row.cells).every(cell=>{
                            const r=cell.getBoundingClientRect()
                            return !r.height || (r.bottom<=box.bottom+1 && r.right<=box.right+1 && r.top>=box.top-1)
                        })
                    })"""),("Cells must fit within each row",width,key)
                if key in ("library","deliverables","analytics") and width>=1024:
                    row = pane.locator("tbody tr").first.bounding_box()
                    low,high=(44,64) if key=="library" else (39,45)
                    assert low<=row["height"]<=high,(width,key,row)
            print("PASS column labels, alignment, controls and margins",width)
        for tab,label in (("team","Add person"),("team","Add AI teammate"),("library","Upload file"),
                          ("library","Add link"),("library","New folder"),("custom-decisions","Add item"),
                          ("deliverables","Add deliverable"),("overview","Edit brief"),("overview","Task Manager")):
            find("#"+tab+"Tab").click()
            if tab=="library": find(".libraryAdd").click()
            page.get_by_role("button",name=label,exact=True).click()
            assert find("#panel").is_visible(),label
            page.keyboard.press("Escape")
        check_commands(page)
        check_phone(page, url)
        touch=browser.new_page(has_touch=True,is_mobile=True,viewport={"width":390,"height":844})
        touch.set_default_timeout(4000)
        touch.on("pageerror",lambda error:errors.append(str(error)))
        touch.goto(url)
        for width in (320,390,507,560,680,681,768,820,1180,1366):
            touch.set_viewport_size({"width":width,"height":844})
            for tab in ("overview","team","library","custom-decisions","deliverables","analytics","gantt","list"):
                touch.locator("#"+tab+"Tab").tap()
                area=touch.locator(".screen:visible,#schedule:visible")
                assert area.evaluate("e=>e.scrollWidth<=e.clientWidth+1"),("touch",tab,width)
                assert area.locator(".viewFilters :is(input,select):visible").evaluate_all(
                    "els=>els.every(e=>e.offsetHeight>=44)"), (tab,width,"filter height")
                assert area.locator(".job .lead>*,.libraryOpen,.libraryFiling,.memberHeading,.tabItem,td,th").evaluate_all(
                    "els=>els.every(e=>!e.clientWidth || e.scrollWidth<=e.clientWidth+2)"), (tab,width,"clipped column")
                if tab=="overview":
                    area.locator(".progressToggle").tap()
                    assert area.locator(".statusFilters").is_visible()
                    assert area.locator(".statusFilters").evaluate("""strip=>{
                        const tops=Array.from(strip.children,e=>e.getBoundingClientRect().top)
                        return Math.max(...tops)-Math.min(...tops)<2
                    }"""),(width,"overview totals")
                    area.locator(".progressToggle").tap()
                if tab=="library" and width>680:
                    if not area.locator(".libraryTable a").count(): area.locator(".folderToggle").first.tap()
                    link=area.locator(".libraryTable a").first
                    assert link.evaluate("""a=>a.title===a.getAttribute('href') &&
                        a.innerText.includes(a.host) && a.scrollWidth<=a.clientWidth+1""")
                for target in touch.locator(".viewActions:visible button,#workActions:visible button,header #accessSettings,#moreActions summary").all():
                    rect=target.bounding_box()
                    assert min(rect["height"],rect["width"])>=44,(tab,width,rect)
            touch.locator("#addTask").tap()
            assert touch.locator("#panel").is_visible()
            touch.locator("#closeDetails").tap()
            touch.locator("#moreActions summary").tap()
            assert touch.locator("#saveCopy").is_visible()
            assert touch.locator(".commands button:visible").evaluate_all("items=>items.every(e=>e.offsetHeight>=44)")
            touch.locator("#moreActions summary").tap()
        print("PASS touch controls, task creation dialog and More menu")
        touch.set_viewport_size({"width":320,"height":720})
        touch.goto(gallery)
        for kind, tab in (("project","library"),("campaign","pipeline"),("operation","list")):
            touch.get_by_role("link",name="Open "+kind+" example").tap()
            touch.locator("#"+tab+"Tab").tap()
            assert touch.locator("#exampleNav [aria-current=page]").inner_text()==kind.title()
            assert touch.locator("#workspaceTabs").evaluate("e=>e.scrollWidth>e.clientWidth && e.clientHeight==44")
            assert touch.locator("header").evaluate("e=>e.scrollWidth<=e.clientWidth")
            assert touch.evaluate("document.documentElement.scrollWidth<=innerWidth")
            if os.getenv("PROJECTS_SHOTS"):
                touch.screenshot(path=str(Path(os.environ["PROJECTS_SHOTS"])/(kind+"-demo.png")))
            if kind=="operation":
                assert "example=role" in touch.url
                for width in (507,681,701,744,834,1024,1194):
                    touch.set_viewport_size({"width":width,"height":950})
                    touch.locator(".timeTools #weekStart").wait_for()
                    assert touch.locator(".timeTools").evaluate("e=>e.offsetHeight<=55 && e.scrollWidth<=e.clientWidth+1"),width
                    assert touch.locator("#chart,.listing .columns,.job .lead>*").evaluate_all(
                        "els=>els.every(e=>e.scrollWidth<=e.clientWidth+1)"),width
            touch.locator("#backToExamples").tap()
            touch.locator(".exampleGrid").wait_for(state="visible")
        print("PASS loopback demo gallery and phone navigation across Project, Campaign and Operation")
        assert not errors,errors
        browser.close()
finally:
    demo.terminate()
    demo.wait()
