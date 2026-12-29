"""Drive a new organization’s outreach editor against a local Worker only."""
import json
from pathlib import Path
from subprocess import PIPE, Popen
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "test"))
from browser import launch_chrome

bridge = """
import {fixture,owner} from "./cloudflare/workspace-fixture.mjs";
import {prepare} from "./cloudflare/request.mjs";
import {createInterface} from "node:readline";
const {plan,target}=prepare({client:"Sample Studio",companySubdomain:"sample-studio",
  action:"create",initiativeType:"campaign",project:"Outreach",month:"2027-01",owner,ownerName:"Owner"},owner);
const test=await fixture(undefined,{customer:target.client});
const origin="https://"+target.host;
await test.db.prepare("INSERT INTO projects(slug,client,revision,active,document) VALUES (?,?,?,1,?)")
  .bind(target.slug,target.client,"start",JSON.stringify(plan)).run();
await test.db.prepare("INSERT INTO members VALUES (?,?,'owner',1)").bind(target.slug,owner).run();
for await(const line of createInterface({input:process.stdin})){
  const {path,body}=JSON.parse(line);
  const response=await test.send(path,owner,body,origin,"pilot",null,null,origin);
  console.log(JSON.stringify({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()}));
}
await test.dispose();
"""


def exercise(browser, server):
    issues = []
    site = "https://sample-studio.learnrudi.com"
    page = browser.new_page(viewport={"width": 1280, "height": 850}, service_workers="block")
    page.set_default_timeout(15000)
    page.on("pageerror", lambda err: issues.append(str(err)))

    def intercept(route):
        request = route.request
        path = urlsplit(request.url).path
        if request.url != site + path or path not in ["/projects/outreach", "/projects/outreach/permissions"]:
            issues.append("Unexpected request "+request.method+" "+path)
            return route.abort()
        args = {"path": path}
        if request.method == "POST":
            assert path == "/projects/outreach"
            args["body"] = request.post_data_json
        print(json.dumps(args), file=server.stdin, flush=True)
        route.fulfill(**json.loads(server.stdout.readline()))

    def save():
        with page.expect_response(lambda res: res.request.method == "POST") as response:
            page.locator("#panel .saveEdit").click()
        assert response.value.status == 200
        assert response.value.json()['revision']

    page.route("**/*", intercept)
    page.goto(site + "/projects/outreach")
    page.locator("#prospectsTab").click()
    page.get_by_role("button", name="Add prospect", exact=True).click()
    panel = page.locator("#panel")
    panel.get_by_label("Name", exact=True).fill("Example Buyer")
    panel.get_by_label("Company", exact=True).fill("Example Studio")
    panel.get_by_label("Next action", exact=True).fill("Review introduction")
    panel.get_by_label("Follow-up date", exact=True).fill("2027-01-06")
    save()
    page.get_by_role("button", name="Draft sequence for Example Buyer").click()
    panel.get_by_label("Email body", exact=True).fill("Draft introduction for review")
    save()
    page.reload()
    for width in (1280, 390):
        page.set_viewport_size({"width": width, "height": 820})
        for key in ("prospects", "sequences", "pipeline"):
            page.locator("#" + key + "Tab").click()
            expect(page.locator("tr.recordLine:visible")).to_have_count(1)
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    expect(page.locator("tr.recordLine:visible")).to_contain_text("Example Buyer")
    assert not issues, issues
    print("PASS private campaign prospect, follow-up, draft, reload and pipeline at desktop and mobile widths")


with Popen(["node", "-e", bridge], cwd=root, stdin=PIPE, stdout=PIPE, text=True) as server:
    try:
        with sync_playwright() as pw:
            chrome = launch_chrome(pw)
            exercise(chrome, server)
            chrome.close()
    finally:
        server.stdin.close()
