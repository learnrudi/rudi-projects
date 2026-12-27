"""Run the bundled owner page in Chrome against isolated Worker responses, including a revoked grant."""
import json
from os import environ
from pathlib import Path
from subprocess import check_output

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
fixture = """
import {fixture,owner,origin} from "./cloudflare/workspace-fixture.mjs";
import {createPlan} from "./src/plan.mjs";
import assert from "node:assert/strict";
const site=await fixture();
const {send,db}=site;
const path="/workspace/portfolio", source="/projects/permit-office";
const slug="w-"+"a".repeat(64);
const workspace="11111111-2222-4333-8444-555555555555";
const link={workspace,project:"city-office",task:"permit-1"};
const read=async(email=owner)=>send(path,email,undefined,origin,"online",undefined,"application/json");
const privateData=/11111111-2222|private notes|"workspace":|"source_id":/;
const task=(id,name,extra={})=>({id,name,group:"Work",kind:"work",start:"2027-01-05",end:"2027-01-05",
  notes:"private notes",lead:"",assignee:"",status:"Planned",needs:[],...extra});
async function project(id,name,tasks){
  const plan={...createPlan(name,"2027-01"),tasks};
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'one',?,1)")
    .bind(id,id===slug?"rudi-online":"rudi",JSON.stringify(plan)).run();
  await db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(id,owner).run();
}
async function response(result){
  assert.equal(result.status,200);
  assert.match(result.headers.get("Cache-Control"),/no-store/);
  return {body:await result.text(),csp:result.headers.get("Content-Security-Policy")};
}
try{
  await project("permit-office","City Permits",[task("permit-1","Permit granted",{kind:"decision"})]);
  await project("city-office","Other office",[task("permit-1","Unrelated decision")]);
  await project(slug,"Dock Repair",[task("repair","Repair the dock",{prerequisites:[link]})]);
  const bind=ws=>db.prepare("INSERT OR REPLACE INTO portfolio_sources VALUES('permit-office',?,'city-office')").bind(ws).run();
  const dock=data=>data.projects.find(p=>p.slug===slug).rows[0];
  // Even an exact slug and task collision in another workspace is insufficient.
  await bind("aaaaaaaa-2222-4333-8444-555555555555");
  const wrong=await (await read()).json();
  assert.equal(dock(wrong).unavailable,true);
  assert.equal(dock(wrong).requires,undefined);
  assert.doesNotMatch(JSON.stringify(wrong),/permit-1/);
  await bind(workspace);
  const active=await response(await send(path));
  const current=await response(await read());
  assert.doesNotMatch(current.body,privateData);
  const visible=JSON.parse(current.body);
  assert.deepEqual(dock(visible).requires,[[visible.projects.findIndex(p=>p.slug==="permit-office"),"permit-1"]]);
  const editor=await response(await send(source,owner,undefined,origin,"pilot"));
  assert.equal((await read("viewer@example.org")).status,403);
  await db.prepare("UPDATE members SET enabled=0 WHERE project='permit-office'").run();
  const withdrawn=await response(await read());
  assert.doesNotMatch(withdrawn.body,/City Permits|Permit granted|permit-1|permit-office/);
  assert.equal(dock(JSON.parse(withdrawn.body)).unavailable,true);
  assert.equal((await send(source,owner,undefined,origin,"pilot")).status,403);
  const limited=await response(await send(path));
  console.log(JSON.stringify({path,source,active,current,editor,withdrawn,limited}));
}finally{await site.dispose()}
"""
data = json.loads(check_output(["node", "--eval", fixture], cwd=root, timeout=60))
host = "https://portfolio.example.test"
url = host + data["path"]


def handle(route):
    if route.request.url == url:
        if snapshot == "denied":
            return route.fulfill(status=403, body="")
        if route.request.headers.get("accept") == "application/json":
            return route.fulfill(status=200, content_type="application/json", body=data[snapshot]["body"])
        entry = data["limited" if snapshot == "withdrawn" else "active"]
    elif route.request.url == host + data["source"]:
        entry = data["editor"]
    else:
        return route.abort()
    route.fulfill(status=200, content_type="text/html", body=entry["body"],
                  headers={"Content-Security-Policy": entry["csp"]})


with sync_playwright() as pw:
    browser = launch_chrome(pw)
    page = browser.new_page(viewport={"width": 1360, "height": 850})
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    snapshot = "current"
    page.route("**/*", handle)
    page.goto(url)
    tasks = page.get_by_role("button", name="All tasks", exact=True)
    tasks.click()
    for group in page.locator("#chart button.fold[aria-expanded=false]").all()[::-1]:
        group.click()
    row = page.locator(".job", has_text="Repair the dock")
    expect(row.locator(".portfolioHold")).to_contain_text("City Permits")
    expect(row.locator(".portfolioHold")).to_contain_text("Pending decision")
    expect(page.locator("#progress")).to_contain_text("1 open same-day handoff")
    row.locator("button.name").click()
    source = page.get_by_role("link", name="Open Permit granted in City Permits")
    expect(source).to_have_attribute("href", data["source"] + "#task-permit-1")
    source.click()
    expect(page.locator("#panel").get_by_label("Work item name")).to_have_value("Permit granted")
    page.goto(url)
    tasks.click()
    for group in page.locator("#chart button.fold[aria-expanded=false]").all()[::-1]:
        group.click()
    row.locator("button.name").click()
    expect(source).to_be_visible()
    snapshot = "withdrawn"
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(page.locator("#panel")).to_be_hidden()
    tasks.click()
    for group in page.locator("#chart button.fold[aria-expanded=false]").all()[::-1]:
        group.click()
    expect(row.locator(".portfolioHold")).to_contain_text("Unavailable")
    expect(row).not_to_contain_text("Pending decision")
    expect(page.locator("#progress")).not_to_contain_text("same-day")
    assert "City Permits" not in page.content() and "permit-1" not in page.content()
    row.locator("button.name").click()
    expect(page.locator(".portfolioEndpoint a")).to_have_count(0)
    if environ.get("PORTFOLIO_SCREENSHOTS"):
        page.screenshot(path=root / "output/playwright/portfolio/revoked.png", animations="disabled")
    snapshot = "denied"
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(page.locator("body")).to_contain_text("Portfolio unavailable")
    assert "Repair the dock" not in page.content()
    assert not errors, errors
    browser.close()
    print("PASS owner-only portfolio, duplicate IDs, deep link, revocation and redaction")
