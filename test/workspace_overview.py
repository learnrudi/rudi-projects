"""Exercise dashboard persistence and deep links with the isolated application Worker."""
from pathlib import Path
import json
import sys
from subprocess import PIPE, Popen
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit
from portfolio_controls import view_sheet

ROOT = Path(__file__).resolve().parents[1]
HOST = "https://workspace.invalid"
FIXTURE_ORIGIN = "https://rudi-projects.learnrudi.com"
HOME = HOST + "/workspace"


def exercise(browser, pipe, touch):
    errors = []
    # WebKit blocks offline requests before interception. Route every request
    # on .invalid to the synthetic Worker on both browsers.
    context = browser.new_context(viewport=dict(width=1280, height=870), service_workers="block",
                                  has_touch=touch, is_mobile=touch, offline=not touch)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(7000)

    def handle(route):
        request = route.request
        url = urlsplit(request.url)
        if url.scheme + "://" + url.netloc != HOST or url.query:
            errors.append("Unexpected outbound request")
            return route.abort()
        origin = request.headers.get("origin")
        info = dict(path=url.path, email="owner@example.org", origin=FIXTURE_ORIGIN if origin == HOST else origin)
        if request.method == "POST":
            info["body"] = request.post_data_json
        print(json.dumps(info), file=pipe.stdin, flush=True)
        route.fulfill(**json.loads(pipe.stdout.readline()))

    context.route("**/*", handle)
    loc = page.locator
    dialog = loc(".workspacePanel[open]")
    first = "Building RUDI Projects"

    def click(name):
        page.get_by_role("link", name=name, exact=True).click()

    def mobile_status(value, kind=None):
        sheet = view_sheet(page)
        sheet.get_by_label("Filter by initiative status").select_option(value)
        if kind:
            sheet.get_by_label("Initiative type").select_option(kind)
        sheet.locator('[type="submit"]').click()

    def shot(name):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        if len(sys.argv) > 1:
            folder = Path(sys.argv[1])
            folder.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=folder / (name+".png"), animations="disabled")

    page.clock.set_fixed_time("2027-01-16T12:00:00")
    page.goto(HOME)
    expect(loc("h1.tabTitle")).to_have_text("Overview")
    expect(loc(".overviewLayout svg, .overviewTop h1, .statusBar, .codexFeed")).to_have_count(0)
    assert loc(".overviewLayout .workBlock").evaluate_all("""sections=>sections.length===4 && sections.every(el=>{
        const css=getComputedStyle(el)
        return css.borderWidth==='0px' && css.borderRadius==='0px' && css.boxShadow==='none' &&
            css.backgroundColor==='rgba(0, 0, 0, 0)'
    })""")
    expect(loc(".overviewLayout .blockTop h2")).to_have_text(["Needs attention", "Active teams", "Milestones", "Portfolio"])
    expect(loc(".teamProgress .lineText strong")).to_have_text([first, "Launch verification"])
    expect(loc(".teamProgress .lineText > span")).to_have_text(["2 people · 2 AI agents"]*2)
    expect(loc(".teamProgress .completion > span")).to_have_text(["4 / 9"]*2)
    expect(loc(".teamProgress .planPercent").first).to_be_hidden()
    expect(loc(".teamProgress progress").first).to_have_attribute("max", "9")
    expect(loc(".teamProgress progress").first).to_have_attribute("value", "4")
    expect(loc(".milestoneRows time")).to_have_count(4)
    expect(loc(".milestoneRows time").first).to_have_attribute("datetime", "2027-01-20")
    expect(loc(".milestoneRows a").first).to_have_attribute("href", "/projects/building-rudi-projects#task-walk")
    expect(loc(".overviewLayout .state.overdue")).to_have_count(4)
    expect(loc(".metric strong")).to_have_text(["2", "4", "4", "10"])
    if not touch:
        shot("organization")
    milestones = page.get_by_role("group", name="Milestone dates")
    recent = milestones.get_by_role("button", name="Recent")
    if touch:
        for width, height in ((1180,820),(768,1024),(507,850),(390,844),(320,720)):
            page.set_viewport_size(dict(width=width, height=height))
            assert loc(".overviewLayout, .workBlock, .workLine, .metric, .statusSummary a").evaluate_all(
                "els=>els.every(el=>el.scrollWidth<=el.clientWidth+1)"),width
            assert loc(".overviewTop a:visible, .switchView button, .workBlock a, .metric").evaluate_all(
                "els=>els.every(el=>el.offsetWidth>=44 && el.offsetHeight>=44)"),width
            first_row = loc(".overviewLayout .workLine").first.bounding_box()
            toolbar = loc(".overviewTop").bounding_box()
            assert first_row["x"] == toolbar["x"], width
            # At most 20px of separation and a touch-sized section heading.
            assert first_row["y"] - toolbar["y"] - toolbar["height"] <= 78, width
            if width > 800:
                headers = loc(".overviewLayout .blockTop").evaluate_all(
                    "els=>els.map(el=>el.getBoundingClientRect().bottom)")
                assert headers[0] == headers[1] and headers[2] == headers[3]
            shot("webkit-"+str(width))
            recent.tap()
            expect(recent).to_have_attribute("aria-pressed", "true")
            milestones.get_by_role("button", name="Upcoming").tap()
            expect(loc(".milestoneRows time")).to_have_count(4)
        loc(".createMenu summary").tap()
        expect(loc(".createMenu a:visible")).to_have_count(4)
        loc(".createMenu summary").tap()
        loc(".teamProgress").first.tap()
        expect(page.get_by_label("Filter by team initiative")).to_have_value("building-rudi-projects")
        loc('nav a[href="#overview"]').first.tap()
        loc(".statusSummary a").first.tap()
        expect(loc(".viewCaption")).to_have_text("Active")
        status = page.get_by_label("Status for "+first, exact=True)
        status.select_option("Archived")
        expect(dialog.get_by_label("Reason", exact=True)).to_be_visible()
        dialog.get_by_role("button", name="Preview retirement").tap()
        expect(dialog.get_by_role("button", name="Confirm retirement")).to_have_count(0)
        dialog.get_by_label("Reason", exact=True).select_option("Abandoned")
        dialog.get_by_label("Set all tasks").select_option("Deferred")
        for box in dialog.get_by_role("checkbox").all():
            box.check()
        dialog.get_by_role("button", name="Preview retirement").tap()
        expect(dialog).to_contain_text("Review retirement")
        dialog.get_by_role("button", name="Confirm retirement").tap()
        expect(status).to_have_count(0)
        mobile_status("Archived")
        status.select_option("Automatic")
        expect(status).to_have_count(0)
        assert not errors, errors
        context.close()
        print("PASS WebKit touch layouts, milestone toggles, create menu, initiative team and Portfolio navigation")
        return

    recent.click()
    expect(recent).to_have_attribute("aria-pressed", "true")
    expect(loc(".milestoneRows")).to_contain_text("No completed milestones")
    milestones.get_by_role("button", name="Upcoming").click()
    loc(".milestoneRows a").first.click()
    expect(loc("#panel .taskEditor")).to_be_visible()
    page.go_back()
    loc(".teamProgress").filter(has_text="Launch verification").click()
    expect(page.get_by_label("Filter by team initiative")).to_have_value("launch-verification")
    expect(loc(".teamAssignment a.openPerson")).to_have_count(4)
    click("Overview")
    status_filter = loc(".portfolioHeading").get_by_label("Filter by initiative status")
    state = page.get_by_label("Status for "+first, exact=True)
    expect(loc(".statusSummary strong")).to_have_text(["2", "0", "0", "0"])
    loc(".statusSummary a").filter(has_text="Active").click()
    expect(status_filter).to_have_value("Active")
    state.select_option("Paused")
    expect(loc(".planName")).to_have_count(1)
    click("Overview")
    expect(loc(".statusSummary strong")).to_have_text(["1", "0", "1", "0"])
    expect(loc(".teamProgress .lineText strong")).to_have_text(["Launch verification"])
    loc(".statusSummary a").filter(has_text="Paused").click()
    page.reload()
    expect(state).to_have_value("Paused")

    def check_scope():
        selection=loc(".planName").all_text_contents()
        assert len(selection)==1
        for mode,selector in [("gantt",".timelineProject"),("library",".combinedLibrary h2"),("list",".planName")]:
            loc(".portfolioMode").select_option(mode)
            expect(loc(selector)).to_have_text(selection)
            expect(loc(".fullChart")).to_have_count(0)

    check_scope()
    def prepare_retirement():
        state.select_option("Archived")
        expect(dialog.get_by_label("Reason", exact=True)).to_be_visible()
        dialog.get_by_label("Reason", exact=True).select_option("Consolidated")
        dialog.get_by_label("Successor", exact=True).select_option("launch-verification")
        dialog.get_by_label("Set all tasks").select_option("Deferred")
        dialog.get_by_label("Disposition for ", exact=False).first.select_option("Transferred")
        dialog.get_by_label("Destination for ", exact=False).first.select_option(index=1)
        for box in dialog.get_by_role("checkbox").all():
            box.check()
        assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth")
        shot("retirement-"+str(page.viewport_size["width"]))
        dialog.get_by_role("button", name="Preview retirement").click()
        expect(dialog).to_contain_text("Transferred →")
        assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth")
        shot("retire-preview-"+str(page.viewport_size["width"]))

    page.set_viewport_size(dict(width=1280, height=840))
    prepare_retirement()
    dialog.get_by_role("button", name="Back").click()
    expect(dialog.get_by_label("Reason", exact=True)).to_have_value("Consolidated")
    dialog.get_by_role("button", name="Cancel").click()
    expect(state).to_have_value("Paused")
    page.set_viewport_size(dict(width=320, height=840))
    shot("paused")
    prepare_retirement()
    dialog.get_by_role("button", name="Confirm retirement").click()
    expect(dialog).to_have_count(0)
    expect(loc(".planName")).to_have_count(0)
    click("Overview")
    expect(loc(".metric strong").first).to_have_text("1")
    expect(loc(".statusSummary strong")).to_have_text(["1", "0", "0", "1"])
    expect(loc(".overviewLayout")).not_to_contain_text(first)
    click("View portfolio →")
    expect(status_filter).to_have_value("Current")
    expect(loc(".planName")).to_have_count(1)
    mobile_status("All")
    expect(loc(".planName")).to_have_count(2)
    mobile_status("Archived", "projects")
    expect(loc(".viewCaption")).to_have_text("Archived · Projects")
    expect(status_filter).to_have_value("Archived")
    expect(state).to_have_value("Archived")
    # An edit in another tab invalidates the pending action in this one.
    other = context.new_page()
    other.goto(HOME+"#portfolio/Archived")
    other.get_by_label("Status for "+first, exact=True).select_option("Paused")
    expect(other.locator("#message")).to_contain_text("Paused")
    other.close()
    state.select_option("Automatic")
    expect(loc("#message")).to_contain_text("Reload and check")
    expect(state).to_have_value("Archived")
    page.reload()
    expect(loc(".planName")).to_have_count(0)
    mobile_status("Paused")
    state.select_option("Automatic")
    expect(loc("#message")).to_contain_text("Active")
    mobile_status("Completed")
    expect(loc(".planName")).to_have_count(0)
    page.get_by_role("button", name="Clear filters").click()
    expect(loc(".planName")).to_have_count(2)
    click("Overview")
    expect(loc(".metric strong")).to_have_text(["2", "4", "4", "10"])
    for width in (320, 360, 390, 430, 649, 650, 768, 834, 1180, 1280):
        page.set_viewport_size(dict(width=width,height=840))
        assert loc(".overviewTop").evaluate("""top=>{
            const toggle=top.querySelector('.switchView').getBoundingClientRect()
            const actions=top.querySelector('.createActions').getBoundingClientRect()
            return Math.abs(toggle.top+toggle.height/2-actions.top-actions.height/2)<1 &&
                toggle.right<actions.left && top.scrollWidth<=top.clientWidth+1
        }"""), width
        if width<=649:
            assert loc(".switchView a").evaluate_all("all=>all.every(a=>a.offsetHeight>=44 && a.scrollWidth<=a.clientWidth+1)")
            assert loc(".createActions>a").is_hidden()
        assert loc(".overviewLayout, .overviewLayout .workBlock, .workLine, .statusSummary a, .metric").evaluate_all(
            "els=>els.every(el=>el.scrollWidth<=el.clientWidth+1)"),width
        if width <= 680:
            assert milestones.locator("button").evaluate_all("els=>els.every(el=>el.offsetHeight>=44)"),width
        shot("overview-"+str(width))
    page.set_viewport_size(dict(width=1280,height=870))
    loc(".metric").filter(has_text="AI teammates").click()
    expect(loc(".teamRoster .profile:visible")).to_have_count(4)
    expect(page.get_by_label("Filter by team type")).to_have_value("Agent")
    click("Overview")
    click("My work")
    expect(loc(".coverage")).to_contain_text("No linked team profile")
    click("Review profile links in Settings")
    loc('[title="Link profile for '+first+'"]').click()
    page.get_by_label("My team profile").select_option(label="Sam Lee")
    dialog.locator(".primary").click()
    expect(dialog).to_have_count(0)
    click("My work →")
    page.reload()
    expect(loc(".metric strong")).to_have_text(["1", "1", "0", "2"])
    expect(loc("main")).not_to_contain_text("Launch verification")
    expect(loc(".overviewLayout .workBlock").first.locator(".lineText strong")).to_have_text("Review the permission tests")
    expect(loc(".workBlock").filter(has_text="Work I supervise").locator(".workLine")).to_have_count(2)
    shot("my-work")
    loc(".workBlock").filter(has_text="Work I supervise").locator(".workLine").first.click()
    expect(loc("#panel .taskEditor")).to_be_visible()
    expect(loc("#listTab")).to_have_attribute("aria-pressed", "true")
    page.keyboard.press("Escape")
    loc("#viewOptions").click()
    search_task = page.get_by_label("Search sections or tasks")
    search_task.fill("xyz task not present")
    expect(loc("#noMatches")).to_be_visible()
    search_task.fill("")
    loc(".sheetTitle button").click()
    expect(loc("#noMatches")).not_to_be_visible()
    page.go_back()
    expect(loc(".metric strong")).to_have_text(["1", "1", "0", "2"])
    loc(".workBlock").filter(has_text="AI teammates I supervise").locator(".workLine").first.click()
    expect(loc("#panel .memberProfile")).to_contain_text("Sam Lee")
    profile_url = page.url
    page.get_by_role("button", name="Edit profile").click()
    page.get_by_label("Team group", exact=True).fill("Build & QA")
    page.get_by_role("button", name="Save member").click()
    expect(loc("#storageNote")).to_contain_text("Saved to Cloudflare")
    page.goto(profile_url)
    page.reload()
    expect(loc("#teamTab")).to_have_attribute("aria-pressed", "true")
    expect(loc("#panel .memberProfile")).not_to_be_visible()
    page.goto(HOME)
    loc(".teamProgress").filter(has_text=first).click()
    expect(page.get_by_label("Filter by team initiative")).to_have_value("building-rudi-projects")
    expect(loc(".assignmentGroup").filter(has_text="Build & QA")).to_have_count(1)
    page.goto(HOME+"#team/group/Build%20%26%20QA")
    expect(loc(".teamRoster .profile:visible")).to_have_count(1)
    page.goto(HOME+"#team/group/")
    expect(loc(".teamRoster .profile:visible")).to_have_count(7)
    click("Settings")
    toggle = loc(".unitToggle")
    toggle.click()
    page.get_by_text("+ New business unit", exact=True).click()
    name = page.get_by_label("Business unit name")
    name.fill("Education")
    name.press("Enter")
    expect(dialog.get_by_role("alert")).to_contain_text("already exists")
    name.fill("Lab")
    name.press("Enter")
    loc('[title="Rename Lab"]').click()
    name.fill("Field work")
    name.press("Enter")
    expect(dialog).to_have_count(0)
    shot("settings")
    click("Portfolio")
    assignment = page.get_by_label("Business unit for "+first)
    assignment.select_option(label="Field work")
    expect(assignment).to_be_enabled()
    page.reload()
    expect(assignment.locator("option:checked")).to_have_text("Field work")
    shot("portfolio")
    click("Overview")
    field_work = loc(".unitSummary").filter(has_text="Field work")
    expect(field_work).to_contain_text("1 initiative")
    expect(loc(".unitSummary")).to_have_count(2)
    shot("by-unit")
    field_work.click()
    expect(loc(".planName")).to_have_text([first])
    expect(status_filter).to_have_value("Current")
    expect(loc(".unitFilter option:checked")).to_have_text("Field work")
    page.go_back()
    loc(".unitSummary").filter(has_text="No business unit").click()
    expect(loc(".planName")).to_have_text(["Launch verification"])
    expect(loc(".unitFilter select")).to_have_value("none")
    click("Overview")
    click("View portfolio →")
    expect(loc(".planName")).to_have_count(2)
    more = page.get_by_role("button", name="Details for "+first)
    for width in (320, 360, 390, 430, 649, 650, 744, 768, 834, 930, 931, 1024, 1180):
        page.set_viewport_size(dict(width=width,height=820))
        assert loc(".portfolioHeading, .portfolioHeading nav, .portfolioTools, .planRow").evaluate_all(
            "all=>all.every(e=>e.scrollWidth<=e.clientWidth+1)"),width
        # Native controls must stay clickable above the stretched link across the row.
        assert state.evaluate("""el=>{
            const r=el.getBoundingClientRect(), css=getComputedStyle(el)
            const ctx=document.createElement('canvas').getContext('2d')
            ctx.font=css.font
            const text=ctx.measureText(el.selectedOptions[0].text).width
            return r.width-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight)>=text-1 &&
                r.height >= (innerWidth<=930?44:32) &&
                [r.left+2,r.right-2].every(x=>document.elementFromPoint(x,r.top+r.height/2)===el)
        }"""),width
        if width<=930:
            assert loc(".portfolioHeading").bounding_box()["height"]<=46
            expect(loc(".combinedViews")).to_have_count(0)
            expect(loc(".portfolioMode option")).to_have_text(["List", "Gantt", "Library"])
            assert loc(".planName").first.bounding_box()["y"] < 205, width
            assert loc(".planSearch,.portfolioHeading nav,.statusFilter,.ganttLink,.unitFilter").evaluate_all(
                "els=>els.every(el=>!el.getClientRects().length)")
            assert loc(".viewPicker,.portfolioMode,.findPlans,.createMenu summary").evaluate_all("""targets=>targets.every(el=>{
                const box=el.getBoundingClientRect()
                const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)
                return box.height>=44 && box.width>=44 && el.contains(hit)
            })"""),width
            expect(assignment).to_be_hidden()
            assert state.evaluate("""el=>{
                const box=el.getBoundingClientRect()
                const type=el.closest('.planMeta').querySelector('.planType').getBoundingClientRect()
                return type.left>box.right && type.top>=box.top && type.bottom<=box.bottom
            }"""),width
            field, action = [loc(q).bounding_box() for q in (".viewPicker",".createMenu summary")]
            assert abs(field["y"]+field["height"]/2-action["y"]-action["height"]/2)<1
            more.click()
            expect(assignment).to_be_visible()
            expect(loc(".planDetails:visible a")).to_have_text(["Branding"])
            assert loc(".planDetails:visible").evaluate("el=>el.scrollWidth<=el.clientWidth+1"),width
            assert assignment.evaluate("""(el,visible)=>{
                const r=el.getBoundingClientRect(),css=getComputedStyle(el)
                return r.height===44 && r.height-parseFloat(css.borderTopWidth)-parseFloat(css.borderBottomWidth)===visible &&
                    [r.top+1,r.bottom-1].every(y=>document.elementFromPoint(r.left+r.width/2,y)===el)
            }""",34 if width<=680 else 36), width
            shot("expanded-"+str(width))
            more.click()
        else:
            expect(assignment).to_be_visible()
            expect(loc(".planInfo").first).to_be_hidden()
            expect(loc(".planContext").first).to_have_text("Project · Owner")
            expect(loc(".portfolioMode")).to_be_visible()
            expect(loc(".ganttLink")).to_be_hidden()
            assert loc(".portfolioMode,.planSearch,.unitFilter select,.statusFilter select").evaluate_all("""
                controls=>controls.every((el,i)=>{
                    const box=el.getBoundingClientRect()
                    const first=controls[0].getBoundingClientRect()
                    return Math.abs(box.top+box.height/2-first.top-first.height/2)<1 &&
                        (!i || controls[i-1].getBoundingClientRect().right+8<=box.left)
                })"""),width
            assert state.evaluate("""el=>{
                const row=el.closest('.planRow')
                const status=el.getBoundingClientRect()
                return row.querySelector('.planName').getBoundingClientRect().right<status.left &&
                    status.right<row.querySelector('.unitPick').getBoundingClientRect().left
            }"""),width
    page.set_viewport_size(dict(width=390,height=820))
    sheet=view_sheet(page)
    sheet.get_by_label("Filter by business unit").select_option(label="Field work")
    expect(sheet.locator('[type="submit"]')).to_have_text("Show 1 initiative")
    page.keyboard.press("Escape")
    expect(loc(".viewPicker")).to_be_focused()
    expect(loc(".planName")).to_have_count(2)
    sheet=view_sheet(page)
    sheet.get_by_label("Filter by business unit").select_option(label="Field work")
    sheet.locator('[type="submit"]').click()
    expect(loc(".planName")).to_have_count(1)
    expect(loc(".viewCaption")).to_have_text("Field work")
    check_scope()
    sheet=view_sheet(page)
    sheet.get_by_role("button",name="Reset").click()
    sheet.locator('[type="submit"]').click()
    expect(loc(".planName")).to_have_count(2)
    page.get_by_role("button",name="Open search").click()
    search=page.get_by_role("searchbox")
    expect(search).to_be_focused()
    search.fill("RUDI")
    expect(loc(".planName")).to_have_count(1)
    assert loc(".portfolioHeading").bounding_box()["height"]<=46
    search.press("Escape")
    expect(loc(".findPlans")).to_be_focused()
    expect(loc(".planName")).to_have_count(2)
    more.click()
    assignment.select_option(label="No business unit")
    # The trigger can still have focus while the previous picker is saving.
    expect(loc("#message")).to_have_text(first+" · No business unit")
    expect(assignment).to_be_hidden()
    expect(more).to_be_focused()
    more.click()
    expect(assignment.locator("option:checked")).to_have_text("No business unit")
    assignment.select_option(label="Field work")
    expect(loc("#message")).to_have_text(first+" · Field work")
    expect(assignment).to_be_hidden()
    expect(more).to_be_focused()
    page.set_viewport_size(dict(width=1280,height=870))
    click("Projects")
    expect(loc(".ganttLink")).to_have_count(0)
    for width in (320, 390, 768, 801, 930, 1280):
        page.set_viewport_size(dict(width=width, height=805))
        assert loc(".planName").evaluate_all("""els => els.length===2 && els.every(e=>
            e.clientWidth>=100 && e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<innerWidth)""")
        shot("projects-"+str(width))
    page.get_by_label("Filter by business unit").select_option(label="Field work")
    expect(loc(".planName")).to_have_count(1)
    search = page.get_by_label("Search projects")
    search.fill("RUDI")
    loc(".planName").first.click()
    expect(loc("button.fold[aria-expanded=true]")).to_have_count(0)
    loc("button.fold").first.click()
    expect(loc("#chart button.taskTitle").first).to_be_visible()
    page.go_back()
    expect(search).to_have_value("RUDI")
    expect(loc(".planName")).to_have_count(1)
    assignment.select_option(label="No business unit")
    expect(loc(".planName")).to_have_count(0)
    click("Settings")
    toggle.click()
    expect(loc(".newUnit")).to_have_count(0)
    if not loc(".ownLinks[open]").is_visible():
        loc(".ownLinks summary").click()
    loc('[title="Unlink '+first+'"]').click()
    dialog.locator(".primary").click()
    expect(dialog).to_have_count(0)
    click("My work →")
    expect(loc(".coverage")).to_contain_text("No linked team profile")
    click("Portfolio")
    expect(loc(".unitPick")).to_have_count(0)
    expect(loc(".planName")).to_have_count(2)
    click("Settings")
    if not loc(".ownLinks[open]").is_visible():
        loc(".ownLinks summary").click()
    for title in (first, "Launch verification"):
        loc('[title="Link profile for '+title+'"]').click()
        page.get_by_label("My team profile").select_option(label="Sam Lee")
        dialog.locator(".primary").click()
        expect(dialog).to_have_count(0)
    click("Overview")
    expect(loc(".metric strong")).to_have_text(["2", "3", "4", "10"])
    loc(".metric").filter(has_text="People").click()
    expect(loc(".teamRoster .profile:visible")).to_have_count(3)
    page.get_by_role("button", name="Assignments for Sam Lee").click()
    expect(loc(".teamAssignment:not(.profile) a.openPerson")).to_have_count(2)
    page.set_viewport_size(dict(width=320, height=805))
    loc("#accountMenu summary").click()
    loc("#openProfile").click()
    card = loc("#profileDialog")
    expect(card).to_contain_text("owner@example.org")
    card.get_by_label("Display name").fill("Sam Lee")
    card.get_by_label("Job title").fill("Program lead")
    file = card.locator('input[type="file"]')
    file.set_input_files(dict(name="bad.svg", mimeType="image/svg+xml", buffer=b"<svg/>"))
    expect(card.get_by_role("status")).to_contain_text("Choose a valid")
    file.set_input_files(dict(name="portrait.png", mimeType="image/png", buffer=page.screenshot()))
    expect(card.locator("img")).to_be_visible()
    card.get_by_role("button", name="Save profile").click()
    expect(card.get_by_role("status")).to_have_text("Profile saved.")
    shot("profile-320")
    page.reload()
    loc("#accountMenu summary").click()
    loc("#openProfile").click()
    expect(card.get_by_label("Job title")).to_have_value("Program lead")
    expect(card.locator("img")).to_be_visible()
    assert card.locator("img").evaluate("img => img.naturalWidth === 192")
    page.keyboard.press("Escape")

    # Test real summary serialization, including dates on completed initiatives.
    def done(key, kind, day, completed=None):
        date = f"2027-01-{day:02d}"
        row = dict(id=key.lower().replace(" ", "-"), name=key, group="Review", status="Done", kind=kind,
                   needs=[], start=date, end=date, notes="", lead="", assignee="")
        if completed:
            row["completedOn"] = f"2027-01-{completed:02d}"
        return row

    tasks = [done("No completion recorded", "meeting", 12), done("Early finish", "decision", 20, 15),
             done("Future completion", "decision", 10, 17), done("Ordinary task", "work", 14, 16)]
    plan = dict(name="Finished review", type="project", month="2027-01", tasks=tasks, team=[],
                deliverables=[], objective="", strategy="", target="", library=dict(folders=[], items=[]))
    print(json.dumps(dict(path="/workspace/api", email="owner@example.org", origin=FIXTURE_ORIGIN,
                          body=dict(action="save", plan=plan))), file=pipe.stdin, flush=True)
    result = json.loads(pipe.stdout.readline())
    assert result["status"] == 200, result["status"]
    page.goto(HOME)
    expect(loc(".teamProgress")).to_have_count(2)
    expect(loc(".statusSummary strong")).to_have_text(["2", "1", "0", "0"])
    recent.click()
    expect(loc(".milestoneRows .lineText strong")).to_have_text(["Early finish", "No completion recorded"])
    expect(loc(".milestoneRows time").first).to_have_attribute("datetime", "2027-01-15")
    expect(loc(".milestoneRows time").last).to_have_attribute("datetime", "2027-01-12")
    expect(loc(".milestoneRows a").last).to_contain_text("Scheduled date")
    shot("recent")
    loc(".milestoneRows a").first.click()
    expect(loc("#panel .taskEditor")).to_be_visible()
    assert not errors, errors
    context.close()
    print("PASS owner links, active teams, progress, milestone dates, profile and task navigation, units and mobile filters")


with sync_playwright() as automation:
    for touch in (True, False):
        browser = launch_webkit(automation) if touch else launch_chrome(automation)
        worker = Popen(["node", "cloudflare/workspace-bridge.mjs"], cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True)
        try:
            exercise(browser, worker, touch)
        finally:
            browser.close()
            worker.stdin.close()
            worker.wait(timeout=15)
