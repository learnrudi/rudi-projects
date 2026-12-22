"""Check both editors against an isolated portal using synthetic identities."""
import json
from pathlib import Path
from subprocess import check_output
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
fixture = """
import {portalFixture} from './cloudflare/portal-fixture.mjs';
import {createPlan} from './src/plan.mjs';
const site=await portalFixture({mail:false});
try{
  const {db,client,editor,send,profile}=site;
  const owner=await db.prepare("SELECT email FROM members WHERE role='owner'").first();
  const project=createPlan("Private project for student training","2027-01");
  project.branding=profile.review.workspace.branding;
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES('training',?,'v2',?,1)")
    .bind(client,JSON.stringify(project)).run();
  await db.prepare("INSERT INTO members VALUES('training',?,'owner',1)").bind(owner.email).run();
  const second="/projects/training",pages={};
  for(const path of [editor,second]){
    const response=await send(path);
    pages[path]={html:await response.text(),csp:response.headers.get("Content-Security-Policy")};
  }
  console.log(JSON.stringify({pages,editor,second}));
}finally{await site.dispose()}
"""
data = json.loads(check_output(["node", "--eval", fixture], cwd=root, timeout=60))


def respond(route):
    page = data["pages"].get(urlsplit(route.request.url).path)
    if not page:
        route.fulfill(status=404)
        return
    route.fulfill(body=page["html"], content_type="text/html",
                  headers={"Content-Security-Policy": page["csp"]})


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    for width in (1440, 390, 320):
        page = browser.new_page(viewport={"width": width, "height": 840}, service_workers="block")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("**/*", respond)
        page.set_default_timeout(5000)
        page.goto("https://studio.example.org"+data["editor"]+"#gantt")
        picker = page.get_by_role("combobox", name="Switch project")
        for dest in ("second", "editor"):
            expect(picker).to_be_visible()
            picker.select_option(value=data[dest])
            page.wait_for_url("**"+data[dest]+"#gantt")
            expect(picker).to_be_visible()
            expect(page.locator("#chart")).to_be_visible()
            assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
            preview = page.get_by_text("Preview client view", exact=True)
            expect(preview).to_have_count(0 if dest == "second" else 1)
            if dest == "second":
                expect(page.locator("#title")).to_contain_text("Private project")
        assert not errors, errors
        print(width, "px, two-way project switch and Gantt navigation passed")
        page.close()
    browser.close()
