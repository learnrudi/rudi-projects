"""Exercise the portal bundle against synthetic users, local storage and simulated mail."""
import json
from pathlib import Path
from subprocess import Popen, PIPE
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from browser import launch_chrome

ROOT=Path(__file__).resolve().parents[1]
BRIDGE="""
import {createInterface} from "node:readline";
import {portalFixture,owner,guest} from "./cloudflare/portal-fixture.mjs";
const f=await portalFixture();
const {origin,editor,shared,access}=f;
console.log(JSON.stringify({origin,editor,shared,access,owner,guest}));
try{
  for await(const line of createInterface({input:process.stdin})){
    const {path,email,body,from}=JSON.parse(line);
    const res=await f.send(path,email,body??undefined,email===owner?"owner":"guest",from);
    console.log(JSON.stringify({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()}));
  }
}finally{await f.dispose()}
"""


def exercise(browser,pipe,folder):
    setup=json.loads(pipe.stdout.readline())
    origin=setup["origin"]
    owner=setup["owner"]
    guest=setup["guest"]
    issues=[]
    posts=[]
    def invoke(path,email=owner,body=None,source=origin):
        request=dict(path=path,email=email,body=body,**{"from":source})
        if body is not None:posts.append(request)
        print(json.dumps(request),file=pipe.stdin,flush=True)
        return json.loads(pipe.stdout.readline())
    def roster():
        return json.loads(invoke(setup["access"])["body"])
    def page_for(email):
        context=browser.new_context(viewport={"width":1280,"height":1024},service_workers="block")
        context.set_default_timeout(6500)
        def intercept(route):
            req=route.request
            if not req.url.startswith(origin+"/"):
                issues.append("Unexpected external request")
                return route.abort()
            parts=urlsplit(req.url)
            path=parts.path+("?"+parts.query if parts.query else "")
            body=req.post_data_json if req.method=="POST" else None
            route.fulfill(**invoke(path,email,body,req.headers.get("origin")))
        context.route("**/*",intercept)
        context.on("page",lambda p:p.on("pageerror",lambda error:issues.append(str(error))))
        return context.new_page()
    before=roster()
    page=page_for(owner)
    page.goto(origin+setup["editor"]+"#team")
    box=page.locator("#panel")
    access=box.get_by_role("combobox",name="Project access",exact=True)
    send=box.get_by_role("checkbox",name="Send invite",exact=True)
    def button(name):
        return box.get_by_role("button",name=name,exact=True)
    def click(name):
        button(name).click()
    def add(name,email):
        page.get_by_role("button",name="Add person",exact=True).click()
        box.get_by_label("Name",exact=True).fill(name)
        box.get_by_label("Role",exact=True).fill("Producer")
        box.get_by_label("Sign-in email",exact=True).fill(email)
    def capture(name):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert box.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        if folder:
            folder.mkdir(parents=True,exist_ok=True)
            box.screenshot(path=folder/(name+".png"))
    def receipt(heading):
        box.get_by_role("heading",name=heading,exact=True).wait_for()
        url=box.get_by_label("Project link",exact=True).input_value()
        assert url==origin+setup["shared"]
        return url
    add("Casey Taylor",guest)
    access.wait_for()
    assert send.is_checked() and access.input_value()=="viewer"
    assert access.locator("option").all_text_contents()==["Team only","View only"]
    assert box.get_by_label("Overview",exact=True).input_value()=="view"
    click("Hide all")
    assert button("Save and send invite").is_disabled()
    for label in ["Team","Gantt"]:
        box.get_by_label(label,exact=True).select_option("view")
    assert "Only reviewed content" in box.inner_text()
    capture("portal-invite")
    box.get_by_label("Sign-in email",exact=True).fill("another@example.org")
    assert box.get_by_label("Overview",exact=True).input_value()=="view"
    assert box.get_by_label("Gantt",exact=True).input_value()=="hidden"
    click("Cancel")
    assert not posts and roster()==before
    add("Casey Taylor",guest)
    click("Hide all")
    for label in ["Team","Gantt"]:
        box.get_by_label(label,exact=True).select_option("view")
    click("Save and send invite")
    url=receipt("Invitation sent")
    capture("portal-receipt")
    click("Done")
    assert len(posts)==1 and posts[0]["body"]["sendInvite"] is True
    current=roster()
    assert [r for r in current["viewers"] if r["email"]!=guest]==before["viewers"]
    invited=page_for(guest)
    assert invited.goto(url).status==200
    saved=json.loads(invited.locator("#schedule-data").text_content())
    assert [k for k,v in saved["tabs"].items() if v=="view"]==["team","gantt"]
    assert "PRIVATE" not in invited.content() and guest not in invited.content()
    assert invoke(setup["shared"],"stranger@example.org")["status"]==403
    print("PASS one email invitation, cancellation, selected tabs, wrong account and ten unchanged viewers")
    page.set_viewport_size({"width":390,"height":844})
    page.reload()
    add("New Person",guest.upper())
    box.get_by_text("Already linked to Casey Taylor",exact=False).wait_for()
    assert button("Save member").is_disabled()
    click("Cancel")
    silent="silent@example.org"
    add("Jordan Bell",silent)
    send.uncheck()
    capture("portal-no-email-mobile")
    click("Grant access")
    assert receipt("Access granted")==url
    click("Done")
    assert len(posts)==2 and posts[-1]["body"]["sendInvite"] is False
    assert invoke(setup["shared"],silent)["status"]==200
    print("PASS duplicate protection and immediate access with no email on mobile")
    team="teamonly@example.org"
    add("Jamie Rivers","typo@example.org")
    access.select_option("none")
    box.get_by_label("Sign-in email",exact=True).fill(team)
    assert access.input_value()=="none"
    assert not send.is_visible()
    capture("portal-team-only-mobile")
    click("Add to team")
    page.get_by_text("Jamie Rivers",exact=True).first.wait_for()
    page.wait_for_function('()=>document.getElementById("storageNote").textContent.includes("Saved to Cloudflare")')
    assert len(posts)==3 and team not in json.dumps(posts[-1])
    assert invoke(setup["shared"],team)["status"]==403
    page.reload()
    page.get_by_text("Jamie Rivers",exact=True).first.wait_for()
    assert len(roster()["viewers"])==12
    print("PASS Team only saves name and role without a login, email or stored address")
    page.set_viewport_size({"width":320,"height":800})
    add("Robin Lake","undeliverable@example.org")
    capture("portal-compact")
    click("Save and send invite")
    assert receipt("Access saved, email unconfirmed")==url
    assert "Share project" not in box.inner_text()
    capture("portal-mail-failure")
    click("Done")
    assert len(posts)==4
    assert len(roster()["viewers"])==13
    assert invoke(setup["shared"],"undeliverable@example.org")["status"]==200
    assert not issues,issues
    print("PASS delivery failure reports saved access and a usable link without retrying")


if __name__=="__main__":
    with Popen(["node","-e",BRIDGE],cwd=ROOT,stdin=PIPE,stdout=PIPE,text=True) as proc:
        try:
            with sync_playwright() as playwright:
                browser=launch_chrome(playwright)
                exercise(browser,proc,Path(sys.argv[1]) if len(sys.argv)>1 else None)
                browser.close()
        finally:
            proc.stdin.close()
            assert proc.wait(timeout=12)==0
