"""Regression checks for the shared header, action rail and lists in the example editor."""
from pathlib import Path
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright
import os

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
    brief = find(".documentTable tbody tr").first
    assert brief.locator(".docName").inner_text()=="Project brief"
    assert brief.locator(".docTarget").is_hidden() and brief.bounding_box()["height"]<54
    with page.expect_download() as download:
        brief.get_by_role("button", name="Download Project brief").click()
    assert download.value.suggested_filename.endswith(".md")
    brief.locator(".docOptions").click()
    assert brief.locator(".filing select").is_visible() and brief.locator(".docActions").is_visible()
    find("#teamTab").click()
    owner = find("#team .member").first
    assert owner.locator(".memberAccess").is_hidden()
    owner.locator("summary").click()
    assert owner.locator(".memberAccess").is_visible() and "1 blocked" in owner.inner_text()
    find("#ganttTab").click()
    find("#viewOptions").click()
    assert find(".scheduleSheet").evaluate("d=>d.open && d.scrollWidth<=d.clientWidth")
    if os.getenv("PROJECTS_SHOTS"):
        page.screenshot(path=str(Path(os.environ["PROJECTS_SHOTS"])/"options390.png"))
    status = page.get_by_label("Filter by status")
    status.select_option(label="Done")
    page.set_viewport_size({"width":768,"height":780})
    find(".scheduleSheet").wait_for(state="hidden")
    assert status.is_visible() and status.input_value()=="Done"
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
    print("PASS mobile tab scroll, single document target, roster details, filter rotation and bar resizing")

root = Path(__file__).resolve().parents[1]
demo = Popen(["node", "scripts/demo.mjs"], cwd=root, stdout=PIPE, text=True)
try:
    _, _, url, _, gallery = [demo.stdout.readline().strip() for _ in range(5)]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = browser.new_page()
        page.set_default_timeout(3200)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url)
        find = page.locator
        for width in (1280, 1440, 1024, 890, 768, 681, 568, 511, 390, 320):
            page.set_viewport_size({"width":width,"height":810})
            nav = find("#workspaceTabs").bounding_box()
            top = None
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
                if key in ("gantt","list"):
                    assert find(".timeTools #addTask").is_visible()
                    assert find(".timeTools #addSection").is_visible()
                    continue
                heading = pane.locator(".viewHeading h2").bounding_box()
                top = top or heading["y"]
                assert abs(heading["y"]-top)<=1,(width,key,top,heading)
                for button in pane.locator(".viewActions button:visible").all():
                    box = button.bounding_box()
                    assert box["x"]>=heading["x"]+heading["width"],(key,width)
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
                    assert 39<=row["height"]<=45,(width,key,row)
            print("PASS shared controls and margins",width)
        for tab,label in (("team","Add human"),("team","Add agent"),("library","Upload file"),
                          ("library","Link document"),("library","New folder"),("custom-decisions","Add item"),
                          ("deliverables","Add deliverable"),("overview","Edit brief"),("overview","Task Manager")):
            find("#"+tab+"Tab").click()
            page.get_by_role("button",name=label,exact=True).click()
            assert find("#panel").is_visible(),label
            page.keyboard.press("Escape")
        check_phone(page, url)
        touch=browser.new_page(has_touch=True,is_mobile=True,viewport={"width":390,"height":844})
        touch.set_default_timeout(4000)
        touch.on("pageerror",lambda error:errors.append(str(error)))
        touch.goto(url)
        for width in (320,390,768):
            touch.set_viewport_size({"width":width,"height":844})
            for tab in ("overview","team","library","custom-decisions","deliverables","analytics","gantt","list"):
                touch.locator("#"+tab+"Tab").tap()
                area=touch.locator(".screen:visible,#schedule:visible")
                assert area.evaluate("e=>e.scrollWidth<=e.clientWidth+1"),("touch",tab,width)
                for target in touch.locator(".viewActions:visible button,#workActions:visible button,header #accessSettings,#moreActions summary").all():
                    rect=target.bounding_box()
                    assert min(rect["height"],rect["width"])>=44,(tab,width,rect)
            touch.locator("#addTask").tap()
            assert touch.locator("#panel").is_visible()
            touch.locator("#closeDetails").tap()
            touch.locator("#moreActions summary").tap()
            assert touch.locator("#saveCopy").is_visible()
            touch.locator("#moreActions summary").tap()
        print("PASS touch controls, task creation dialog and More menu")
        touch.set_viewport_size({"width":320,"height":720})
        touch.goto(gallery)
        for kind, tab in (("project","library"),("campaign","pipeline"),("role","list")):
            touch.get_by_role("link",name="Open "+kind+" example").tap()
            touch.locator("#"+tab+"Tab").tap()
            assert touch.locator("#exampleNav [aria-current=page]").inner_text()==kind.title()
            assert touch.locator("#workspaceTabs").evaluate("e=>e.scrollWidth>e.clientWidth && e.clientHeight==44")
            assert touch.locator("header").evaluate("e=>e.scrollWidth<=e.clientWidth")
            assert touch.evaluate("document.documentElement.scrollWidth<=innerWidth")
            if os.getenv("PROJECTS_SHOTS"):
                touch.screenshot(path=str(Path(os.environ["PROJECTS_SHOTS"])/(kind+"-demo.png")))
            touch.locator("#backToExamples").tap()
            touch.locator(".exampleGrid").wait_for(state="visible")
        print("PASS loopback demo gallery and phone navigation across Project, Campaign and Role")
        assert not errors,errors
        browser.close()
finally:
    demo.terminate()
    demo.wait()
