"""Check project reports, delivery editing and small-screen layouts with synthetic data."""
from pathlib import Path
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright, expect

from browser import launch_chrome
import os

root = Path(__file__).resolve().parents[1]
server = Popen(["node", "scripts/demo.mjs"], stdout=PIPE, text=True, cwd=root)
try:
    _, roadmap, projects, _ = [server.stdout.readline().strip() for _ in range(4)]
    with sync_playwright() as pw:
        browser = launch_chrome(pw)
        page = browser.new_page()
        page.set_default_timeout(4000)
        find = page.locator
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(projects)
        for width in (1280, 960, 768, 680, 390, 320):
            page.set_viewport_size({"width":width,"height":810})
            for key in ("analytics","deliverables","custom-decisions","library","team","overview"):
                find("#"+key+"Tab").click()
                view = find(".screen:visible")
                if os.getenv("PROJECTS_SHOTS") and width in (1280, 680, 320) and key in ("analytics","deliverables"):
                    page.screenshot(path=str(Path(os.environ["PROJECTS_SHOTS"])/(key+str(width)+".png")))
                assert view.evaluate("el=>el.scrollWidth<=el.clientWidth+1"), (key,width)
                if key == "deliverables" and width >= 960:
                    assert find(".deliveryTable tbody tr").first.bounding_box()["height"] < 46
        page.set_viewport_size({"width":1160,"height":810})
        find("#analyticsTab").click()
        assert find(".taskPie b").inner_text().endswith("%")
        assert find(".errorRate").inner_text()=="—"
        assert sum(int(x) for x in find(".dayBar b").all_inner_texts()) == 20
        picker=page.get_by_label("Group work by")
        assert "Role" not in picker.locator("option").all_text_contents()
        for value in ("Section","People and AI teammates","Assignee"):
            picker.select_option(value)
            assert find(".contributions tbody tr").count()>0
        find(".reviewList summary").click()
        find(".reviewList .activityRow").first.click()
        find("#panel .taskDetails > summary").click()
        page.get_by_label("Review outcome").select_option("error")
        page.get_by_label("Completed on").fill("2026-12-18")
        find("#panel .saveEdit").click()
        expect(find(".errorRate")).to_have_text("100%")
        page.reload()
        find("#analyticsTab").click()
        expect(find(".errorRate")).to_have_text("100%")
        find(".reviewList summary").click()
        find(".reviewList .activityRow").first.click()
        find("#panel .taskDetails > summary").click()
        expect(page.get_by_label("Completed on")).to_have_value("2026-12-18")
        page.get_by_label("Review outcome").select_option("correct")
        find("#panel .saveEdit").click()
        expect(find(".errorRate")).to_have_text("0%")
        find("#deliverablesTab").click()
        select=find(".deliveryTable .itemState select").first
        select.select_option("In review")
        find("#records .filters select").first.select_option("In review")
        assert find(".deliveryTable tbody tr").count()>0
        page.reload()
        find("#deliverablesTab").click()
        expect(select).to_have_value("In review")
        find(".itemTitle").first.click()
        expect(find("#panel")).to_be_visible()
        page.goto(roadmap)
        find("#analyticsTab").click()
        assert 1<=find(".dayBar").count()<=15
        assert not errors, errors
        print("PASS project Analytics, saved reviews, long timeline, compact delivery edits and six screen widths")
        browser.close()
finally:
    server.terminate()
    server.wait()
