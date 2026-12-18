"""Optional browser regression for the standalone editor. Requires Python Playwright and Chrome."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def fixture(kind, count):
    return check_output(["node", "--input-type=module", "-e", """
        import {createPlan, encodePlan, updateTask} from "./src/plan.mjs";
        import {build} from "./scripts/package.mjs";
        let p = createPlan("Design and engineering · quarterly plan", "2028-12", process.argv[1]);
        for(let n = 0; n < Number(process.argv[2]); ++n) {
          p = updateTask(p, {id:"t"+n, name:"Review milestone "+n, group:"Phase "+(n%4),
            kind:"work", assignee:"", lead:"Design", start:"2028-12-01", end:"2028-12-10",
            status:"Planned", notes:"", needs:[]});
        }
        process.stdout.write(build({mode:"editor", snapshot:encodePlan(p,"layout")}));
    """, kind, str(count)], cwd=ROOT)


def measure(page):
    return page.evaluate("""() => {
      const box = selector => {
        const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect();
        return [x,y,width,height].map(Math.round);
      };
      return {logo:box('.wordmark'), tabs:box('#workspaceTabs'), actions:box('.actions'),
              bar:box('header'), overflow:document.documentElement.scrollWidth > innerWidth};
    }""")


def check_schedule_surface(page):
    """Navigation and calendar marks remain distinct without a card around the rows."""
    framed = page.locator("#chart, #chart .axis, #chart .fold, #chart .job, #filter").evaluate_all("""
        nodes => nodes.filter(el => {
          const css = getComputedStyle(el);
          return css.boxShadow !== "none" || css.borderRadius !== "0px" ||
            ["Top", "Right", "Bottom", "Left"].some(side => css["border"+side+"Width"] !== "0px");
        }).map(el => el.id || el.className)
    """)
    assert not framed, ("Unexpected frame around schedule content", framed[:4])


def check_viewer(page, folder):
    path = Path(folder) / "viewer.html"
    path.write_bytes(check_output(["node", "--input-type=module", "-e", """
        import {createPlan, encodePlan} from "./src/plan.mjs";
        import {build} from "./scripts/package.mjs";
        const p = createPlan("Private project", "2028-01");
        const task = {id:"t", name:"Plan", group:"First", kind:"work", assignee:"",
          lead:"Team", start:"2028-01-01", end:"2028-01-01", status:"Planned", notes:"", needs:[]};
        p.tasks.push(task,{...task,id:"m",kind:"meeting"});
        const profile = {client:"Example team",title:"Launch plan",period:"Q1 2028",
          updated:"2027-12-19",objective:"Plan the launch.",activities:[
            {id:"t",title:"Plan",team:"Leads",group:"First",kind:"work"},{id:"m",kind:"meeting"}]};
        process.stdout.write(build({snapshot:encodePlan(p,"layout"),profile}));
    """], cwd=ROOT))
    page.goto(path.as_uri())
    for width in (1366, 390, 320):
        page.set_viewport_size({"width": width, "height": 768})
        assert not page.locator("#objective").is_visible(), "The brief pushes down the first activity"
        assert page.locator(".job").first.is_visible()
        check_schedule_surface(page)
        details = page.get_by_text("Details", exact=True)
        details.press("Enter")
        assert page.locator("#objective").inner_text() == "Plan the launch."
        assert page.locator("#dates time").is_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        details.press("Space")
        assert not page.locator("#dates").is_visible()
        assert page.locator(".job").first.bounding_box()["y"] < 768 / 3
    print("PASS compact schedule and keyboard access to the brief and reviews")


with TemporaryDirectory() as folder, sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome")
    page = browser.new_page()
    page.set_default_timeout(3000)
    check_viewer(page, folder)
    for kind, count in (("project", 26), ("campaign", 26), ("project", 0)):
        path = Path(folder) / (f"{kind}-{count}.html")
        path.write_bytes(fixture(kind, count))
        page.goto(path.as_uri())
        for width in (1440, 1024, 768, 390, 320):
            page.set_viewport_size({"width": width, "height": 800})
            page.locator("#overviewTab").click()
            assert page.get_by_text("Design and engineering · quarterly plan", exact=True).filter(visible=True).count() == 1, "Overview repeats the project title"
            assert page.locator("#overview").get_by_role("button", name="Edit brief").is_visible()
            if width == 390 and kind == "project":
                assert page.locator("#workspaceTabs").evaluate("el => el.scrollWidth <= el.clientWidth"), "Last project tab clipped"
            initial = measure(page)
            assert not page.locator("#exportPlan").is_visible(), "Secondary commands take up the header"
            assert initial["logo"][1] < initial["actions"][1]+initial["actions"][3]
            assert initial["actions"][1] < initial["logo"][1]+initial["logo"][3]
            more = page.get_by_text("More", exact=True)
            more.press("Enter")
            for command in ("exportPlan", "newPlan", "print", "saveCopy"):
                assert page.locator("#"+command).is_visible()
            page.keyboard.press("Escape")
            assert not page.locator("#print").is_visible()
            assert measure(page) == initial
            if width == 390 and kind == "project" and count:
                more.click()
                with page.expect_download() as download:
                    page.locator("#saveCopy").click()
                assert download.value.suggested_filename.endswith(".html")
                assert not page.locator("#saveCopy").is_visible()
            for tab in page.locator("#workspaceTabs button:visible").all():
                tab.click()
                if tab.get_attribute("id") in ("ganttTab", "listTab"):
                    check_schedule_surface(page)
                actual = measure(page)
                assert actual == initial, (kind, width, tab.inner_text(), initial, actual)
                assert actual["tabs"][3] == 44
                assert not actual["overflow"], (kind, width, actual)
                assert tab.get_attribute("aria-pressed") == "true"
                assert actual["tabs"][1] >= actual["actions"][1] + actual["actions"][3]
            print("PASS", kind, count, width, "px", initial["bar"])
    browser.close()
