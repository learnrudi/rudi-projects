"""Run real portal pages offline with a reviewed viewer, a guest and the owner."""
import base64
import json
import re
from pathlib import Path
from subprocess import Popen, PIPE
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit
from tablet_header import check_tablet_header

ROOT = Path(__file__).resolve().parents[1]
BRIDGE = """
import {createInterface} from "node:readline";
import {portalFixture,owner,guest} from "./cloudflare/portal-fixture.mjs";
import {directoryFixture} from "./cloudflare/portal-directory-fixture.mjs";
const f=await portalFixture({companySubdomain:"example-studio",reviewGroup:"Leadership",alternate:"viewer2@example.org"});
try{
  const {origin,view,shared,editor,viewers,db}=f;
  const actors={owner,alternate:viewers[1],view:viewers[0],guest,unknown:"unknown@example.org"};
  if(!(await f.grant({sendInvite:false})).ok)throw Error("Fixture grant failed");
  await db.prepare("DELETE FROM project_signin_links WHERE member='Teammate 10'").run();
  console.log(JSON.stringify({origin,view,shared,editor}));
  for await(const line of createInterface({input:process.stdin})){
    const {path,role,accept,tabs,body,aud}=JSON.parse(line);
    if(path==="enroll-directory"){
      await db.prepare("UPDATE projects SET document=json_remove(document,'$.team[8]') WHERE slug='second'").run();
      const {migrate}=directoryFixture(f,[[[f.slug,"Teammate 3"],["second","Teammate 3"]]]);
      if((await migrate()).directory.status!=="current")throw Error("Directory not ready");
      console.log(JSON.stringify((await directoryFixture(f,[],true).migrate()).membership.status==="current"));
      continue;
    }
    if(path==="second-fixture"){
      await db.prepare("INSERT INTO projects(slug,client,revision,document,active) SELECT 'second',client,'v2',json_set(document,'$.name','Second project','$.team[0].role','Coordinator'),1 FROM projects WHERE slug=?").bind(f.slug).run();
      const agent={name:"Studio assistant",type:"agent",role:"Project support",supervisor:"Teammate 1",teamGroup:"Partnerships"};
      await db.prepare("UPDATE projects SET document=json_set(document,'$.team[#]',json(?)) WHERE slug='second'").bind(JSON.stringify(agent)).run();
      await db.prepare("INSERT INTO members VALUES('second',?,'owner',1)").bind(owner).run();
      await db.prepare("INSERT INTO project_signin_links VALUES('second',?,'Teammate 2','owner-second')").bind(owner).run();
      console.log("true");
      continue;
    }
    if(tabs){
      await db.prepare("UPDATE viewer_access SET tabs=? WHERE email=? AND project=?")
        .bind(JSON.stringify(tabs),actors[role],f.slug).run();
      console.log("true");
      continue;
    }
    const res=await f.send(path,actors[role],body??undefined,aud??role,origin,accept);
    console.log(JSON.stringify({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()}));
  }
}finally{await f.dispose()}
"""


