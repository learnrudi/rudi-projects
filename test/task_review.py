"""Exercise the review drawer against disposable, self-contained plans."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]


def fixture(kind):
    return check_output(["node", "--input-type=module", "-e", """
      import {build} from "./scripts/package.mjs";
      import {createPlan,encodePlan,validatePlan} from "./src/plan.mjs";
      const p=createPlan("Review launch","2027-02",process.argv[1],"Jules");
      for(const [name,library] of [["Reader","view"],["Guest","hidden"]]){
        p.team.push({name,type:"human",access:{role:"viewer",tabs:{gantt:"view",tasks:"view",library}}});
      }
      // Saved order deliberately differs from the expanded order in each view.
      p.tasks=[["a","Review proposal"],["b","Review slides"],["c","Read appendix"],["d","Review abstract"]]
        .map(([id,name])=>({id,name,kind:"work",status:"Planned",group:id==="c"?"Delivery":"Research",
          start:"2027-02-01",end:"2027-02-03",assignee:"Jules",lead:"",needs:[],
          notes:id==="a"?"Reference https://example.org/report":id==="d"?"Draft line. ".repeat(150):"",
          ...(id==="d"?{parentId:"a"}:{})}));
      p.library={folders:[],items:[{id:"doc",title:"Reviewer copy",url:"https://example.org/report"},
        {id:"file",title:"Checklist",filename:"check.txt",data:"SGVsbG8="}],
        taskLinks:[{taskId:"a",documentId:"doc"},{taskId:"a",documentId:"file"}]};
      process.stdout.write(build({mode:"editor",snapshot:encodePlan(validatePlan(p),"sample")}));
    """, kind], cwd=root)


def check_action_bar(panel):
    # Keep every control reachable, even when the row wraps on narrow phones.
    bar = panel.locator("form.taskEditor > .editActions")
    expect(bar.locator(".saveEdit")).to_be_visible()
    assert bar.evaluate("""bar => {
        const rect = bar.getBoundingClientRect()
        const panel = bar.closest('dialog').getBoundingClientRect()
        return Math.abs(panel.bottom - rect.bottom) < 2 &&
            [...bar.querySelectorAll('button:not([hidden])')].every(button => {
                const b = button.getBoundingClientRect()
                return b.left >= panel.left && b.right <= panel.right &&
                    button.contains(document.elementFromPoint(b.left + b.width/2, b.top + b.height/2))
            })
    }""")


def traverse(page):
    panel = page.locator("#panel")
    heading = panel.locator("#detail-title")
    previous = panel.get_by_role("button", name="Previous task")
    following = panel.get_by_role("button", name="Next task")
    position = panel.locator(".taskPosition")
    for tab in ["list", "gantt"]:
        page.locator("#"+tab+"Tab").click()
        page.locator('[data-task="a"]').press("Enter")
        expect(previous).to_be_disabled()
        expect(position).to_have_text("1 of 3")
        check_action_bar(panel)
        page.keyboard.press("ArrowUp")
        expect(heading).to_have_text("Review proposal")
        following.click()
        expect(heading).to_have_text("Review slides")
        expect(following).to_be_focused()
        page.keyboard.press("ArrowDown")
        expect(heading).to_have_text("Read appendix")
        expect(following).to_be_disabled()
        expect(previous).to_be_focused()
        page.keyboard.press("Escape")
        expect(page.locator('[data-task="c"]')).to_be_focused()

        page.locator(".taskFold").click()
        page.locator('[data-task="a"] .taskTitle').click()
        page.keyboard.press("ArrowDown")
        expect(heading).to_have_text("Review abstract")
        expect(position).to_have_text("2 of 4")
        assert not panel.locator(".taskDetails").evaluate("el=>el.open")
        notes = panel.get_by_label("Notes", exact=True)
        assert notes.evaluate("el=>el.scrollHeight<=el.clientHeight+2 && el.clientHeight>150")
        check_action_bar(panel)
        panel.locator(".discussion summary").click()
        for fraction in [0, .5, 1]:
            panel.evaluate("(el, n) => el.scrollTop = (el.scrollHeight - el.clientHeight) * n", fraction)
            check_action_bar(panel)
        assert panel.locator(".taskDetails > summary").bounding_box()["y"] < panel.locator(".editActions").bounding_box()["y"]
        assert position.bounding_box()["y"] < 55
        assert panel.evaluate("el=>el.scrollWidth<=el.clientWidth")
        previous.click()
        assert panel.evaluate("el=>el.scrollTop") == 0
        expect(heading).to_have_text("Review proposal")
        page.keyboard.press("Escape")
        page.locator(".taskFold").click()

    def search(text):
        options = page.locator("#viewOptions")
        if options.is_visible():
            options.click()
        page.get_by_label("Search sections or tasks").fill(text)
        if page.locator(".scheduleSheet").is_visible():
            page.locator(".sheetTitle button").click()

    search("Review")
    page.locator('[data-task="a"]').press("Enter")
    expect(position).to_have_text("1 of 3")
    following.click()
    expect(heading).to_have_text("Review abstract")
    following.click()
    expect(heading).to_have_text("Review slides")
    expect(following).to_be_disabled()
    page.keyboard.press("Escape")
    search("slides")
    page.locator('[data-task="b"]').press("Enter")
    expect(position).to_have_text("1 of 1")
    expect(previous).to_be_disabled()
    expect(following).to_be_disabled()
    page.keyboard.press("Escape")
    search("absent")
    expect(page.locator("#noMatches")).to_be_visible()
    search("")


def drafts(page):
    page.locator("#listTab").click()
    page.locator('[data-task="a"]').press("Enter")
    panel = page.locator("#panel")
    following = panel.get_by_role("button", name="Next task")
    notes = panel.get_by_label("Notes", exact=True)
    links = panel.locator(".taskLinks a")
    prompts = []

    def stay(dialog):
        prompts.append(dialog.message)
        dialog.dismiss()

    def protect():
        before = len(prompts)
        page.once("dialog", stay)
        following.click()
        assert len(prompts) == before+1 and "Discard" in prompts[-1]
        expect(panel.locator("h2")).to_have_text("Review proposal")

    expect(links).to_have_count(1)
    expect(links).to_contain_text("Reviewer copy")
    original = notes.input_value()
    raw = original + """. https://EXAMPLE.org/report [Outline](https://example.org/a_(b)).
    (http://example.org/draft?q=1&b=2#page). javascript:alert(0) https://user:pass@example.org/
    file:///example https:///broken https://bad\\@example.org/ <img onerror=alert(0)>"""
    notes.fill(raw)
    expect(links).to_have_count(3)
    expect(links.nth(1)).to_contain_text("Outline")
    assert links.evaluate_all("a=>a.map(x=>x.href)") == [
        "https://example.org/report", "https://example.org/a_(b)", "http://example.org/draft?q=1&b=2#page"]
    assert links.evaluate_all("a=>a.every(x=>x.target==='_blank'&&x.rel==='noopener noreferrer')")
    notes.press("ArrowDown")
    expect(notes).to_be_focused()
    protect()
    expect(notes).to_have_value(raw)
    notes.fill(original)
    panel.locator(".discussion summary").click()
    comment = panel.get_by_label("Add a comment")
    comment.fill("Check the draft.")
    check_action_bar(panel)
    comment.press("ArrowUp")
    expect(comment).to_be_focused()
    protect()
    expect(comment).to_have_value("Check the draft.")
    comment.fill("")
    panel.get_by_role("button", name="Add documents").click()
    picker = page.locator(".taskDocumentPicker[open]")
    picker.get_by_text("Upload file", exact=True).click()
    picker.locator("input[type=file]").set_input_files(dict(name="draft.txt", mimeType="text/plain", buffer=b"Draft"))
    picker.locator(".saveEdit").click()
    protect()
    expect(panel.get_by_role("button", name="Preview draft.txt")).to_be_visible()
    page.once("dialog", stay)
    page.keyboard.press("Escape")
    expect(panel).to_be_visible()
    page.once("dialog", lambda dialog: dialog.accept())
    following.click()
    expect(panel.locator("h2")).to_have_text("Review slides")
    page.keyboard.press("ArrowUp")
    expect(panel.get_by_role("button", name="Preview draft.txt")).to_have_count(0)
    panel.get_by_role("button", name="Add link", exact=True).click()
    picker.get_by_label("Document title").fill("Final outline")
    address = picker.get_by_label("Document URL")
    for invalid in ["javascript:alert(1)", "http://example.org/plain", "https://EXAMPLE.org/report"]:
        address.fill(invalid)
        picker.locator(".saveEdit").click()
        expect(picker.locator(".warning")).to_be_visible()
    address.fill("https://example.org/a_(b)")
    picker.locator(".saveEdit").click()
    protect()
    notes.fill(raw)
    expect(links).to_have_count(3)
    expect(links.nth(1)).to_contain_text("Final outline")
    panel.locator(".discussion summary").click()
    comment.fill("Ready for feedback.")
    summary = panel.locator(".taskDetails > summary")
    summary.click()
    status = panel.get_by_role("combobox", name="Status")
    status.press("ArrowDown")
    expect(status).to_be_focused()
    expect(panel.locator("h2")).to_have_text("Review proposal")
    title = panel.get_by_label("Work item name")
    title.fill("")
    summary.click()
    panel.locator(".saveEdit").click()
    expect(title).to_be_visible()
    expect(notes).to_have_value(raw)
    title.fill("Revised proposal")
    panel.locator(".saveEdit").click()
    expect(panel).to_be_hidden()
    page.reload()
    page.locator("#listTab").click()
    page.locator('[data-task="a"]').press("Enter")
    expect(panel.locator("h2")).to_have_text("Revised proposal")
    expect(notes).to_have_value(raw)
    expect(links).to_have_count(3)
    expect(panel.locator(".discussion p")).to_have_text("Ready for feedback.")
    expect(page.locator('[data-task="a"] .taskDocCount')).to_have_text("3")
    page.keyboard.press("Escape")


def permissions(page):
    for name in ["Reader", "Guest"]:
        page.locator("#accessSettings").click()
        page.get_by_label("Preview as "+name).click()
        page.locator("#listTab").click()
        page.locator('[data-task="a"]').press("Enter")
        panel = page.locator("#panel")
        expect(panel.locator("input,textarea,select,.taskDocAdd,.taskDocRemove,.saveEdit")).to_have_count(0)
        expect(panel.locator(".taskDocuments")).to_have_count(int(name=="Reader"))
        expect(panel.locator(".taskLinks a")).to_have_count(3)
        if name == "Guest":
            assert "Checklist" not in panel.inner_text() and "Reviewer copy" not in panel.inner_text()
        page.keyboard.press("ArrowDown")
        expect(panel.locator("h2")).to_have_text("Review slides")
        page.keyboard.press("Escape")
        page.locator(".exitPreview").click()


def retirement(page):
    panel = page.locator("#panel")
    page.locator("#listTab").click()
    page.locator('[data-task="a"]').press("Enter")
    panel.get_by_role("button", name="Retire task", exact=True).click()
    expect(panel).to_contain_text("Review abstract")
    expect(panel.locator("form")).to_have_count(0)
    page.keyboard.press("Escape")
    expect(page.locator('[data-task="a"]')).to_be_focused()
    page.locator('[data-task="b"] .taskTitle').click()
    expect(panel.locator("#detail-title")).to_have_text("Review slides")
    priority = panel.get_by_role("combobox", name="Priority", exact=True)
    priority.select_option("Urgent")
    panel.locator(".discussion summary").click()
    panel.get_by_label("Add a comment").fill("Keep this discussion.")
    panel.locator(".saveEdit").click()
    expect(page.locator("#rows .taskTitle").first).to_contain_text("Review slides")
    page.locator('[data-layout="board"]').click()
    expect(page.locator(".boardTitle").first).to_contain_text("Urgent priority")
    page.locator('[data-layout="list"]').click()
    page.reload()
    page.locator("#listTab").click()
    slide = page.locator('[data-task="b"]')
    slide.press("Enter")
    expect(priority).to_have_value("Urgent")
    panel.get_by_role("button", name="Retire task", exact=True).click()
    panel.locator(".saveEdit").click()
    expect(panel.get_by_label("Reason", exact=True)).to_be_focused()
    panel.get_by_label("Reason", exact=True).fill("Superseded")
    panel.get_by_label("Retired by", exact=True).fill("Jules")
    panel.get_by_role("combobox", name="Replacement task (optional)").select_option("a")
    panel.locator(".saveEdit").click()
    expect(slide).to_have_count(0)
    page.reload()
    page.locator("#listTab").click()
    expect(slide).to_have_count(0)
    menu = page.get_by_role("combobox", name="Filter by status", include_hidden=True)
    if not menu.is_visible():
        page.locator("#viewOptions").click()
    menu.select_option("retired")
    search = panel.get_by_label("Search retired tasks")
    search.fill("nothing matches")
    expect(panel).to_contain_text("No matching retired tasks")
    search.fill("superseded")
    panel.get_by_role("button", name="Review slides", exact=True).click()
    for text in ["Retired by Jules", "Superseded", "Replacement · Review proposal", "Keep this discussion."]:
        expect(panel).to_contain_text(text)
    panel.get_by_role("button", name="Restore task").click()
    expect(slide).to_have_count(1)
    slide.press("Enter")
    expect(priority).to_have_value("Urgent")
    panel.get_by_text("Retirement history", exact=True).click()
    expect(panel).to_contain_text("Restored ·")
    page.keyboard.press("Escape")


with TemporaryDirectory() as folder, sync_playwright() as pw:
    browser = launch_chrome(pw)
    for kind in ["project", "campaign", "role"]:
        file = Path(folder, kind+".html")
        file.write_bytes(fixture(kind))
        for width, height in [(1560, 900), (1180, 820), (768, 1024), (540, 720), (390, 844), (320, 568)]:
            page = browser.new_page(viewport=dict(width=width, height=height), reduced_motion="reduce", has_touch=width<1500)
            page.set_default_timeout(4500)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("request", lambda request: errors.append(request.url) if request.url.startswith("http") else None)
            page.goto(file.as_uri())
            traverse(page)
            if width in (1560, 390) and kind=="project":
                drafts(page)
                permissions(page)
            if kind == "project":
                clean = Path(folder, "retirement-"+str(width)+".html")
                clean.write_bytes(file.read_bytes())
                page.goto(clean.as_uri())
                retirement(page)
            assert not errors, errors
            page.close()
            print("PASS", kind, width)
    browser.close()
