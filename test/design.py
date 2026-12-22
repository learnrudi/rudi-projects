"""Regression checks for the shared header, action rail and lists in the example editor."""
from pathlib import Path
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright
import os

root = Path(__file__).resolve().parents[1]
demo = Popen(["node", "scripts/demo.mjs"], cwd=root, stdout=PIPE, text=True)
try:
    _, _, url = [demo.stdout.readline().strip() for _ in range(3)]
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
        assert not errors,errors
        browser.close()
finally:
    demo.terminate()
    demo.wait()
