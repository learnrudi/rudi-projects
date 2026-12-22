"""Local browser regression test. No Cloudflare account, credentials or deployment."""
from pathlib import Path
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
server = Popen(["node", "--input-type=module", "-e", """
import {localServer} from './cloudflare/server.mjs';
import {prepare} from './cloudflare/request.mjs';
const server=localServer({email:"owner@example.org"},"fixture",async(operator,input)=>{
  const request=prepare(input,operator.email);
  if(request.members.length!==3)throw Error("Expected three grants");
  return {url:request.url,existing:false};
});
server.listen(0,"127.0.0.1",()=>console.log("http://127.0.0.1:"+server.address().port));
"""], stdout=PIPE, text=True, cwd=root)
try:
    origin = server.stdout.readline().strip()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = browser.new_page()
        page.set_default_timeout(4000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        assert page.request.get(origin+"/operator").status == 403
        headers = {"X-Launch-Session":"fixture","Origin":"https://other.example.org"}
        assert page.request.post(origin+"/launch",headers=headers,data={}).status == 403
        page.goto(origin+"/#fixture")
        expect(page.locator("#owner")).to_have_value("owner@example.org")
        assert page.url == origin+"/"
        assert page.locator("#members").is_hidden()
        expect(page.locator("#accent")).to_have_value("")
        expect(page.locator("#mark")).to_be_visible()
        page.locator("#accent").select_option("#30569a")
        expect(page.locator("#brand")).to_be_visible()
        page.locator("#accent").select_option("")
        expect(page.locator("#mark")).to_be_visible()
        page.locator("#project").fill("Building RUDI Projects")
        assert page.locator("#save").is_disabled()
        assert "protected" in page.locator("#warning").inner_text()
        page.locator("#mode").select_option("create")
        page.locator("#client").fill("Sample Studio")
        page.locator("#project").fill("Design pilot")
        assert page.locator("#owner").input_value()==""
        page.locator("#name").fill("Sample Owner")
        page.locator("#owner").fill("lead@example.org")
        page.locator("#viewers").fill("viewer@example.org")
        page.locator("#contributors").fill("viewer@example.org")
        for width in (320,390,768,1280):
            page.set_viewport_size({"width":width,"height":780})
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
        page.locator("#review").check()
        page.locator("#save").click()
        expect(page.locator("#warning")).to_contain_text("unique member")
        assert page.locator("#save").is_disabled()
        page.locator("#contributors").fill("contributor@example.org")
        page.locator("#review").check()
        page.locator("#save").click()
        page.locator("#result").wait_for()
        assert page.locator("#result").get_attribute("href")=="https://sample-studio-projects.learnrudi.com/projects/design-pilot"
        assert not errors, errors
        browser.close()
        print("PASS operator session, protected pilot, layout 320–1280px, duplicate prevention, corrected launch and link")
finally:
    server.terminate()
    server.wait()
