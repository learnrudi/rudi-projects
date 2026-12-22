"""Check both editors against an isolated portal using synthetic identities."""
import json
from pathlib import Path
from os import environ
from subprocess import check_output
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
fixture = """
import {portalFixture} from './cloudflare/portal-fixture.mjs';
import {createPlan} from './src/plan.mjs';
const site=await portalFixture({mail:false,shell:"#172738"});
try{
  const {db,client,editor,send,profile}=site;
  const owner=await db.prepare("SELECT email FROM members WHERE role='owner'").first();
  const project=createPlan("Private project for student training","2027-01");
  project.branding=profile.review.workspace.branding;
  const task={id:"start",kind:"work",name:"Plan workshops",group:"Course design",status:"Done",
    start:"2027-01-06",end:"2027-01-12",needs:[],notes:"",assignee:"",lead:""};
  project.tasks=[task,{...task,id:"gate",kind:"decision",name:"Design review",start:"2027-01-15",end:"2027-01-15"},
    {...task,id:"lesson",name:"Create lessons",group:"Materials",status:"In progress",start:"2027-01-10",end:"2027-01-22"},
    {...task,id:"launch",name:"Run classes",group:"Delivery",status:"Planned",start:"2027-01-25",end:"2027-02-08"}];
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES('training',?,'v2',?,1)")
    .bind(client,JSON.stringify(project)).run();
  await db.prepare("INSERT INTO members VALUES('training',?,'owner',1)").bind(owner.email).run();
  const second="/projects/training",pages={};
  const portfolio="/projects/portfolio/gantt";
  for(const path of [editor,second,portfolio]){
    const response=await send(path);
    pages[path]={html:await response.text(),csp:response.headers.get("Content-Security-Policy")};
  }
  console.log(JSON.stringify({pages,editor,second,portfolio}));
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
    for width in (1440, 768, 390, 320):
        page = browser.new_page(viewport={"width": width, "height": 840}, service_workers="block")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("**/*", respond)
        page.set_default_timeout(5000)
        page.goto("https://studio.example.org"+data["editor"]+"#gantt")
        picker = page.get_by_role("button", name="Switch project")
        menu = page.get_by_role("navigation", name="Project navigation")
        def switch_to(path):
            picker.click()
            expect(menu).to_be_visible()
            expect(menu.locator('[aria-current="page"]')).to_have_count(1)
            assert menu.evaluate("el => el.getBoundingClientRect().right <= innerWidth")
            menu.locator(f'a[href="{path}"]').click()

        picker.press("ArrowDown")
        expect(menu).to_be_visible()
        page.keyboard.press("Escape")
        expect(menu).to_be_hidden()
        picker.click()
        menu.get_by_role("button", name="Edit project brief and dates").click()
        expect(page.locator("#panel")).to_be_visible()
        page.keyboard.press("Escape")
        if environ.get("PORTFOLIO_SCREENSHOTS"):
            page.screenshot(path=f"output/editor-{width}.png")
        for dest in ("second", "editor"):
            expect(picker).to_be_visible()
            switch_to(data[dest]+"#gantt")
            page.wait_for_url("**"+data[dest]+"#gantt")
            expect(picker).to_be_visible()
            expect(page.locator("#chart")).to_be_visible()
            assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
            preview = page.get_by_text("Preview client view", exact=True)
            expect(preview).to_have_count(0 if dest == "second" else 1)
            if dest == "second":
                expect(page.locator("#title")).to_contain_text("Private project")
        axis_style = "el => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]"
        editor_axis = page.locator("#chart .axis").evaluate(axis_style)
        assert editor_axis == ["rgb(23, 39, 56)", "rgb(255, 255, 255)"]
        page.get_by_role("button", name="Tasks", exact=True).click()
        page.get_by_role("link", name="Portfolio", exact=True).click()
        page.wait_for_url("**"+data["portfolio"])
        expect(page.locator(".total")).to_have_count(2)
        assert page.locator("#chart .axis").evaluate(axis_style) == editor_axis
        assert page.locator("#calendar").evaluate(axis_style) == editor_axis
        assert page.locator("#calendar .month").last.evaluate(axis_style) == editor_axis
        expect(page.locator(".stream")).to_have_count(4)
        assert page.locator("#range").evaluate("el => el.offsetHeight <= 24")
        assert page.locator(".seq").evaluate_all("els => els.every(el => el.offsetHeight < 20)")
        assert page.locator("#workspaceTabs").evaluate("el => el.scrollWidth <= el.clientWidth+1")
        expect(page.locator(".projectDates").last).to_have_text("Jan 6 – Feb 8")
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
        assert page.locator("#chart").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        if environ.get("PORTFOLIO_SCREENSHOTS"):
            page.screenshot(path=f"output/portfolio-{width}.png")
            picker.click()
            expect(menu).to_be_visible()
            page.screenshot(path=f"output/menu-{width}.png")
            page.keyboard.press("Escape")
        page.get_by_role("button", name="Course design", exact=False).click()
        expect(page.locator(".taskName").filter(has_text="Plan workshops")).to_be_visible()
        page.get_by_role("button", name="All tasks", exact=True).click()
        expect(page.locator(".task")).to_have_count(5)
        page.get_by_role("button", name="Days", exact=True).click()
        assert page.locator("#chart").evaluate("el => el.scrollWidth > el.clientWidth")
        page.get_by_role("button", name="Fit portfolio", exact=True).click()
        page.get_by_role("button", name="Milestones", exact=True).click()
        expect(page.locator(".mark")).to_have_count(1)
        page.locator(".mark").click()
        expect(page.get_by_role("tooltip")).to_contain_text("Design review")
        page.locator("a.open").filter(has_text="Private project").click()
        page.wait_for_url("**"+data["second"]+"#gantt")
        expect(page.locator("#chart")).to_be_visible()
        switch_to(data["portfolio"])
        page.wait_for_url("**"+data["portfolio"])
        switch_to(data["editor"]+"#gantt")
        page.wait_for_url("**"+data["editor"]+"#gantt")
        expect(page.locator("#chart")).to_be_visible()
        assert not errors, errors
        print(width, "px, two-way project switch and Gantt navigation passed")
        page.close()
    browser.close()
