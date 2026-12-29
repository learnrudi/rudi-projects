"""Exercise the compact project Overview with the real gallery and synthetic local plans."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright

from browser import launch_chrome

ROOT = Path(__file__).resolve().parents[1]


def fixture(count):
    return check_output(["node", "--input-type=module", "-e", """
        import {createPlan,encodePlan} from "./src/plan.mjs";
        import {build} from "./scripts/package.mjs";
        const p=createPlan("Quarterly release", "2027-01");
        p.objective="A long objective with the original wording preserved. ".repeat(10);
        p.team=[{type:"human",name:"Lee",access:{role:"viewer",tabs:{overview:"view"}}}];
        for(let i=0;i<Number(process.argv[1]);i++){
          p.tasks.push({id:"t"+i,kind:i>480?"decision":"work",group:"Stream "+i%12,
            name:"Task "+i+" "+"x".repeat(94),assignee:"Lee",lead:"",notes:"",
            start:"2027-01-15",end:"2027-01-15",status:i===0?"Blocked":i<201?"Done":"Planned",
            needs:i===201?["t0"]:[],...(i===202?{parentId:"t201",group:"Stream 9"}:{})});
        }
        if(p.tasks.length)p.deliverables=[{id:"first",name:"Release report",owner:"Lee",
          status:"In review",due:"2027-01-10",criteria:"Verify the release",notes:""}];
        process.stdout.write(build({mode:"editor",snapshot:encodePlan(p,"project-"+process.argv[1])}));
    """, str(count)], cwd=ROOT)


def check_gallery(page, url):
    page.goto(url)
    pane = page.locator("#overview")
    for width in (320, 390, 688, 1024, 1440):
        page.set_viewport_size({"width": width, "height": 790})
        assert pane.evaluate("e=>e.scrollWidth<=e.clientWidth")
        assert pane.locator(".progressToggle progress").evaluate("e=>e.value===4 && e.max===9 && e.offsetHeight<=5")
        assert pane.locator(".statusFilters").is_hidden()
        assert pane.locator(".overviewStatus").all_inner_texts()==["Active","Waiting"]
        assert pane.locator(".overviewDate time").all_inner_texts()==["Jan 20","Jan 21"]
        assert pane.locator(".detailPanel:visible").count()==0
        if width>=688:
            assert pane.evaluate("e=>e.scrollHeight<=e.clientHeight+1")
    pane.locator(".progressToggle").press("Enter")
    assert pane.locator(".statusFilter b").all_inner_texts()==["4","1","4","0"]
    assert pane.locator(".statusFilter").last.is_disabled()
    pane.get_by_role("button",name="1 Active",exact=True).click()
    assert page.locator("#listTab").get_attribute("aria-pressed")=="true"
    assert page.locator(".job:visible").count()==1
    page.locator("#overviewTab").click()
    pane.locator(".workstream").first.click()
    assert page.locator("#ganttTab").get_attribute("aria-pressed")=="true"
    assert page.locator("#filter").input_value()=="0"
    assert page.locator(".job:visible").count()==3
    page.locator("#overviewTab").click()
    pane.locator(".overviewDate").first.click()
    assert page.locator("#panel").get_by_label("Work item name").input_value()=="Walk through the inbox example"
    page.keyboard.press("Escape")
    pane.locator(".overviewRow").first.click()
    page.locator(".taskDetails > summary").click()
    page.locator("#panel select").filter(has=page.locator("option[value=Blocked]")).select_option("Done")
    page.locator("#panel .saveEdit").click()
    assert pane.locator(".progressToggle strong").inner_text()=="56%"
    assert pane.locator(".overviewStatus").first.inner_text()=="Ready"
    page.reload()
    assert pane.locator(".progressToggle strong").inner_text()=="56%"
    pane.get_by_role("button",name="Project brief",exact=True).click()
    assert "Success measure" in pane.locator("#overview-brief").inner_text()
    pane.get_by_role("button",name="Resources",exact=True).click()
    assert pane.locator("#overview-brief").is_hidden()
    pane.get_by_role("button",name="View project documents",exact=False).click()
    assert page.locator("#libraryTab").get_attribute("aria-pressed")=="true"
    print("PASS compact layout, filters, workstreams, dates, status change, save and disclosures")


def check_scale(page, folder):
    pane = page.locator("#overview")
    for count in (0,500):
        path = Path(folder, f"plan-{count}.html")
        path.write_bytes(fixture(count))
        page.goto(path.as_uri())
        if not count:
            assert pane.locator(".progressToggle").count()==0
            pane.get_by_role("button",name="Add your first task").click()
            assert page.locator("#panel .taskEditor").is_visible()
            page.keyboard.press("Escape")
            continue
        assert pane.locator(".progressToggle strong").inner_text()=="40%"
        assert pane.locator(".overviewStatus").all_inner_texts()[:2]==["Blocked","In review"]
        assert pane.locator(".overviewRow").count()==pane.locator(".overviewDate").count()==3
        assert pane.locator(".workstream").count()==3
        for width in (320,390,688,1280):
            page.set_viewport_size({"width":width,"height":800})
            assert pane.evaluate("e=>e.scrollWidth<=e.clientWidth"), width
        pane.locator(".overviewRow").nth(1).click()
        assert page.locator("#detail-title").inner_text()=="Edit deliverable"
        page.keyboard.press("Escape")
        pane.get_by_role("button",name="All 12",exact=True).click()
        assert pane.locator(".workstream").count()==12
        pane.locator(".overviewBlock").first.get_by_role("button",name="All ",exact=False).click()
        assert pane.locator(".overviewRow").count()>200
        assert "Task 202 " not in pane.inner_text(), "Child inherited an unfinished prerequisite"
        page.locator("#accessSettings").click()
        page.get_by_label("Preview as Lee").click()
        assert pane.locator(".overviewRow,.overviewDate,.progressToggle,.workstream,.overviewMembers").count()==0
        assert "Release report" not in pane.inner_text()
        assert pane.locator(".detailToggle").count()==1
    print("PASS empty and 500-task plans, priorities, inherited dependencies and hidden tabs")


if __name__=="__main__":
    with TemporaryDirectory() as folder, sync_playwright() as pw:
        browser=launch_chrome(pw)
        page=browser.new_page()
        page.set_default_timeout(6000)
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        check_gallery(page,(ROOT/"index.html").as_uri()+"?example=project")
        check_scale(page,folder)
        assert not errors, errors
        browser.close()
