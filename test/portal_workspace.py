"""Run real portal pages offline with a reviewed viewer, a guest and the owner."""
import json
from pathlib import Path
from subprocess import Popen, PIPE
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome
from portfolio_controls import choose_type, view_sheet
from tablet_header import check_tablet_header

ROOT = Path(__file__).resolve().parents[1]
BRIDGE = """
import {createInterface} from "node:readline";
import {portalFixture,owner,guest} from "./cloudflare/portal-fixture.mjs";
const f=await portalFixture({companySubdomain:"example-studio"});
try{
  const {origin,view,shared,editor,viewers,db}=f;
  const actors={owner,view:viewers[0],guest};
  if(!(await f.grant({sendInvite:false})).ok)throw Error("Fixture grant failed");
  await db.prepare("DELETE FROM project_signin_links WHERE member='Teammate 10'").run();
  console.log(JSON.stringify({origin,view,shared,editor}));
  for await(const line of createInterface({input:process.stdin})){
    const {path,role,accept,tabs,body}=JSON.parse(line);
    if(tabs){
      await db.prepare("UPDATE viewer_access SET tabs=? WHERE email=? AND project=?")
        .bind(JSON.stringify(tabs),actors[role],f.slug).run();
      console.log("true");
      continue;
    }
    const res=await f.send(path,actors[role],body??undefined,role,origin,accept);
    console.log(JSON.stringify({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()}));
  }
}finally{await f.dispose()}
"""


