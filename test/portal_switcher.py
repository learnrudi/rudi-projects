"""Check both editors against an isolated portal using synthetic identities."""
import json
from pathlib import Path
from os import environ
from subprocess import check_output
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome
from portfolio_controls import open_gantt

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
  for(const path of [editor,second,portfolio,"/projects/workspace/home"]){
    const response=await send(path);
    pages[path]={html:await response.text(),csp:response.headers.get("Content-Security-Policy")};
  }
  const large={};
  const writes=[];
  for(let i=3;i<=100;i++){
    const slug="work-"+i;
    const plan=createPlan("Program "+i,"2027-01");
    plan.branding=project.branding;
    plan.tasks=Array.from({length:25},(_,n)=>({...task,id:"t"+n,name:"Workshop "+n,group:"Module "+n%5}));
    writes.push(db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'v1',?,1)")
      .bind(slug,client,JSON.stringify(plan)),db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,owner.email));
  }
  await db.batch(writes);
  for(const path of [editor,"/projects/work-100",portfolio]){
    const response=await send(path);
    if(!response.ok)throw Error("Large portfolio fixture failed");
    large[path]={html:await response.text(),csp:response.headers.get("Content-Security-Policy")};
  }
  console.log(JSON.stringify({pages,editor,second,portfolio,large}));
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
    browser = launch_chrome(pw)
    for width in (1440, 1024, 768, 390, 320):
        page = browser.new_page(viewport={"width": width, "height": 840}, service_workers="block")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("**/*", respond)
        page.set_default_timeout(5000)
        page.goto("https://studio.example.org"+data["editor"]+"#gantt")
        picker = page.get_by_role("button", name="Switch initiative")
        menu = page.get_by_role("navigation", name="Initiative navigation")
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
        menu.get_by_role("button", name="Edit initiative brief and dates").click()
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
        axis_layout = "el => [el.getBoundingClientRect().x, el.offsetWidth, el.offsetHeight]"
        editor_scale = page.locator("#scale").evaluate(axis_layout)
        editor_bar = page.locator(".job .mark").first.evaluate("el => el.style.width")
        assert editor_axis == ["rgb(23, 39, 56)", "rgb(255, 255, 255)"]
        page.get_by_role("button", name="Tasks", exact=True).click()
        page.get_by_role("button", name="Choose an initiative").click()
        expect(menu).to_be_visible()
        expect(menu.get_by_role("searchbox")).to_have_count(0)
        page.keyboard.press("Escape")
        page.get_by_role("link", name="Portfolio", exact=True).click()
        page.wait_for_url("**/projects/workspace/home#portfolio")
        expect(page.locator(".planRow")).to_have_count(2)
        open_gantt(page)
        page.wait_for_url("**"+data["portfolio"])
        assert not errors, errors
        expect(page.locator("#chart .group")).to_have_count(2)
        assert page.locator("#chart .axis").evaluate(axis_style) == editor_axis
        assert page.locator("#scale").evaluate(axis_layout) == editor_scale
        if width > 680:
            # The sticky heading and row must stop before the first day of the calendar.
            for selector in ("#chart .axislead", "#chart .job .lead"):
                right = page.locator(selector).first.evaluate("el => el.getBoundingClientRect().right")
                assert abs(right - editor_scale[0]) < 0.1, (width, selector, right, editor_scale[0])
        assert page.locator(".parentTask .mark").first.evaluate("el => el.style.width") == editor_bar
        expect(page.locator("#months")).to_be_visible()
        expect(page.locator("#weeks")).to_be_visible()
        expect(page.locator(".parentTask .job")).to_have_count(4)
        expect(page.locator(".sectionTotal").last).to_contain_text("2/4")
        expect(page.locator(".job:visible")).to_have_count(4)
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
        assert page.locator("#chart").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        if environ.get("PORTFOLIO_SCREENSHOTS"):
            page.screenshot(path=f"output/portfolio-{width}.png")
            picker.click()
            expect(menu).to_be_visible()
            page.screenshot(path=f"output/menu-{width}.png")
            page.keyboard.press("Escape")

        def options():
            if page.locator("#viewOptions").is_visible():
                page.locator("#viewOptions").click()

        def close_options():
            sheet = page.locator(".scheduleSheet")
            if sheet.is_visible():
                sheet.get_by_role("button", name="Done", exact=True).click()

        def mode(label):
            button = page.get_by_role("button", name=label, exact=True)
            button.click()
            expect(button).to_have_attribute("aria-pressed", "true")

        chart = page.locator("#chart")
        start = chart.get_attribute("data-range-start")
        end = chart.get_attribute("data-range-end")
        marker = page.locator(".parentTask .mark.decision").last
        expect(marker).to_be_visible()
        page.locator('.taskFold[aria-label*="Course design"]').click()
        expect(page.locator(".taskTitle").filter(has_text="Plan workshops")).to_be_visible()
        position = "el => [el.style.left, el.style.width]"
        assert marker.evaluate(position) == page.locator(".subtask .mark.decision").last.evaluate(position)
        options()
        page.locator('[aria-label="Filter by status"]').select_option("In progress")
        close_options()
        expect(page.locator(".job:visible")).to_have_count(2)
        expect(page.locator(".matchCount")).to_have_text("1 of 5 work items")
        options()
        page.locator('[aria-label="Filter by status"]').select_option("")
        close_options()
        options()
        page.locator("#filter").select_option("1")
        close_options()
        mode("All tasks")
        expect(page.locator(".job:visible")).to_have_count(4)
        options()
        page.locator("#filter").select_option("all")
        close_options()
        expect(page.locator(".job:visible")).to_have_count(5)
        expect(page.locator(".grip, #saveCopy, #addTask")).to_have_count(0)
        if environ.get("PORTFOLIO_SCREENSHOTS"):
            page.screenshot(path=f"output/tasks-{width}.png")
        if not page.get_by_label("Timeline scale").is_visible():
            options()
        page.locator('[aria-label="Timeline scale"]').select_option("day")
        close_options()
        assert chart.evaluate("el => el.scrollWidth > el.clientWidth")
        mode("Milestones")
        expect(page.locator('[aria-label="Timeline scale"]')).to_have_value("day")
        if not page.get_by_label("Timeline scale").is_visible():
            options()
        page.get_by_role("button", name="Fit portfolio", exact=True).click()
        close_options()
        assert chart.get_attribute("data-range-start") == start
        assert chart.get_attribute("data-range-end") == end
        expect(page.locator(".job .mark")).to_have_count(1)
        expect(page.locator("#chart .emptySection").first).to_have_text("No milestones")
        page.locator(".job .name").click()
        expect(page.locator("#detail-title")).to_have_text("Work item details")
        drawer = page.locator("#panel")
        expect(drawer.locator(".editField dd")).to_have_text([
            "Design review", "Milestone", "Course design", "Jan 15, 2027", "Jan 15, 2027", "Done"
        ])
        expect(drawer.locator("input,select,textarea,form,.saveEdit")).to_have_count(0)
        expect(drawer.locator(".openProject")).to_have_attribute("href", data["second"]+"#gantt")
        page.keyboard.press("Escape")
        mode("Workstreams")
        expect(page.locator(".taskTitle").filter(has_text="Plan workshops")).to_be_visible()
        page.locator(".phaseHeading .openProject").last.click()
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
    data["pages"] = data["large"]
    page = browser.new_page(viewport={"width": 1440, "height": 840}, service_workers="block")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", respond)
    page.set_default_timeout(10000)
    page.goto("https://studio.example.org"+data["portfolio"])
    expect(page.locator("#rows .group")).to_have_count(100)
    assert not errors, errors
    print("100 projects, 2455 activities, browser load", page.evaluate("Math.round(performance.now())"), "ms")
    picker = page.get_by_role("button", name="Switch initiative")
    picker.click()
    menu = page.get_by_role("navigation", name="Initiative navigation")
    search = menu.get_by_role("searchbox", name="Search initiatives")
    expect(menu.locator(".projectList a")).to_have_count(100)
    expect(search).to_be_visible()
    search.fill("missing")
    expect(menu.get_by_text("No matching initiatives")).to_be_visible()
    expect(menu.locator(".projectList a:visible")).to_have_count(0)
    search.fill("PROGRAM 100")
    expect(menu.locator(".projectList a:visible")).to_have_count(1)
    search.press("ArrowDown")
    expect(menu.get_by_role("link", name="Program 100")).to_be_focused()
    page.keyboard.press("Enter")
    page.wait_for_url("**/projects/work-100#gantt")
    page.set_viewport_size({"width": 390, "height": 720})
    page.get_by_role("button", name="Choose an initiative").click()
    expect(search).to_have_value("")
    expect(menu.locator(".projectList a:visible")).to_have_count(100)
    assert menu.evaluate("el => el.getBoundingClientRect().bottom <= innerHeight")
    if environ.get("PORTFOLIO_SCREENSHOTS"):
        page.screenshot(path="output/large-menu.png")
    search.fill("Studio Launch")
    search.press("Enter")
    page.wait_for_url("**"+data["editor"]+"#gantt")
    expect(picker).to_be_visible()
    assert not errors, errors
    print("PASS search and keyboard navigation across 100 owner projects")
    browser.close()
