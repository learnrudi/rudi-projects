"""Shared editor journeys with isolated, synthetic work and no external requests."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]


def fixture():
    return check_output(["node", "--input-type=module", "-e", """
        import {build} from "./scripts/package.mjs";
        import {createPlan,encodePlan,validatePlan} from "./src/plan.mjs";
        const p=createPlan("Release review","2027-02","project","Jules");
        p.team.push({name:"Guest",type:"human",access:{role:"viewer",tabs:{
          tasks:"view",gantt:"view",board:"view",calendar:"view",library:"hidden",deliverables:"view"}}});
        const url="https://example.org/review";
        p.tasks=[["draft","Prepare draft"],["hold","Blocked on draft"],["gate","Approval","decision"],
          ["meet","Review call","meeting"]].map(([id,name,kind="work"])=>({
          id,name,kind,status:"Planned",group:"Review",start:"2027-02-01",end:"2027-02-01",
          assignee:"Jules",lead:"",needs:id==="hold"?["draft"]:[],notes:id==="draft"?"See "+url:""}));
        p.library={folders:[],items:[{id:"doc",title:"Review copy",url},
          {id:"file",title:"Checklist",filename:"check.txt",data:"SGVsbG8="}],
          taskLinks:[{taskId:"draft",documentId:"doc"},{taskId:"draft",documentId:"file"}]};
        p.deliverables.push({id:"sample",name:"Review report",link:url,owner:"Jules",status:"In review",
          due:"2027-02-01",criteria:"Readable output"});
        process.stdout.write(build({mode:"editor",snapshot:encodePlan(validatePlan(p),"sample")}));
    """], cwd=root)


def check_board(page):
    find = page.locator
    expect(find(".boardLane")).to_have_count(4)
    expect(find('[data-layout="board"]')).to_have_attribute("aria-pressed","true")
    assert page.evaluate("history.state.taskLayout") == "board"
    page.reload()
    expect(find(".boardLane")).to_have_count(4)
    find(".boardTitle").first.press("Enter")
    expect(find(".taskPosition")).to_have_text("1 of 4")
    page.keyboard.press("ArrowDown")
    expect(find("#detail-title")).to_have_text("Blocked on draft")
    page.keyboard.press("Escape")
    expect(find('.boardTitle[data-task="hold"]')).to_be_focused()
    for name in ("Blocked on draft", "Approval"):
        move = page.get_by_label("Move "+name, exact=True)
        move.select_option("Done")
        expect(move).to_have_value("Planned")
    page.get_by_label("Move Prepare draft").select_option("In progress")
    expect(find('[data-status="In progress"] .boardTitle')).to_contain_text("Prepare draft")
    find(".quickSearch").fill("Approval")
    expect(find(".boardCard")).to_have_count(1)
    find('[data-layout="list"]').click()
    expect(find(".taskLine:visible")).to_have_count(1)
    find(".quickSearch").fill("")
    find('[data-layout="board"]').click()
    page.get_by_label("Timeline range").select_option("3")
    expect(find(".periodNav strong")).to_have_text("Q1 2027")
    page.get_by_label("Next period", exact=True).click()
    expect(find(".boardCard")).to_have_count(0)
    page.get_by_label("Timeline range").select_option("fit")
    expect(find(".boardCard")).to_have_count(4)
    find("#moreActions summary").click()
    find("#customizeTabs").click()
    find(".workViews").get_by_label("Show Calendar", exact=True).check()
    find(".openingView select").select_option("calendar")
    find("#panel .saveEdit").click()
    expect(find(".calGrid")).to_be_visible()
    assert page.evaluate("!('taskLayout' in history.state)")


def check_calendar(page):
    find = page.locator
    find('[data-control="week"]').click()
    expect(find(".calDay")).to_have_count(7)
    summaries = find(".calSummary:visible")
    expect(summaries).to_have_count(4)
    assert summaries.evaluate_all("items => items.every(el => getComputedStyle(el).borderLeftWidth === '0px')")
    expect(find(".calDetails")).to_have_count(0)
    find(".calDay:enabled").first.click()
    expect(find("#panel .calDayList")).to_be_visible()
    page.keyboard.press("Escape")
    find('[data-control="agenda"]').click()
    expect(find(".calEntry")).to_have_count(4)
    find(".calMeetings input").check()
    expect(find(".calEntry")).to_have_count(1)
    find(".calOpen").click()
    expect(find("#detail-title")).to_have_text("Review call")
    page.keyboard.press("Escape")
    expect(find(".calOpen")).to_be_focused()
    find(".calMeetings input").uncheck()
    find('[data-control="month"]').click()
    day = find('.calDay[data-date="2027-02-01"]')
    panel = find("#panel")
    expect(panel).not_to_be_visible()
    expect(find(".workCalendar .calDetails")).to_have_count(0)
    expect(find(".calSummary:visible")).to_have_count(2)
    find(".calSummary").first.click()
    expect(find("#detail-title")).to_have_text("Review call")
    expect(find(".taskPosition")).to_have_text("1 of 4")
    page.keyboard.press("Escape")
    expect(find(".calSummary").first).to_be_focused()
    # A dialog's close event is queued. Focus moved to a date in between
    # must survive the callback, or Enter will reopen the task instead.
    find(".calSummary").first.click()
    expect(panel).to_be_visible()
    day.evaluate("""date => new Promise(resolve => {
        const dialog=document.querySelector("#panel")
        dialog.addEventListener("close", () => resolve(true), {once:true})
        dialog.close()
        date.focus()
    })""")
    expect(day).to_be_focused(timeout=1500)
    find(".calMore").click()
    expect(panel.locator(".calEntry")).to_have_count(4)
    expect(find("#detail-title")).to_have_text("Mon, Feb 1, 2027")
    page.keyboard.press("Escape")
    expect(day).to_be_focused()
    # Escape returns keyboard focus to the date. Its hit area must stay
    # behind both the task titles and the overflow button on the next click.
    find(".calSummary").first.click(timeout=2500)
    expect(find("#detail-title")).to_have_text("Review call")
    page.keyboard.press("Escape")
    expect(find(".calSummary").first).to_be_focused()
    day.press("Enter")
    expect(panel.locator(".calDayList")).to_be_visible()
    page.keyboard.press("Escape")
    expect(day).to_be_focused()
    find(".calMore").click(timeout=2500)
    expect(panel.locator(".calEntry")).to_have_count(4)
    page.keyboard.press("Escape")
    day.press("Enter")
    expect(panel.locator(".calDayList")).to_be_visible()
    panel.locator(".calOpen").first.click()
    page.keyboard.press("ArrowDown")
    expect(find(".taskPosition")).to_have_text("2 of 4")
    notes = panel.get_by_label("Notes", exact=True)
    notes.fill("Unsaved Calendar draft")
    page.once("dialog", lambda dialog: dialog.dismiss())
    panel.locator(".calBack").click()
    expect(notes).to_have_value("Unsaved Calendar draft")
    page.once("dialog", lambda dialog: dialog.accept())
    panel.locator(".calBack").click()
    expect(panel.locator(".calOpen").nth(1)).to_be_focused()
    panel.get_by_role("button", name="Add meeting", exact=True).click()
    expect(find("#detail-title")).to_have_text("Add meeting")
    expect(panel.get_by_label("Start date")).to_have_value("2027-02-01")
    find("#closeDetails").click()
    expect(day).to_be_focused()
    empty = find('.calDay[data-date="2027-02-10"]')
    empty.locator("..").click(position={"x": 9, "y": 65})
    expect(panel.locator(".calEmpty")).to_be_visible()
    panel.get_by_role("button", name="Add task", exact=True).click()
    expect(panel.get_by_label("Start date")).to_have_value("2027-02-10")
    expect(panel.get_by_label("Finish date")).to_have_value("2027-02-10")
    find("#closeDetails").click()
    expect(empty).to_be_focused()
    page.set_viewport_size({"width": 390, "height": 844})
    day.click()
    expect(panel.locator(".calEntry")).to_have_count(4)
    page.keyboard.press("Escape")
    expect(day).to_be_focused()
    find("#viewOptions").click()
    find('.scheduleSheet [data-control="agenda"]').click()
    page.keyboard.press("Escape")
    expect(find(".agendaMode")).to_be_visible()
    page.set_viewport_size({"width": 1280, "height": 900})


def check_delivery(page):
    find = page.locator
    find("#deliverablesTab").click()
    due = find('.deliveryFilters [aria-label="Due date"]')
    due.select_option("No date")
    expect(find(".recordLine")).to_have_count(0)
    due.select_option("")
    find(".itemTitle").click()
    panel = find("#panel")
    expect(panel.locator(".deliveryEvidence a")).to_have_attribute("href", "https://example.org/review")
    expect(panel.get_by_text("Preview Checklist")).to_be_visible()
    panel.get_by_label("Output URL").fill("bad")
    panel.locator(".acceptDelivery").click()
    expect(panel).to_be_visible()
    page.once("dialog", lambda dialog: dialog.dismiss())
    panel.get_by_text("Prepare draft", exact=True).click()
    expect(panel.get_by_label("Output URL")).to_have_value("bad")
    panel.locator(".deliveryChoice").select_option(label="Review copy")
    panel.locator(".acceptDelivery").click()
    expect(find(".itemState select")).to_have_value("Accepted")
    find("#accessSettings").click()
    page.get_by_label("Preview as Guest").click()
    find("#deliverablesTab").click()
    find(".itemTitle").click()
    expect(panel.locator(".editActions,.deliveryChoice")).to_have_count(0)
    assert "Checklist" not in panel.inner_text() and "Review copy" not in panel.inner_text()
    page.keyboard.press("Escape")
    find("#listTab").click()
    find('[data-layout="board"]').click()
    expect(find(".boardCard select,.boardTitle[draggable=true]")).to_have_count(0)
    find("#calendarTab").click()
    expect(find(".agendaMode .calAdd")).to_have_count(0)
    find('[data-control="month"]').click()
    find('.calDay[data-date="2027-02-01"]').click()
    expect(panel.locator(".calDayList")).to_be_visible()
    expect(panel.locator(".calAdd,.taskDocAttach,.taskDocCount")).to_have_count(0)
    panel.locator(".calOpen").first.click()
    expect(panel.locator("form,.saveEdit")).to_have_count(0)
    panel.locator(".calBack").click()
    page.keyboard.press("Escape")


def check_spacing(page, kind):
    page.goto((root/"index.html").as_uri()+"?example="+kind+"#calendar")
    for key in ["calendar", "list", "board", "gantt", "library", "deliverables"]:
        if key == "deliverables" and not page.locator("#deliverablesTab").is_visible():
            continue
        page.locator("[data-layout=board]" if key=="board" else "#"+key+"Tab").click()
        for width in (1280, 768, 390, 320):
            page.set_viewport_size({"width": width, "height": 850})
            page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
            assert page.evaluate("""() => {
                const visible=s=>[...document.querySelectorAll(s)].find(e=>e.offsetWidth)
                const tabs=visible('#workspaceTabs'), bar=visible('#schedule .timeTools,#records .viewFilters')
                const body=visible('.calBody,.boardLanes,.recordList,.libraryList,#chart .sticky')
                const grid=visible(".calGrid")
                if(grid && (grid.clientWidth+3<body.clientWidth || visible(".calDetails")))return false
                const gap=body.getBoundingClientRect().top-tabs.getBoundingClientRect().bottom
                return gap>=32 && gap<=45 && bar.scrollWidth<=bar.clientWidth+1 &&
                    document.documentElement.scrollWidth<=innerWidth
            }"""), (kind, key, width)
    print("PASS one control row", kind)


with TemporaryDirectory() as temp, sync_playwright() as pw:
    browser = launch_chrome(pw)
    errors = []
    file = Path(temp)/"review.html"
    file.write_bytes(fixture())
    page = browser.new_page(viewport={"width":1280, "height":900}, reduced_motion="reduce")
    page.set_default_timeout(4500)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: errors.append(r.url) if r.url.startswith("http") else None)
    page.goto(file.as_uri()+"#board")
    check_board(page)
    check_calendar(page)
    check_delivery(page)
    print("PASS work layouts, filters, review, acceptance and permissions")
    # The operation example has tasks and deliverables in the week of January 11.
    page.clock.set_fixed_time("2027-01-13T12:00:00")
    for kind in ["project", "campaign", "role"]:
        check_spacing(page, kind)
    assert not errors, errors
    browser.close()
