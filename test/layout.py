"""Optional browser regression for the standalone editor. Requires Python Playwright and Chrome."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from browser import launch_chrome

ROOT = Path(__file__).resolve().parents[1]


def fixture(kind, count):
    return check_output(["node", "--input-type=module", "-e", """
        import {createPlan, encodePlan, updateTask} from "./src/plan.mjs";
        import {build} from "./scripts/package.mjs";
        let p = createPlan("Design and engineering · quarterly plan", "2028-12", process.argv[1]);
        if (Number(process.argv[2])) {
          p.objective="Coordinate the quarterly release. ".repeat(4);
          p.strategy="Prepare, review and publish the work. ".repeat(6);
          p.target="A complete handoff with a recorded decision.";
          // Sixteen members force scrolling even with compact desktop rows.
          p.team=Array.from({length:16},(_,i)=>({name:"Member "+i,type:i?"agent":"human",role:"Design and engineering"}));
          if(p.type==="project")p.deliverables=Array.from({length:18},(_,i)=>({
            id:"d"+i,name:"Output "+i,status:"Planned",link:"https://example.org/review/"+i}));
        }
        for(let n = 0; n < Number(process.argv[2]); ++n) {
          p = updateTask(p, {id:"t"+n, name:"Review milestone "+n, group:n%8===0?"0 · Research":"Phase "+(n%8),
            kind:"work", assignee:"", lead:"Design", start:n%8===5?"2029-01-12":"2028-12-01",
            end:n%8===6?"2029-02-28":n%8===5?"2029-01-13":"2028-12-10",
            status:"Planned", notes:"", needs:[]});
        }
        process.stdout.write(build({mode:"editor", snapshot:encodePlan(p,"layout")}));
    """, kind, str(count)], cwd=ROOT)


def measure(page):
    return page.evaluate("""() => {
      const box = selector => {
        const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect();
        return [x,y,width,height].map(Math.round);
      };
      return {logo:box('.wordmark'), tabs:box('#workspaceTabs'), actions:box('#moreActions'),
              bar:box('header'), overflow:document.documentElement.scrollWidth > innerWidth};
    }""")


def check_schedule_surface(page):
    """Navigation and calendar marks remain distinct without a card around the rows."""
    assert page.locator("#chart").evaluate("el => el.scrollWidth <= el.clientWidth"), (
        "The last day's resize handle must not scroll the calendar sideways"
    )
    framed = page.locator("#chart, #chart .axis, #chart .fold, #chart .job, #chart #filter").evaluate_all("""
        nodes => nodes.filter(el => {
          const css = getComputedStyle(el);
          return css.boxShadow !== "none" || css.borderRadius !== "0px" ||
            ["Top", "Right", "Bottom", "Left"].some(side => css["border"+side+"Width"] !== "0px");
        }).map(el => el.id || el.className)
    """)
    assert not framed, ("Unexpected frame around schedule content", framed[:4])


def check_phase_colors(page):
    """Eight groups exercise the full palette, its wrap and the shared Tasks headings."""
    styles = page.locator("#rows .group").evaluate_all("""
        groups => groups.map(group => {
          const fold = group.querySelector(".fold");
          return {
            bar: getComputedStyle(group.querySelector(".mark.work")).backgroundColor,
            stripe: getComputedStyle(fold, "::before").backgroundColor,
            band: getComputedStyle(fold).backgroundColor
          };
        })
    """)
    assert len(styles) == 8
    assert len({row["bar"] for row in styles}) == 7, "Phase bars repeat too soon"
    assert len({row["band"] for row in styles}) == 7, "Every phase needs its own tint"
    assert styles[0] == styles[7]
    assert all(row["bar"] == row["stripe"] != row["band"] for row in styles)
    first = page.locator("#rows .fold").first
    assert not first.locator(".seq").count()
    assert first.locator(".sectionName").inner_text() == "0 · Research"
    assert page.locator(".when.inside").first.evaluate("""
        el => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)"
    """), "Dates inside long bars need a readable backing"


def check_sections(page):
    page.locator("#ganttTab").click()
    form = page.locator("form.editor")
    submit = form.locator(".saveEdit")
    page.get_by_role("button", name="More ways to add", exact=True).click()
    page.get_by_role("button", name="Add section", exact=True).click()
    form.get_by_label("Section name").fill("Launch")
    submit.click()
    page.reload()
    page.locator("#listTab").click()
    group = page.locator(".group").filter(has_text="Launch")
    assert group.is_visible() and group.locator(".job").count() == 0
    assert group.locator(".sectionTotal").inner_text() == "No tasks"
    assert not group.locator(".sectionCheck").count()
    group.locator(".phaseAdd").click()
    form.get_by_label("Work item name").fill("Publish")
    submit.click()
    if page.locator("#viewOptions").is_visible():
        page.locator("#viewOptions").click()
    assert page.locator("#expandAll").is_visible() == (page.locator(".group").count() > 1)
    if page.locator(".scheduleSheet").is_visible():
        page.keyboard.press("Escape")
    assert group.locator(".taskFold").count() == 0
    group.get_by_text("Publish", exact=True).click()
    form.get_by_role("button", name="Add subtask", exact=True).click()
    assert form.get_by_label("Parent task").locator("option:checked").inner_text()=="Publish"
    form.get_by_label("Work item name").fill("Proofread")
    form.get_by_label("Assigned to").fill("Pat")
    form.get_by_role("combobox", name="Status").select_option(label="In progress")
    submit.click()
    page.reload()
    for tab in ("ganttTab", "listTab"):
        page.locator("#"+tab).click()
        assert group.locator(".subtask").count() == 1
        assert group.locator(".taskTitle").all_text_contents() == ["Publish", "Proofread"]
        assert group.locator(".addSubtask").count() == 1
        group.locator(".fold").click()
        assert not group.get_by_text("Proofread", exact=True).is_visible()
        group.locator(".fold").click()
    assert group.locator(".subtask").is_hidden()
    group.locator(".taskFold").click()
    group.get_by_text("Proofread", exact=True).click()
    assert form.get_by_label("Assigned to").input_value() == "Pat"
    form.locator(".cancel").click()
    group.locator(".phaseRename").click()
    form.get_by_label("Section name").fill("Release review")
    submit.click()
    assert page.locator(".group").filter(has_text="Release review").locator(".subtask").count() == 1
    page.locator("#analyticsTab").click()
    assert page.locator(".activeWork").get_by_text("Proofread", exact=True).is_visible()
    assert page.locator(".activeWork").get_by_text("Pat", exact=True).is_visible()
    print("PASS section first, task, subtask, reload, fold, rename and activity")


def check_footer(page, tab, populated):
    schedule = tab in ("ganttTab", "listTab") and populated
    footer = page.locator("footer")
    assert footer.locator(".key").is_visible() == (schedule and tab == "ganttTab")
    width = page.viewport_size["width"]
    assert footer.locator("#hint").is_visible() == (schedule and width > (1000 if tab == "ganttTab" else 680))
    if not schedule:
        return
    assert footer.locator("#storageNote").is_visible() and footer.locator("#progress").is_visible()
    bar = footer.bounding_box()
    chart = page.locator("#chart").bounding_box()
    assert abs(chart["y"] + chart["height"] - bar["y"]) < 1
    assert abs(bar["y"] + bar["height"] - page.viewport_size["height"]) < 1
    if width >= 768:
        assert bar["height"] <= 28, ("Expected one compact row", bar)
    assert footer.evaluate("el => el.scrollWidth <= el.clientWidth")


def check_scroll(page):
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    footer = page.locator("footer")
    before = footer.bounding_box()
    assert before["y"] + before["height"] <= page.viewport_size["height"] + 1
    active = page.locator("#overview:visible, #team:visible, #records:visible, #chart:visible")
    assert active.evaluate("el=>getComputedStyle(el).scrollbarWidth==='none'")
    active.focus()
    assert active.evaluate("el=>getComputedStyle(el).outlineStyle==='none'")
    if active.evaluate("el => el.scrollHeight > el.clientHeight + 1"):
        active.evaluate("el => el.scrollTop = el.scrollHeight")
        assert active.evaluate("el => el.scrollTop > 0")
        assert footer.bounding_box() == before and page.evaluate("scrollY") == 0
        assert page.locator("header").bounding_box()["y"] == 0
        active.evaluate("el => el.scrollTop = 0")


def check_phase_edits(page, count):
    page.locator("#ganttTab").click()
    form = page.locator("form.editor")
    title = form.get_by_label("Work item name")
    phase = form.get_by_role("combobox", name="Phase", exact=True)
    new_name = form.get_by_label("New phase name")
    groups = page.locator("#rows .group")
    save = form.locator(".saveEdit")
    if count:
        first = groups.first
        fold = first.locator(".fold")
        fold.click()
        add_task = first.get_by_role("button", name="Add task to 0 · Research")
        assert add_task.count() == 1
        add_task.press("Enter")
        assert fold.get_attribute("aria-expanded") == "false"
        assert phase.locator("option:checked").inner_text() == "0 · Research"
        title.fill("Confirm scope")
        form.get_by_label("Assigned to").fill("Alex")
        save.click()
        assert fold.get_attribute("aria-expanded") == "true"
        assert first.get_by_text("Confirm scope", exact=True).is_visible()
        page.locator("#listTab").click()
        first.get_by_text("Confirm scope", exact=True).click()
        assert form.get_by_label("Assigned to").input_value() == "Alex"
        form.locator(".taskDetails > summary").click()
        phase.select_option(label="Phase 2")
        save.click()
        assert first.get_by_text("Confirm scope").count() == 0
        assert groups.nth(2).get_by_text("Confirm scope").is_visible()
        page.locator("#addTask").click()
        assert phase.input_value() == ""
        title.fill("Check release")
        save.click()
        assert form.is_visible() and phase.evaluate("el => el.validity.valueMissing")
        phase.select_option(label="Phase 5")
        start = form.get_by_label("Start date")
        finish = form.get_by_label("Finish date")
        assert "2029-01-12" <= start.input_value() <= finish.input_value() <= "2029-01-13"
        start.fill("2029-01-08")
        phase.select_option(label="Phase 1")
        assert start.input_value() == "2029-01-08"
        form.get_by_role("combobox", name="Type").select_option(label="Milestone")
        assert finish.is_disabled() and finish.input_value() == start.input_value()
        phase.select_option(label="+ New phase")
        new_name.fill(" phase 2 ")
        save.click()
        assert "already exists" in form.locator(".editInfo").inner_text()
        form.locator(".cancel").click()
        assert groups.count() == 8
        groups.nth(5).locator(".phaseAdd").click()
        assert "2029-01-12" <= start.input_value() <= finish.input_value() <= "2029-01-13"
        phase.select_option(label="+ New phase")
    else:
        page.locator("#startProject").click()
    title.fill("Check release")
    new_name.fill("Release")
    save.click()
    assert groups.count() == (9 if count else 1)
    assert groups.last.get_by_text("Check release", exact=True).is_visible()
    assert groups.last.get_by_role("button", name="Add task to Release").is_visible()
    page.reload()
    page.locator("#listTab").click()
    assert groups.last.get_by_text("Check release", exact=True).is_visible()
    print("PASS phase selection, creation and persistence", count)


def check_viewer(page, folder):
    path = Path(folder) / "viewer.html"
    path.write_bytes(check_output(["node", "--input-type=module", "-e", """
        import {createPlan, encodePlan} from "./src/plan.mjs";
        import {build} from "./scripts/package.mjs";
        const p = createPlan("Private project", "2028-01");
        const task = {id:"t", name:"Plan", group:"First", kind:"work", assignee:"",
          lead:"Team", start:"2028-01-01", end:"2028-01-01", status:"Planned", notes:"", needs:[]};
        p.tasks.push(task,{...task,id:"m",kind:"meeting"});
        const profile = {client:"Example team",title:"Launch plan",period:"Q1 2028",
          updated:"2027-12-19",objective:"Plan the launch.",activities:[
            {id:"t",title:"Plan",team:"Leads",group:"First",kind:"work"},{id:"m",kind:"meeting"}]};
        process.stdout.write(build({snapshot:encodePlan(p,"layout"),profile}));
    """], cwd=ROOT))
    page.goto(path.as_uri())
    for width in (1366, 390, 320):
        page.set_viewport_size({"width": width, "height": 768})
        assert not page.locator("#objective").is_visible(), "The brief pushes down the first activity"
        assert page.locator(".job").first.is_visible()
        # Simulate the previous frame's cached width during a viewport shrink.
        assert page.locator("#chart").evaluate("""chart => {
            const before = chart.style.getPropertyValue("--chart-width")
            chart.style.setProperty("--chart-width", "1600px")
            const fits = chart.querySelector("#scheduleProgress").offsetWidth <= chart.clientWidth
            chart.style.setProperty("--chart-width", before)
            return fits
        }""")
        check_schedule_surface(page)
        details = page.get_by_text("Details", exact=True)
        details.press("Enter")
        assert page.locator("#objective").inner_text() == "Plan the launch."
        assert page.locator("#dates time").is_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        details.press("Space")
        assert not page.locator("#dates").is_visible()
        assert page.locator(".job").first.bounding_box()["y"] < 768 / 3
    print("PASS compact schedule and keyboard access to the brief and reviews")


with TemporaryDirectory() as folder, sync_playwright() as playwright:
    browser = launch_chrome(playwright)
    page = browser.new_page()
    page.set_default_timeout(3000)
    check_viewer(page, folder)
    for kind, count in (("project", 26), ("campaign", 26), ("project", 0)):
        path = Path(folder) / (f"{kind}-{count}.html")
        path.write_bytes(fixture(kind, count))
        page.goto(path.as_uri())
        for width in (1440, 1024, 768, 390, 320):
            page.set_viewport_size({"width": width, "height": 800})
            page.locator("#overviewTab").click()
            assert page.get_by_text("Design and engineering · quarterly plan", exact=True).filter(visible=True).count() == 1, "Overview repeats the project title"
            assert page.locator("#overview").get_by_role("button", name="Edit brief").is_visible()
            if width <= 390 and kind == "project":
                assert page.locator("#workspaceTabs").evaluate("el => el.scrollWidth > el.clientWidth && getComputedStyle(el).overflowX==='auto'")
            if width >= 1024:
                assert page.locator("#overview").evaluate("el => el.scrollHeight <= el.clientHeight"), (kind,width,page.locator("#overview").evaluate("el=>[el.scrollHeight,el.clientHeight]"))
            if count:
                page.locator("#overview").get_by_role("button",name="View all 16 members",exact=False).click()
                assert page.locator("#team .member:visible").count()==16
                page.locator("#overviewTab").click()
            initial = measure(page)
            assert not page.locator("#exportPlan").is_visible(), "Secondary commands take up the header"
            assert initial["logo"][1] < initial["actions"][1]+initial["actions"][3]
            assert initial["actions"][1] < initial["logo"][1]+initial["logo"][3]
            more = page.get_by_text("More", exact=True)
            more.press("Enter")
            for command in ("exportPlan", "newPlan", "print", "saveCopy"):
                assert page.locator("#"+command).is_visible()
            page.keyboard.press("Escape")
            assert not page.locator("#print").is_visible()
            assert measure(page) == initial
            if width == 390 and kind == "project" and count:
                more.click()
                with page.expect_download() as download:
                    page.locator("#saveCopy").click()
                assert download.value.suggested_filename.endswith(".html")
                assert not page.locator("#saveCopy").is_visible()
            for tab in page.locator("#workspaceTabs button:visible").all():
                tab.click()
                check_footer(page, tab.get_attribute("id"), bool(count))
                if tab.get_attribute("id") in ("ganttTab", "listTab"):
                    check_schedule_surface(page)
                    if count:
                        check_phase_colors(page)
                if tab.get_attribute("id") == "teamTab" and count:
                    assert page.locator("#team").evaluate("el => el.scrollHeight > el.clientHeight")
                    check_scroll(page)
                    last = page.locator("#team button.memberHeading").last
                    last.scroll_into_view_if_needed()
                    scroll = page.locator("#team").evaluate("el => el.scrollTop")
                    last.click()
                    assert page.locator("#panel.memberDrawer").is_visible()
                    page.keyboard.press("Escape")
                    page.wait_for_function('document.activeElement?.closest(".member")?.dataset.name==="Member 15"')
                    assert page.locator("#team").evaluate("el => el.scrollTop") == scroll
                check_scroll(page)
                actual = measure(page)
                assert actual == initial, (kind, width, tab.inner_text(), initial, actual)
                assert actual["tabs"][3] == (36 if width > 680 else 44)
                assert tab.evaluate("""el=>{
                    const t=el.getBoundingClientRect(), s=el.parentElement.getBoundingClientRect()
                    return t.left>=s.left-1 && t.right<=s.right+1 && t.bottom<=s.bottom+1
                }"""), "Selected tab is clipped"
                assert initial["logo"][2] <= (36 if width <= 680 else 46)
                work = tab.get_attribute("id") in ("ganttTab","listTab")
                for control in ("#addTask","#addSection"):
                    assert page.locator(control).is_visible() == work
                if work:
                    assert page.locator("#addTask").bounding_box()["height"] == (32 if width > 680 else 44)
                assert not actual["overflow"], (kind, width, actual)
                assert tab.get_attribute("aria-pressed") == "true"
                assert actual["tabs"][1] >= actual["actions"][1] + actual["actions"][3]
            print("PASS", kind, count, width, "px", initial["bar"])
        check_phase_edits(page, count)
        page.goto(path.as_uri()+"?fresh")
        check_sections(page)
    browser.close()
