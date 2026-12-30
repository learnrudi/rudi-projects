"""Verify the same sidebar in the packaged editor and the reviewed export."""
import json
from pathlib import Path
from subprocess import check_output
from playwright.sync_api import sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
pages = check_output(["node", "--input-type=module", "-e", """
import {createPlan,encodePlan,updateTask} from "./src/plan.mjs";
import {build} from "./scripts/package.mjs";
let plan=createPlan("Spring launch","2027-02");
const profile={client:"Example",title:"Public schedule",updated:"2027-01-15",period:"Q1",activities:[]};
for (const id of ["a","b"]) {
  const row={id,kind:"work",team:"Design",group:"Launch",title:id==="a"?"Write brief":"Check draft"};
  plan=updateTask(plan,{id,kind:row.kind,group:row.group,name:row.title,assignee:"Ari",lead:"Legacy responsibility",
    status:"Planned",start:"2027-02-01",end:"2027-02-12",needs:id==="a"?[]:["a"],notes:"Private notes"});
  profile.activities.push(row);
}
const snapshot=encodePlan(plan,"sample");
console.log(JSON.stringify([build({mode:"editor",snapshot}),build({snapshot,profile})]));
"""], cwd=root)
with sync_playwright() as pw:
    browser=launch_chrome(pw)
    for editing, html in zip([True, False], json.loads(pages)):
        for width in (1440, 768, 420, 320):
            page=browser.new_page(viewport={"width":width,"height":720},reduced_motion="reduce")
            page.set_default_timeout(3000)
            errors=[]
            page.on("pageerror",lambda error: errors.append(str(error)))
            page.set_content(html)
            for tab in ["gantt","list"]:
                page.locator("#"+tab+"Tab").click()
                row=page.locator('[data-task="b"]')
                assert "Legacy responsibility" not in row.inner_text()
                assert not row.locator(".roleLabel").count()
                row.press("Enter")
                drawer=page.get_by_role("dialog")
                box=drawer.bounding_box()
                expected = (480 if width==1440 else 380) if editing else 360
                assert box["width"]==(width if width<=480 else expected),box
                assert box["height"]==720 and box["x"]+box["width"]==width,box
                assert drawer.evaluate("el=>el.scrollWidth<=el.clientWidth")
                if editing:
                    assert drawer.get_by_label("Notes",exact=True).input_value()=="Private notes"
                    assert drawer.locator(".saveEdit").is_visible()
                    assert not drawer.get_by_label("Role",exact=True).count()
                    assert drawer.get_by_label("Assigned to",exact=True).input_value()=="Ari"
                else:
                    assert not drawer.locator("input,textarea,select,form,[contenteditable]").count()
                    assert "Private notes" not in page.content()
                    assert "Legacy responsibility" not in page.content()
                    assert "Design" in drawer.inner_text()
                    drawer.get_by_role("button",name="Write brief",exact=False).click()
                    assert drawer.get_by_role("heading",name="Write brief",exact=True).is_visible()
                page.keyboard.press("Escape")
                page.wait_for_function("document.activeElement?.dataset.task==='b'")
            if editing:
                row.locator(".name").click()
                page.get_by_label("Notes",exact=True).fill("Saved locally")
                drawer.locator(".saveEdit").click()
                page.wait_for_function("document.activeElement?.dataset.task==='b'")
                row.locator(".name").click()
                assert drawer.get_by_label("Notes",exact=True).input_value()=="Saved locally"
                page.keyboard.press("Escape")
            assert not errors, errors
            page.close()
            print("PASS", "editor" if editing else "reviewed", width)
    browser.close()
