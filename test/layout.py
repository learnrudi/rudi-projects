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


with TemporaryDirectory() as folder, sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome")
    page = browser.new_page()
    page.set_default_timeout(3000)
    for kind, count in (("project", 26), ("campaign", 26), ("project", 0)):
        path = Path(folder) / (f"{kind}-{count}.html")
        path.write_bytes(fixture(kind, count))
        page.goto(path.as_uri())
        for width in (1440, 1024, 768, 390, 320):
            page.set_viewport_size({"width": width, "height": 800})
            page.locator("#overviewTab").click()
            initial = measure(page)
            for tab in page.locator("#workspaceTabs button:visible").all():
                tab.click()
                actual = measure(page)
                assert actual == initial, (kind, width, tab.inner_text(), initial, actual)
                assert actual["tabs"][3] == 44
                assert not actual["overflow"], (kind, width, actual)
                assert tab.get_attribute("aria-pressed") == "true"
                assert actual["tabs"][1] >= actual["actions"][1] + actual["actions"][3]
            print("PASS", kind, count, width, "px", initial["bar"])
    browser.close()