def exercise(browser, pipe):
    site = json.loads(pipe.stdout.readline())
    origin = site["origin"]
    assert origin == "https://example-studio.learnrudi.com"
    errors = []

    def send(**msg):
        print(json.dumps(msg), file=pipe.stdin, flush=True)
        return json.loads(pipe.stdout.readline())

    def visit(role, path, width, touch=False):
        page = browser.new_page(viewport={"width": width, "height": 840}, service_workers="block",
                                has_touch=touch, is_mobile=touch)
        page.set_default_timeout(5000)
        page.on("pageerror", lambda e: errors.append(str(e)))

        def respond(route):
            req = route.request
            url = urlsplit(req.url)
            profile_post = role=="owner" and url.path=="/projects/workspace/profile" and req.method=="POST"
            if not req.url.startswith(origin + "/") or (req.method != "GET" and not profile_post) or url.query:
                errors.append("Unexpected request")
                return route.abort()
            route.fulfill(**send(role=role, path=url.path, accept=req.headers.get("accept"), body=req.post_data_json if profile_post else None))

        page.route("**/*", respond)
        page.goto(origin + path)
        return page

    def navigate(page, name):
        nav = page.get_by_role("navigation", name="Workspace", exact=True)
        expect(nav.locator("a")).to_have_text(["Overview", "Portfolio", "Team", "Settings"])
        tab = nav.get_by_role("link", name=name, exact=True)
        tab.press("Enter")
        expect(tab).to_have_attribute("aria-current", "page")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        assert not errors, errors

    for role, path in (("owner", site["editor"]), ("view", site["view"])):
        page = visit(role, path, 820, touch=True)
        check_tablet_header(page, editor=role == "owner")
        page.close()

    for width in (1280, 768, 390, 320):
        page = visit("view", site["view"], width)
        page.locator(".portfolioLink").click()
        page.wait_for_url(origin + "/workspace/#portfolio")
        expect(page.locator(".planRow")).to_have_count(1)
        expect(page.locator(".planRow")).to_contain_text("View only")
        if width<=930:
            page.locator(".planInfo").click()
            expect(page.locator(".planDetails")).to_be_visible()
            expect(page.locator(".planDetails select,.planDetails a")).to_have_count(0)
            page.locator(".planInfo").click()
        expect(page.locator(".ganttLink,.createActions,.projectPicker")).to_have_count(0)
        expect(page.locator("#brandName")).to_have_text("Example Studio")
        navigate(page, "Overview")
        page.get_by_role("button", name="Open tasks").click()
        page.locator("dialog[open] .workLine").click()
        expect(page.locator("#panel")).to_be_visible()
        page.go_back()
        navigate(page, "Team")
        page.locator(".openPerson").first.click()
        expect(page.locator("#teamTab")).to_have_attribute("aria-pressed", "true")
        page.go_back()
        navigate(page, "Settings")
        expect(page.locator(".accessRow")).to_contain_text("View only")
        expect(page.locator(".accessLinks,main button,.peopleSelect,.personalCard")).to_have_count(0)
        navigate(page, "Portfolio")
        if width<=930:
            sheet = view_sheet(page)
            expect(sheet.locator("select")).to_have_count(1)
            expect(sheet.get_by_role("link")).to_have_count(0)
            page.keyboard.press("Escape")
        for kind in ("Projects", "Campaigns", "Operations", "All Initiatives"):
            choose_type(page, kind)
            expect(page.locator(".planRow")).to_have_count(int(kind in ("Projects", "All Initiatives")))
        page.reload()
        page.locator(".planName").click()
        expect(page.locator("#ganttTab")).to_have_attribute("aria-pressed", "true")
        page.close()
        print("PASS reviewed workspace, keyboard, deep links and layout at", width)

    for tabs in (["tasks"], ["gantt"], ["tasks","gantt"]):
        send(role="view", tabs=tabs)
        page = visit("view", "/workspace/", 1280)
        page.get_by_role("button", name="Open tasks").click()
        page.locator("dialog[open] .workLine").click()
        expect(page.locator("#panel")).to_be_visible()
        active = "#listTab" if "tasks" in tabs else "#ganttTab"
        expect(page.locator(active)).to_have_attribute("aria-pressed", "true")
        page.keyboard.press("Escape")
        search = page.get_by_label("Search sections or tasks")
        for term in ("launch","site visit"):
            search.fill(term)
            expect(page.locator("#noMatches")).not_to_be_visible()
        search.fill("PRIVATE lead")
        expect(page.locator("#noMatches")).to_be_visible()
        page.close()

    page = visit("owner", site["editor"], 390)
    page.locator(".portfolioLink").click()
    expect(page.locator(".planRow")).to_contain_text("Owner")
    expect(page.locator(".ganttLink,.createActions")).to_have_count(0)
    navigate(page,"Settings")
    page.get_by_role("button", name="Link profile", exact=True).click()
    page.get_by_label("My team profile").select_option(label="Teammate 10")
    page.get_by_role("button",name="Confirm link").click()
    page.get_by_role("button",name="Unlink",exact=True).click()
    page.get_by_role("button",name="Unlink profile").click()
    expect(page.get_by_role("button",name="Link profile",exact=True)).to_be_visible()
    page.get_by_label("Manage people for").select_option(index=1)
    expect(page.get_by_text("You have full owner access.",exact=False)).to_be_visible()
    expect(page.locator(".peopleActions a")).to_have_count(3)
    expect(page.locator('a[href*="/members/"]')).to_have_count(0)
    page.locator("#accountMenu summary").click()
    page.locator("#openProfile").click()
    expect(page.locator("#profileEmail")).to_have_text("owner@example.org")
    page.get_by_label("Display name").fill("Test Owner")
    page.get_by_role("button",name="Save profile").click()
    expect(page.locator(".personalCard [role=status]")).to_have_text("Profile saved.")
    page.close()
    page = visit("guest", site["shared"], 390)
    page.locator(".portfolioLink").click()
    page.wait_for_url(origin + site["shared"] + "workspace#portfolio")
    expect(page.locator(".completion")).to_have_text("—")
    navigate(page, "Team")
    expect(page.locator(".openPerson")).to_have_count(10)
    send(role="guest", tabs=["library"])
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(page.locator(".openPerson")).to_have_count(0)
    expect(page.locator("main")).not_to_contain_text("Teammate")
    send(role="guest", tabs=[])
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(page.locator("body")).to_contain_text("No access")
    expect(page.locator("nav")).to_have_count(0)
    assert not errors, errors
    print("PASS single owner, guest isolation, permission refresh and revocation")


with Popen(["node", "--eval", BRIDGE], cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True) as bridge:
    try:
        with sync_playwright() as playwright:
            chrome = launch_chrome(playwright)
            exercise(chrome, bridge)
            chrome.close()
    finally:
        bridge.stdin.close()
