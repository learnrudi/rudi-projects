"""Local browser regression test. No Cloudflare account, credentials or deployment."""
from pathlib import Path
import json
import sys
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root/"test"))
from browser import launch_chrome

server = Popen(["node", "--input-type=module", "-e", """
import {localServer} from './cloudflare/server.mjs';
import {prepare} from './cloudflare/request.mjs';
const server=localServer({email:"owner@example.org"},"fixture",async(operator,input)=>{
  const request=prepare(input,operator.email);
  if(input.reviewedWorker!=="sample-studio-workspace")throw Error("Unexpected Worker review");
  if(request.action==="portal"){
    if(request.members.length!==2||request.tabs.join(",")!=="overview,team"||!request.viewerURL||
      request.profile.review.workspace.team.length!==1||request.plan.branding.header!=="#20364c")
      throw Error("Wrong preview");
    return {url:request.url,viewerURL:request.viewerURL};
  }
  if(request.plan.type==="campaign"){
    if(request.members.length!==1||request.owner!==operator.email||!input.clientFolders)throw Error("Unexpected access");
    return {url:request.url,existing:false,folder:"workspace/initiatives/campaigns/outreach"};
  }
  if(request.members.length!==3)throw Error("Expected three grants");
  return {url:request.url,existing:false};
},()=>{},client=>({read:()=>client==="old-studio"?{resources:{companySubdomain:client}}:undefined}),process.argv[1]||null);
server.listen(0,"127.0.0.1",()=>console.log("http://127.0.0.1:"+server.address().port));
""", "sample-studio" if "--campaign" in sys.argv else ""], stdout=PIPE, text=True, cwd=root)
try:
    origin = server.stdout.readline().strip()
    with sync_playwright() as pw:
        browser = launch_chrome(pw)
        page = browser.new_page()
        page.set_default_timeout(4000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        assert page.request.get(origin+"/operator").status == 403
        assert page.request.get(origin+"/resources/old-studio").status == 403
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
        warning = "organization open" if "--campaign" in sys.argv else "protected"
        assert warning in page.locator("#warning").inner_text()
        expect(page.locator("#worker")).to_have_text("Reuse rudi-projects")
        if "--campaign" in sys.argv:
            response = page.request.get(origin+"/resources/old-studio", headers={"X-Launch-Session":"fixture"})
            assert response.status == 403
            expect(page.locator("#folderOption")).to_be_hidden()
        else:
            page.locator("#client").fill("Old Studio")
            expect(page.locator("#bucket")).to_have_text("Reuse old-studio-projects-files")
            expect(page.locator("#domain")).to_have_text("old-studio.learnrudi.com")
            expect(page.locator("#hostStyle")).to_be_disabled()
            expect(page.locator("#repoHint")).to_be_hidden()
            page.locator("#client").fill("RUDI")
        if "--campaign" in sys.argv:
            page.locator("#project").fill("")
            page.locator("#loadDraft summary").click()
            draft = dict(version=1, client="Sample Studio", project="Outreach", month="2027-01", mode="campaign")
            page.locator("#draft").fill(json.dumps(dict(draft, owner="other@example.org")))
            page.locator("#applyDraft").click()
            expect(page.locator("#draftError")).to_contain_text("format")
            page.locator("#draft").fill(json.dumps(draft))
            page.locator("#applyDraft").click()
            expect(page.locator("#owner")).to_have_value("owner@example.org")
            expect(page.locator("#domain")).to_have_text("sample-studio.learnrudi.com")
            expect(page.locator("#initiative")).to_have_value("campaign")
            expect(page.locator("#worker")).to_have_text("Create sample-studio-workspace")
            expect(page.locator("#bucket")).to_have_text("Create sample-studio-workspace-files")
            expect(page.locator("#repository")).to_have_text("sample-studio-workspace")
            page.locator("#review").check()
            expect(page.locator("#folderOption")).to_be_visible()
            page.locator("#folders").check()
            assert not page.locator("#review").is_checked()
            expect(page.locator("#folderPath")).to_contain_text("workspace/initiatives/campaigns/outreach")
            page.locator("#hostStyle").select_option("legacy")
            assert page.locator("#save").is_disabled()
            expect(page.locator("#domain")).to_have_text("sample-studio-projects.learnrudi.com")
            expect(page.locator("#folderOption")).to_be_hidden()
            page.locator("#hostStyle").select_option("short")
            page.locator("#folders").check()
            for width in (320,390,768,1280):
                page.set_viewport_size({"width":width,"height":780})
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
            page.locator("#review").check()
            page.locator("#save").click()
            expect(page.locator("#result")).to_have_attribute("href","https://sample-studio.learnrudi.com/projects/outreach")
            assert not errors, errors
            print("PASS owner-only outreach campaign handoff, refused extra fields, address review and 320–1280px")
            browser.close()
            sys.exit(0)
        page.locator("#mode").select_option("portal")
        page.locator("#client").fill("x" * 48)
        expect(page.locator("#warning")).to_contain_text("47 URL")
        assert page.locator("#save").is_disabled()
        page.locator("#client").fill("Sample Studio")
        page.locator("#project").fill("Design pilot")
        expect(page.locator("#db")).to_have_text("Create sample-studio-workspace-db")
        page.locator("#name").fill("Sample Owner")
        page.locator("#brief").fill("Initial brief")
        page.locator("#viewers").fill("reader@example.org")
        expect(page.locator("#writers")).to_be_hidden()
        expect(page.locator("#owner")).to_have_value("owner@example.org")
        expect(page.locator("#viewerAddress")).to_contain_text("sample-studio.learnrudi.com/design-pilot/")
        page.locator("#review").check()
        page.locator("#startTabs input[value=team]").check()
        assert not page.locator("#review").is_checked()
        for width in (320,390,768,1280):
            page.set_viewport_size({"width":width,"height":780})
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
        if "--portal" in sys.argv:
            project={"version":1,"edition":"example","plan":{"type":"project","name":"Example","month":"2026-12",
                "tasks":[],"team":[{"name":"Ariel","type":"human","role":"Lead"}]}}
            page.locator("#snapshot").set_input_files({"name":"example.json","mimeType":"application/json",
                "buffer":json.dumps(project).encode()})
            page.locator("#people summary").click()
            page.locator("#people input").check()
            expect(page.locator("#people summary")).to_contain_text("1 of 1 approved")
            page.locator("#review").check()
            page.locator("#save").click()
            page.locator("#result").wait_for()
            expect(page.locator("#viewerAddress")).to_contain_text("sample-studio.learnrudi.com/design-pilot/")
            assert not errors, errors
            print("PASS portal intake, approval reset, separate viewer address, owner and starting selections")
            browser.close()
            sys.exit(0)
        page.locator("#client").fill("RUDI")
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
        assert page.locator("#result").get_attribute("href")=="https://sample-studio.learnrudi.com/projects/design-pilot"
        assert not errors, errors
        browser.close()
        print("PASS operator session, protected pilot, layout 320–1280px, duplicate prevention, corrected launch and link")
finally:
    server.terminate()
    server.wait()