def exercise(browser, pipe, layouts_only=False, site=None):
    site = site or json.loads(pipe.stdout.readline())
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
            profile_post = role=="owner" and url.path in ("/projects/workspace/profile", "/projects/workspace/access/second") and req.method=="POST"
            if not req.url.startswith(origin + "/") or (req.method != "GET" and not profile_post) or url.query:
                errors.append("Unexpected request")
                return route.abort()
            route.fulfill(**send(role=role, path=url.path, accept=req.headers.get("accept"), body=req.post_data_json if profile_post else None))

        page.route("**/*", respond)
        page.goto(origin + path)
        return page

    def landing(role, width, expected, start="/"):
        # Pause every hop in Chrome. The edge redirects only the three short
        # addresses. Each protected destination gets its own synthetic token.
        context = browser.new_context(viewport={"width": width, "height": 840}, service_workers="block")
        context.set_offline(True)
        page = context.new_page()
        page.set_default_timeout(7500)
        page.on("pageerror", lambda e: errors.append(str(e)))
        network = context.new_cdp_session(page)
        visits = []

        def serve(event):
            req = event["request"]
            path = urlsplit(req["url"]).path
            assert req["url"] == origin + path and req["method"] == "GET"
            visits.append(path)
            if path in ("/", "/workspace", "/workspace/"):
                result = {"status": 302, "headers": {"location": origin + "/shared/"}, "body": ""}
            else:
                aud = "guest" if path.startswith("/shared/") else "owner" if path.startswith("/projects/") else "view"
                headers = {k.lower(): v for k, v in req["headers"].items()}
                result = send(path=path, role=role, aud=aud, accept=headers.get("accept"))
            network.send("Fetch.fulfillRequest", dict(
                requestId=event["requestId"], responseCode=result["status"],
                responseHeaders=[dict(name=k, value=v) for k, v in result["headers"].items()],
                body=base64.b64encode(result["body"].encode()).decode()))

        network.on("Fetch.requestPaused", serve)
        network.send("Fetch.enable", {"patterns": [{"urlPattern": "https://*"}]})
        response = page.goto(origin + start)
        assert not errors, errors
        if expected is None:
            assert response.status == 403
            expect(page.locator("body")).to_contain_text("No access")
            expect(page.locator("nav")).to_have_count(0)
        else:
            assert response.status == 200
            selected = page.locator('nav[aria-label="Workspace"] [aria-current=page]')
            expect(selected).to_have_text(expected)
            assert urlsplit(page.url).path == "/workspace/"
            assert "/shared/" in visits
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
            if role in ("owner", "alternate"):
                assert "/projects/" in visits
                if expected == "Portfolio":
                    expect(page.locator(".planRow")).to_have_count(2)
            elif expected == "Portfolio":
                assert not any(path.startswith("/projects/") for path in visits)
                expect(page.locator(".planRow")).to_have_count(2)
                expect(page.locator(".ganttLink,.portalTeam,.personalCard,.initiativeAccess")).to_have_count(0)
                expect(page.locator("main")).to_contain_text("Second project")
            else:
                assert not any(path.startswith("/projects/") for path in visits)
                expect(page.locator("a[href*='#portfolio'],.portalTeam,.personalCard")).to_have_count(0)
                expect(page.locator("body")).not_to_contain_text("Second project")
            page.get_by_role("link", name="Team", exact=True).click()
            expect(selected).to_have_text("Team")
            assert page.url == origin + "/workspace/#team"
            page.reload()
            expect(selected).to_have_text("Team")
        context.close()
        assert not errors, errors

    def check_accent(page, selector):
        for el in page.locator(selector).all():
            expect(el).to_have_css("color", "rgb(36, 81, 204)")

    def check_vocabulary(page):
        # Check rendered text and accessibility labels, not scripts, routes or storage keys.
        labels = page.locator("[aria-label]:visible,[title]:visible,img[alt]:visible").evaluate_all(
            "els => els.flatMap(el => ['aria-label','title','alt'].map(k => el.getAttribute(k) || ''))")
        copy = " ".join([page.title(), page.locator("body").inner_text(), *labels])
        assert not re.search(r"workforce|rudi[ -]projects?\b|project guest|plan access", copy, re.I)
        for href in page.locator("a[href]:visible").evaluate_all("els => els.map(el => el.href)"):
            assert urlsplit(href).hostname != "rudi-projects.learnrudi.com"

    def navigate(page, name, multiple=False):
        nav = page.get_by_role("navigation", name="Workspace", exact=True)
        expected = ["Overview", "Portfolio", "Team", "Settings"] if multiple else ["Overview", "Team", "Settings"]
        expect(nav.locator("a")).to_have_text(expected)
        tab = nav.get_by_role("link", name=name, exact=True)
        tab.press("Enter")
        expect(tab).to_have_attribute("aria-current", "page")
        check_vocabulary(page)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        assert not errors, errors

    def check_layouts():
        # The live Worker serves the same approved fields to viewers and previews.
        for width, height in ((1440, 900), (768, 1024), (1180, 820), (568, 820), (390, 844)):
            send(role="view", tabs=["tasks", "board", "calendar"])
            page = visit("view", site["view"] + "#board", width, touch=width < 1300)
            page.set_viewport_size({"width":width, "height":height})
            find = page.locator
            assert not errors, errors
            expect(find(".boardTitle")).to_have_count(1)
            assert page.evaluate("history.state.taskLayout") == "board"
            if width in (1440, 768):
                page.screenshot(path=f"output/viewer-board-{width}.png")
            expect(find(".boardCard select, .boardTitle[draggable=true]")).to_have_count(0)
            find(".boardTitle").first.click()
            expect(find("#panel")).to_be_visible()
            expect(find("#panel form, #panel textarea")).to_have_count(0)
            page.keyboard.press("Escape")
            find('[data-layout="list"]').click()
            expect(find("#rows")).to_be_visible()
            find("#calendarTab").click()
            assert not errors, errors
            expect(find(".calDay:enabled").first).to_be_visible()
            if width in (1440, 768):
                page.screenshot(path=f"output/viewer-calendar-{width}.png")
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
            find('.calDay[data-date="2026-12-01"]').click()
            expect(find(".calDayList .calOpen")).to_have_count(1)
            expect(find(".calAdd,.taskDocAttach,.taskDocCount")).to_have_count(0)
            find(".calDayList .calOpen").click()
            expect(find("#panel form, #panel textarea")).to_have_count(0)
            find(".calBack").click()
            page.keyboard.press("Escape")
            for mode in ("week", "agenda", "month"):
                control = find('[data-control="'+mode+'"]')
                if not control.is_visible():
                    find("#viewOptions").click()
                control.click()
                expect(control).to_have_attribute("aria-pressed","true")
                if find("dialog[open]").count():
                    page.keyboard.press("Escape")
            assert not errors, errors
            page.close()
        for only, blocked, target in (("calendar","board",".workCalendar"),("board","calendar",".taskBoard"),("tasks","calendar","#rows")):
            send(role="view", tabs=[only])
            page = visit("view", site["view"] + "#" + blocked, 1280)
            expect(page.locator(target)).to_be_visible()
            expect(page.locator("#workspaceTabs button:visible")).to_have_count(1)
            expect(page.locator(".taskLayouts:visible,#ganttTab:visible")).to_have_count(0)
            assert "PRIVATE" not in page.content()
            page.close()
        send(role="view", tabs=["team","gantt"])
        assert not errors, errors
        print("PASS independently granted read-only Board and Calendar, deep links, task details and tablet views")

    (ROOT/"output").mkdir(exist_ok=True)
    check_layouts()
    if layouts_only:
        return site
    landing("owner", 390, "Overview")
    landing("unknown", 1280, None)
    for role, path in (("owner", site["editor"]), ("view", site["view"])):
        page = visit(role, path, 820, touch=True)
        check_tablet_header(page, editor=role == "owner")
        page.close()

    for width in (1280, 768, 390, 320):
        page = visit("view", site["view"], width)
        expect(page.locator(".portfolioLink")).to_have_count(0)
        page.get_by_role("link", name="Workspace", exact=True).click()
        page.wait_for_url(origin + "/workspace/")
        expect(page.get_by_role("link", name="Portfolio", exact=True)).to_have_count(0)
        expect(page.locator(".ganttLink,.createActions,.projectPicker")).to_have_count(0)
        expect(page.locator("#brandName")).to_have_text("Example Studio")
        check_accent(page, "nav [aria-current]")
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
        expect(page.get_by_role("heading", name="Initiative access")).to_be_visible()
        expect(page.locator(".accessRow")).to_contain_text("View only")
        expect(page.locator(".accessLinks,main button,.peopleSelect,.personalCard")).to_have_count(0)
        page.goto(origin + "/workspace/#portfolio")
        expect(page.locator(".planRow,.ganttLink,a[href*='#portfolio']")).to_have_count(0)
        expect(page.locator("nav [aria-current=page]")).to_have_text("Overview")
        expect(page.get_by_role("heading", name="Portfolio", exact=True)).to_have_count(0)
        expect(page.get_by_role("link", name="Open initiative")).to_have_count(1)
        page.locator("button.metric").filter(has_text="Initiatives").click()
        expect(page.locator("#ganttTab")).to_have_attribute("aria-pressed", "true")
        page.close()
        print("PASS reviewed workspace, keyboard, deep links and layout at", width)

    for role, path in (("view", site["view"]), ("guest", site["shared"])):
        assert send(role=role, tabs=["overview", "team", "tasks", "gantt", "library"])
        for width in (390, 768, 1180, 1280):
            page = visit(role, path, width)
            for key in ("overview", "team", "gantt", "list", "library"):
                tab = page.locator("#" + key + "Tab")
                tab.click()
                expect(tab).to_have_attribute("aria-pressed", "true")
                check_vocabulary(page)
            page.close()
    assert send(role="guest", tabs=["team"])
    print("PASS branding, accessibility labels and destinations on all five viewer and guest tabs")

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
    expect(page.locator(".portfolioLink")).to_have_count(0)
    page.locator(".workspaceHome").click()
    expect(page.get_by_role("link", name="Portfolio", exact=True)).to_have_count(0)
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
    check_accent(page, ".peopleActions a,.unitLine button")
    expect(page.locator('a[href*="/members/"]')).to_have_count(0)
    page.locator("#accountMenu summary").click()
    page.locator("#openProfile").click()
    expect(page.locator("#profileEmail")).to_have_text("owner@example.org")
    page.get_by_label("Display name").fill("Test Owner")
    page.get_by_role("button",name="Save profile").click()
    expect(page.locator(".personalCard [role=status]")).to_have_text("Profile saved.")
    page.close()
    page = visit("guest", site["shared"], 390)
    expect(page.locator(".portfolioLink")).to_have_count(0)
    page.locator(".workspaceHome").click()
    page.wait_for_url(origin + site["shared"] + "workspace")
    expect(page.locator("a[href*='#portfolio'],.portalTeam,.assignmentAccess")).to_have_count(0)
    page.locator("#accountMenu summary").click()
    page.locator("#openProfile").click()
    expect(page.locator("#profileRole")).to_have_text("Workspace guest")
    check_vocabulary(page)
    page.keyboard.press("Escape")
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
    page.close()
    assert send(role="view", tabs=["team", "gantt"])
    assert send(path="second-fixture")
    landing("guest", 390, None)
    assert send(role="guest", tabs=["overview", "team", "tasks", "gantt", "library"])
    for width in (390, 1280):
        landing("owner", width, "Portfolio")
        landing("alternate", width, "Portfolio", "/workspace/")
        landing("view", width, "Overview", "/workspace")
        landing("guest", width, "Overview")
    landing("owner", 1280, "Overview", "/workspace/#overview")
    print("PASS short address, owner pair, single and multiple initiatives, reviewer, guest, denial and reload")
    for width in (1280, 1180, 768, 681, 540, 390, 320):
        page = visit("owner", "/projects/workspace/home#team", width, touch=width < 1280)
        navigate(page, "Team", multiple=True)
        table = page.locator(".portalTeam")
        row = table.locator("tr:visible").filter(has=page.get_by_role("link", name="Teammate 1", exact=True))
        expect(row).to_have_count(1)
        count = row.get_by_role("button", name="2 initiatives for Teammate 1")
        expect(count).to_be_visible()
        expect(row.locator(".memberRole")).to_have_text("2 roles")
        expect(row.locator(".portalAssignment")).to_have_count(0)
        check_accent(page, ".legacyFiling,.teamCount,.portalAssignment a")
        if width >= 681:
            assert row.bounding_box()["height"] < 80
            expect(table.locator("th.supervisor")).to_be_visible()
            table.locator("th.memberRole button").click()
            expect(count).to_be_visible()
        if width < 1280:
            assert count.bounding_box()["height"] >= 44
            count.tap()
        else:
            count.press("Enter")
        items = page.locator("dialog[open] .portalAssignment")
        expect(items).to_have_count(2)
        expect(items.filter(has_text="Coordinator")).to_contain_text("No linked sign-in")
        expect(items.filter(has_text="Partner")).to_contain_text("View only · Team, Gantt")
        expect(items.filter(has_text="Coordinator").locator("a")).to_have_attribute("href", "/projects/second#team/0/v2")
        check_accent(page, "dialog[open] .portalAssignment a")
        page.keyboard.press("Escape")
        if width == 1280:
            expect(count).to_be_focused()
        # Same spelling with two different verified sign-ins must stay separate.
        expect(table.get_by_role("link", name="Teammate 2", exact=True)).to_have_count(2)
        row.locator(".openPerson").click()
        expect(page.locator("dialog[open] .portalAssignment a")).to_have_count(2)
        page.keyboard.press("Escape")
        choice = page.get_by_label("Filter by team initiative")
        choice.select_option("second")
        expect(row.locator(".portalAssignment")).to_have_count(1)
        expect(row).not_to_contain_text("View only")
        page.get_by_role("button", name="Clear filters").click()
        expect(count).to_be_visible()
        page.get_by_label("Search team").fill("No matching team member")
        expect(table).to_be_hidden()
        page.get_by_label("Search team").fill("Coordinator")
        expect(row.locator(".portalAssignment")).to_have_count(1)
        expect(row.locator(".personPlan a")).to_have_attribute("href", "/projects/second#team/0/v2")
        page.get_by_role("button", name="Clear filters").click()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        if width in (390, 1280):
            Path("output").mkdir(exist_ok=True)
            page.screenshot(path=f"output/portal-team-{width}.png")
        navigate(page, "Portfolio", multiple=True)
        expect(page.locator(".planRow")).to_have_count(2)
        page.close()
    def manage_extra(remove=False):
        page = visit("owner", "/projects/workspace/home#settings", 768, touch=True)
        page.get_by_label("Additional initiative", exact=True).select_option("second")
        page.get_by_label("Approved sign-in", exact=True).select_option("1")
        if remove:
            expect(page.locator(".initiativeAccess")).to_contain_text("Teammate 1 · View only")
            page.get_by_role("button", name="Review removal").click()
        else:
            page.get_by_label("Team member on this initiative").select_option("Teammate 1")
            page.get_by_role("button", name="Review access", exact=True).click()
        panel = page.locator("dialog[open]")
        expect(panel).to_contain_text("No invitation will be sent.")
        expect(panel).to_contain_text("viewer1@example.org")
        if not remove:
            panel.get_by_label("Include all listed items").check()
            expect(panel).to_contain_text("Site visit")
            expect(panel).not_to_contain_text("PRIVATE")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        with page.expect_navigation():
            panel.get_by_role("button", name="Remove view-only access" if remove else "Grant view-only access").click()
        page.close()

    def check_viewer_profiles(page, width):
        navigate(page, "Team", multiple=True)
        table = page.locator(".viewerTeam")
        expect(page.locator(".directoryStatus [role=status]")).to_have_text("12 members")
        expect(table.locator("tbody tr:visible")).to_have_count(12)
        expect(table.get_by_role("link", name="Teammate 2", exact=True)).to_have_count(2)
        who = table.get_by_role("link", name="Teammate 1", exact=True)
        expect(who).to_have_count(1)
        count = table.get_by_role("button", name="2 initiatives for Teammate 1", exact=True)
        expect(count).to_be_visible()
        if width == 768:
            count.tap()
        else:
            who.press("Enter")
        panel = page.locator("dialog[open]")
        assignments = panel.locator(".portalAssignment")
        expect(assignments).to_have_count(2)
        first = assignments.filter(has_text="Studio Launch")
        expect(first.locator(".assignmentRole")).to_have_text("Partner")
        expect(first.locator(".assignmentGroup")).to_have_text("Group · Leadership")
        second = assignments.filter(has_text="Second project")
        expect(second.locator(".assignmentRole")).to_have_text("Coordinator")
        expect(second.locator(".assignmentGroup")).to_have_text("No group listed")
        expect(page.locator(".assignmentAccess,.accessLinks,.portalTeam,.personalCard")).to_have_count(0)
        expect(panel).not_to_contain_text("@example.org")
        assert page.evaluate("document.querySelector('dialog[open]').scrollWidth <= document.querySelector('dialog[open]').clientWidth + 1")
        page.keyboard.press("Escape")
        page.get_by_label("Filter by team group").select_option("Leadership")
        expect(table.locator("tr:visible .openPerson")).to_have_count(1)
        expect(who).to_have_attribute("href", re.compile(r"studio-launch(?:/|/preview/1)#team$"))
        page.get_by_role("button", name="Clear filters").click()
        page.get_by_label("Search team").fill("Coordinator")
        expect(table.locator("tr:visible .openPerson")).to_have_count(1)
        expect(who).to_have_attribute("href", re.compile(r"second/?#team$"))
        expect(count).to_have_count(0)
        page.get_by_role("button", name="Clear filters").click()
        expect(count).to_be_visible()
        if width >= 768:
            table.locator("th.memberRole button").click()
        expect(who).to_have_count(1)
        navigate(page, "Overview", multiple=True)
        expect(page.locator(".metric").filter(has_text="People").locator("strong")).to_have_text("12")
        navigate(page, "Portfolio", multiple=True)

    def edit_tabs(keys,first=None):
        page = visit("owner", "/projects/workspace/home#settings", 768, touch=True)
        page.get_by_label("Additional initiative", exact=True).select_option("second")
        page.get_by_label("Approved sign-in", exact=True).select_option("1")
        page.get_by_role("button", name="Edit tabs", exact=True).click()
        panel = page.locator("dialog[open]")
        expect(panel).to_contain_text("No invitation will be sent.")
        fields = panel.get_by_role("group", name="View-only tabs")
        expect(fields.get_by_role("checkbox")).to_have_count(7)
        for name in ("Overview", "Team", "Gantt", "Tasks", "Library", "Board", "Calendar"):
            fields.get_by_label(name, exact=True).set_checked(name in keys)
        expect(panel.locator("fieldset:nth-of-type(2) input:checked")).to_have_count(0)
        assert panel.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        if first:
            panel.get_by_label("Open first",exact=True).select_option(first)
        if "Library" in keys:
            page.screenshot(path="output/portal-tab-settings.png")
        with page.expect_navigation():
            panel.get_by_role("button", name="Save tabs").click()
        page.close()

    def check_portfolio(page, width):
        nav = page.get_by_role("combobox", name="Portfolio view", exact=True)
        expect(nav.locator("option")).to_have_text(["List", "Gantt", "Library"])
        nav.select_option("gantt")
        expect(page.locator(".timelineProject")).to_have_count(2)
        expect(page.locator(".timelineTrack")).to_have_count(2)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        page.screenshot(path=f"output/portal-chart-{width}.png")
        nav.select_option("library")
        expect(page.locator(".combinedLibrary h2")).to_have_text(["Studio Launch", "Second project"])
        expect(page.locator(".combinedLibrary .workLine")).to_have_count(5)
        expect(page.locator(".combinedLibrary")).to_contain_text("No documents shared yet.")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        page.screenshot(path=f"output/portal-library-{width}.png")
        nav.select_option("list")

    manage_extra()
    edit_tabs(["Tasks"])
    page = visit("view", "/workspace/home#portfolio/gantt", 390)
    expect(page.locator(".timelineProject")).to_have_text(["Studio Launch"])
    expect(page.locator(".portfolioMode option")).to_have_text(["List", "Gantt"])
    page.close()
    send(role="view", tabs=["tasks"])
    page = visit("view", "/workspace/home#portfolio/gantt", 768)
    expect(page.locator(".portfolioMode,.combinedTimeline")).to_have_count(0)
    expect(page.locator(".planRow")).to_have_count(2)
    page.close()
    send(role="view", tabs=["team", "gantt", "library"])
    edit_tabs(["Overview", "Team", "Gantt", "Tasks", "Library", "Board", "Calendar"],first="gantt")
    page = visit("owner", "/projects/workspace/home#portfolio/library", 768)
    expect(page.locator(".combinedLibrary .workLine")).to_have_count(10)
    page.route("**/projects/workspace/library",lambda route:route.fulfill(status=403),times=1)
    page.locator(".portfolioMode").select_option("list")
    page.locator(".portfolioMode").select_option("library")
    expect(page.locator(".combinedLibrary .workLine")).to_have_count(0)
    page.get_by_role("button",name="Try again").click()
    expect(page.locator(".combinedLibrary .workLine")).to_have_count(10)
    page.locator(".portfolioMode").select_option("gantt")
    expect(page.get_by_role("link", name="Open full portfolio Gantt")).to_have_attribute("href", "/projects/portfolio/gantt")
    page.close()
    for width in (390, 768, 1280):
        landing("view", width, "Portfolio")
        landing("guest", width, "Overview")
        page = visit("view", "/workspace/home", width, touch=width == 768)
        expect(page.locator(".planRow")).to_have_count(2)
        check_viewer_profiles(page, width)
        check_portfolio(page, width)
        page.locator(".planName", has_text="Second project").click()
        expect(page.locator("#ganttTab")).to_have_attribute("aria-pressed", "true")
        expect(page.locator("body")).not_to_contain_text("PRIVATE")
        expect(page.locator(".portfolioLink")).to_have_count(0)
        page.locator(".workspaceHome").click()
        expect(page.locator(".planRow")).to_have_count(2)
        page.close()
    page = visit("owner", "/projects/workspace/viewers/1", 768, touch=True)
    expect(page.locator(".planRow")).to_have_count(2)
    expect(page.locator(".ganttLink,.personalCard,.initiativeAccess")).to_have_count(0)
    check_viewer_profiles(page, 768)
    check_portfolio(page, 768)
    page.locator(".portfolioMode").select_option("library")
    page.locator(".combinedLibrary .workBlock").last.get_by_role("link", name="Open Library").click()
    expect(page.locator("#libraryTab")).to_have_attribute("aria-pressed", "true")
    page.close()
    assert send(path="enroll-directory")
    for width in (390, 768, 1280):
        landing("alternate", width, "Portfolio")
        landing("view", width, "Portfolio")
        landing("guest", width, "Overview")
        page = visit("owner", "/projects/workspace/home#settings", width)
        page.get_by_role("button", name="Add organization sign-in").click()
        panel = page.locator("dialog[open]")
        expect(panel).to_contain_text("No invitation")
        assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        panel.get_by_label("Sign-in email").fill("viewer1@example.org")
        panel.get_by_role("button", name="Save sign-in").click()
        expect(panel.get_by_role("alert")).to_contain_text("already exists")
        if width == 768:
            panel.get_by_label("Sign-in email").fill("independent@example.org")
            with page.expect_navigation():
                panel.get_by_role("button", name="Save sign-in").click()
            page.get_by_label("Additional initiative", exact=True).select_option("second")
            expect(page.get_by_label("Approved sign-in", exact=True)).to_contain_text("independent@example.org")
        page.close()
    for width in (390, 768, 1280):
        page = visit("owner", "/projects/workspace/home#team", width, touch=width < 1280)
        page.get_by_role("button", name="2 initiatives for Teammate 1", exact=True).click()
        panel = page.locator("dialog[open]")
        expect(panel.locator(".portalAssignment")).to_have_count(2)
        panel.get_by_text("Edit profile", exact=True).click()
        expect(panel.get_by_label("Display name")).to_have_value("Teammate 1")
        assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        if width == 1280:
            panel.get_by_label("Display name").fill("Directory name")
            with page.expect_navigation():
                panel.get_by_role("button", name="Save name").click()
            expect(page.get_by_role("button", name="2 initiatives for Directory name")).to_be_visible()
        page.close()
    page = visit("owner", "/projects/workspace/home#team", 768, touch=True)
    page.get_by_role("link", name="Teammate 9", exact=True).tap()
    panel = page.locator("dialog[open]")
    panel.get_by_text("Add to initiative", exact=True).tap()
    panel.get_by_label("Initiative", exact=True).select_option("second")
    panel.get_by_label("Role", exact=True).fill("Coordinator")
    panel.get_by_label("Group", exact=True).fill("Planning")
    with page.expect_navigation():
        panel.get_by_role("button", name="Add assignment").tap()
    page.get_by_role("button", name="2 initiatives for Teammate 9", exact=True).tap()
    expect(panel.locator(".portalAssignment").filter(has_text="Planning")).to_contain_text("No linked sign-in")
    page.close()
    page = visit("view", "/workspace/home#team", 768)
    page.get_by_role("button", name="2 initiatives for Teammate 1", exact=True).click()
    expect(page.locator(".personEdit,.assignmentAccess")).to_have_count(0)
    expect(page.locator("body")).not_to_contain_text("Directory name")
    page.close()
    print("PASS migrated profiles, assignment reuse, private edits and viewer separation")
    manage_extra(remove=True)
    landing("view", 768, "Overview")
    print("PASS owner grant, personal portfolio, viewer deep links, guest isolation and revocation")
    assert not errors, errors
    print("PASS single owner, guest isolation, permission refresh and revocation")


if __name__ == "__main__":
    with Popen(["node", "--eval", BRIDGE], cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True) as bridge:
        try:
            with sync_playwright() as playwright:
                webkit = launch_webkit(playwright)
                site = exercise(webkit, bridge, layouts_only=True)
                webkit.close()
                chrome = launch_chrome(playwright)
                exercise(chrome, bridge, site=site)
                chrome.close()
        finally:
            bridge.stdin.close()
