"""Save against the loopback Worker. Only transient errors and lost replies are intercepted."""
import re
import subprocess
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit

root = Path(__file__).resolve().parent.parent
server = """import {localServer} from './cloudflare/local.mjs';
const http=await localServer();
console.log('http://127.0.0.1:'+http.address().port);
process.stdin.resume();
process.stdin.on('end',()=>http.close());"""
sample = """import {createPlan,encodePlan,validatePlan} from './src/plan.mjs';
const plan=createPlan('Boundary '+process.argv[1],'2027-01','campaign');
plan.team=[];
plan.tasks=[{id:'brief',name:'Check proposal',group:'Review',kind:'work',start:'2027-01-01',
  end:'2027-01-02',notes:'',assignee:'',lead:'',needs:[],status:'Planned'}];
plan.prospects=Array.from({length:360},(_,i)=>({id:'p'+i,name:'Lead '+i,company:'Example',notes:''}));
let remaining=1799000-Buffer.byteLength(JSON.stringify(validatePlan(plan)));
for(const row of plan.prospects){
  row.notes='x'.repeat(Math.min(remaining,5000));
  remaining-=row.notes.length;
}
if(remaining)throw Error('Fixture too small');
process.stdout.write(encodePlan(validatePlan(plan),'draft'));"""


def exercise(browser, origin, width, height, touch):
    page = browser.new_page(viewport={"width": width, "height": height}, has_touch=touch)
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.goto(origin + "/workspace/save")
    data = subprocess.check_output(["node", "-e", sample, str(width)], cwd=root)
    page.get_by_label("Import plan", exact=True).set_input_files(
        dict(name="sample.rudi.json", mimeType="application/json", buffer=data))
    page.get_by_role("button", name="Save private copy").click()
    path = page.get_by_role("link", name="Open campaign").get_attribute("href")
    url = origin + path
    page.goto(url + "#task-brief")
    panel = page.locator("#panel")
    notes = panel.get_by_label("Notes", exact=True)
    status = page.locator("#storageNote")
    retry = page.get_by_role("button", name="Retry save")
    writes = []
    page.on("request", lambda req: writes.append(req.post_data_json["revision"])
            if req.method == "POST" and req.url == url else None)

    title = page.locator('[data-task="brief"] .taskTitle:visible').first

    def edit(value):
        if not panel.is_visible():
            title.click()
        notes.fill(value)
        panel.locator(".saveEdit").click()
        expect(panel).to_be_hidden()

    def check_warning(message):
        expect(status).to_contain_text(message)
        expect(status).to_be_visible()
        assert status.evaluate("(el) => el.getBoundingClientRect().right <= innerWidth+1")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")

    def intercept(route):
        if route.request.method != "POST":
            return route.continue_()
        if mode == "drop":
            assert route.fetch().ok
            return route.abort()
        if mode == "deny":
            return route.fulfill(status=403)
        return route.fulfill(status=503, headers={"X-Workspace-Reference": "a"*32})

    edit("é"*800)
    check_warning("exceeds 1.8 MB")
    expect(status).to_contain_text(re.compile(r"Reference [0-9a-f]{32}"))
    title.click()
    expect(notes).to_have_value("é"*800)
    edit("Trimmed")
    check_warning("Saved. Near")
    assert len(writes) == 2 and writes[0] == writes[1]
    page.reload()
    expect(notes).to_have_value("Trimmed")
    mode = "outage"
    page.route(url, intercept)
    edit("Draft")
    check_warning("Save unconfirmed")
    expect(status).to_contain_text("a"*32)
    edit("Latest draft")
    expect(retry).to_be_visible()
    assert len(writes) == 3
    page.unroute(url, intercept)
    retry.click()
    check_warning("Saved. Near")
    assert len(writes) == 4 and writes[2] == writes[3] != writes[1]
    page.reload()
    expect(notes).to_have_value("Latest draft")

    # A commit followed by a lost response must never be silently replayed.
    mode = "drop"
    page.route(url, intercept)
    edit("Committed once")
    expect(retry).to_be_visible()
    page.unroute(url, intercept)
    retry.click()
    check_warning("shared plan changed")
    expect(retry).to_have_count(0)
    edit("Local after conflict")
    check_warning("shared plan changed")
    assert len(writes) == 6 and writes[4] == writes[5]
    page.once("dialog", lambda dialog: dialog.accept())
    page.reload()
    expect(notes).to_have_value("Committed once")
    mode = "deny"
    page.route(url, intercept)
    edit("Undelivered")
    check_warning("Editing access")
    expect(retry).to_have_count(0)
    edit("Still unsaved")
    check_warning("Editing access")
    assert len(writes) == 7
    assert not errors, errors
    print("PASS save recovery", width, height)
    page.close()


with subprocess.Popen(["node", "-e", server], cwd=root, stdin=subprocess.PIPE,
                      stdout=subprocess.PIPE, text=True) as worker:
    try:
        origin = worker.stdout.readline().strip()
        assert origin.startswith("http://127.0.0.1:")
        with sync_playwright() as playwright:
            for launch, width, height, touch in [
                (launch_chrome, 1280, 900, False), (launch_webkit, 768, 1024, True),
                (launch_webkit, 1180, 820, True), (launch_webkit, 540, 820, True),
                (launch_chrome, 390, 844, True)]:
                browser = launch(playwright)
                try:
                    exercise(browser, origin, width, height, touch)
                finally:
                    browser.close()
    finally:
        worker.stdin.close()
