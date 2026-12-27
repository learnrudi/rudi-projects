"""Exercise the standalone editor in a disposable browser profile."""
from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import check_output
import base64
from playwright.sync_api import sync_playwright

from browser import launch_chrome


def settings(page):
    page.locator("#moreActions summary").click()
    page.get_by_role("button", name="Workspace settings").click()


def identity(page):
    settings(page)
    page.get_by_label("Workspace name").fill("Design office")
    page.get_by_label("Header color",exact=True).fill("#132137")
    page.get_by_label("Accent color",exact=True).fill("#006644")
    png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    page.get_by_label("Upload logo").set_input_files({"name":"logo.png","mimeType":"image/png","buffer":base64.b64decode(png)})
    page.locator(".brandSample img").wait_for()
    page.get_by_role("button", name="Save branding").click()
    page.reload()
    assert page.get_by_role("img", name="Design office").is_visible()
    assert page.locator("header").evaluate("h=>getComputedStyle(h,'::before').backgroundColor") == "rgb(19, 33, 55)"
    settings(page)
    page.get_by_label("Upload logo").set_input_files({"name":"bad.png","mimeType":"image/png","buffer":b"not an image"})
    page.locator(".editInfo.warning").wait_for()
    assert page.get_by_role("button",name="Save branding").is_disabled()
    page.keyboard.press("Escape")
    settings(page)
    page.get_by_role("button",name="Remove logo").click()
    page.get_by_role("button",name="Save branding").click()
    assert page.locator("header").get_by_text("Design office",exact=True).is_visible()
    settings(page)
    page.get_by_role("button",name="Restore default").click()
    assert page.get_by_role("img",name="RUDI",exact=True).is_visible()
    print("PASS saved workspace logo, colors, validation, name fallback and reset")


def library(page):
    page.get_by_role("button", name="Library", exact=True).click()
    page.get_by_role("button", name="Add", exact=True).click()
    page.get_by_role("button", name="New folder").click()
    page.get_by_label("Folder name").fill("Reviews")
    page.get_by_role("button",name="Create folder").click()
    page.get_by_role("button", name="Add", exact=True).click()
    page.get_by_role("button", name="Upload file").click()
    page.get_by_label("Choose file").set_input_files({"name":"example.txt","mimeType":"text/plain","buffer":b"sample"})
    page.get_by_role("button",name="Save file").click()
    page.get_by_role("button", name="Add", exact=True).click()
    page.get_by_role("button",name="Add link").click()
    page.get_by_label("Document title").fill("Deck")
    page.get_by_label("Document URL").fill("https://docs.google.com/presentation/d/sample")
    page.get_by_role("button",name="Save document").click()
    page.reload()
    assert page.locator("#libraryTab").get_attribute("aria-pressed")=="true"
    assert "Reviews" in page.locator("#records").inner_text()
    folder = page.get_by_role("button", name="Reviews folder, 1 file · 1 link")
    assert folder.get_attribute("aria-expanded") == "false"
    folder.click()
    assert page.locator("#records a").get_attribute("href").endswith("/d/sample")
    page.get_by_role("button",name="Preview example.txt").click()
    assert page.locator(".previewText").inner_text()=="sample"
    with page.expect_download() as download:
        page.locator(".previewDownload").click()
    page.keyboard.press("Escape")
    assert download.value.path().read_bytes()==b"sample"
    page.get_by_label("Search library").fill("Deck")
    assert not page.get_by_role("button",name="Preview example.txt").count()
    print("PASS file and document library, search and saved downloads")



def viewer(browser,folder):
    target=Path(folder,"review.html")
    target.write_bytes(check_output(["node","--input-type=module","-e", """
      import {build} from "./scripts/package.mjs";
      import {createPlan,encodePlan} from "./src/plan.mjs";
      const p=createPlan("Studio","2027-01");
      p.team=[{type:"human",name:"Alex",role:"Pilot lead"}];
      p.tasks=[{id:"test",kind:"work",name:"Private task",group:"Internal",needs:[],assignee:"",lead:"",notes:"",
        start:"2027-01-02",end:"2027-01-06",status:"In progress"}];
      const profile={title:"Pilot",client:"Studio",objective:"Run a pilot.",period:"Q1",updated:"2027-01-01",
        workspace:{team:p.team,documents:[{title:"Handbook",url:"https://example.org/book"}]},
        activities:[{id:"test",kind:"work",title:"Review",team:"Planning",group:"Launch"}]};
      process.stdout.write(build({snapshot:encodePlan(p,"studio"),profile}));
    """]))
    page=browser.new_page()
    page.set_default_timeout(2800)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(target.as_uri())
    assert page.locator("#workspaceTabs button:visible").all_text_contents()==["Overview","Team","Gantt","Tasks","Library"],errors
    assert not page.locator("#saveCopy,#addTask,#moreActions,.phaseAdd,.phaseRename,.grip,form").count()
    for width in (1280,390,320):
        page.set_viewport_size({"width":width,"height":700})
        page.locator("#overviewTab").click()
        pane=page.locator("#overview")
        assert pane.locator(".overviewStatus").inner_text()=="Active"
        if pane.locator("#overview-brief").is_hidden():
            pane.get_by_role("button",name="Project brief",exact=True).click()
        assert "Run a pilot." in pane.inner_text()
        pane.locator(".workstream",has_text="Launch").click()
        assert page.locator("#filter").input_value()=="0"
        page.locator("#listTab").click()
        assert page.locator(".job").is_visible()
        page.locator("#teamTab").click()
        assert "Pilot lead" in page.locator(".member").inner_text()
        page.locator("#libraryTab").click()
        assert page.locator("#records a").get_attribute("href")=="https://example.org/book"
        page.get_by_role("button",name="Preview Activity schedule").click()
        with page.expect_download() as doc:
            page.locator(".previewDownload").click()
        page.locator(".previewClose").click()
        text=doc.value.path().read_text()
        assert "Private task" not in text and "Review" in text
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not errors,errors
    page.close()
    print("PASS reviewed workspace tabs, navigation, team and downloads")

with TemporaryDirectory() as folder, sync_playwright() as p:
    target=Path(folder,"example.html")
    target.write_bytes(check_output(["node","--input-type=module","-e", """
      import {build} from "./scripts/package.mjs";
      import {createPlan,encodePlan} from "./src/plan.mjs";
      process.stdout.write(build({mode:"editor",snapshot:encodePlan(createPlan("Studio","2027-01"),"studio")}));
    """]))
    browser=launch_chrome(p)
    page=browser.new_page()
    page.set_default_timeout(2400)
    errors=[]
    page.on("pageerror",lambda err: errors.append(str(err)))
    page.goto(target.as_uri())
    identity(page)
    library(page)
    assert not errors,errors
    viewer(browser,folder)
    browser.close()
