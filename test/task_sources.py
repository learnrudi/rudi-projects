"""Task sources use synthetic initiative data, no external accounts or files."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
out = root / "output/playwright"
out.mkdir(parents=True, exist_ok=True)


def fixture(kind):
    return check_output(["node", "--input-type=module", "-e", """
      import {build} from "./scripts/package.mjs";
      import {createPlan,encodePlan} from "./src/plan.mjs";
      const p=createPlan("Invoice review","2027-02",process.argv[1],"Jules");
      p.connections={connectors:"Outlook · Google Drive",sources:"AP inbox · Vendor ledger · Internal archive"};
      p.team.push({name:"Guest",type:"human",access:{role:"viewer",tabs:{tasks:"view",library:"hidden"}}});
      p.tasks=["Check invoices","Confirm amounts"].map((name,i)=>({id:"t"+i,name,group:"Finance",
        start:"2027-02-01",end:"2027-02-01",kind:"work",assignee:"Jules",lead:"",notes:"",needs:[],status:"Planned"}));
      p.library={folders:[],items:[{id:"brief",title:"Payment policy",url:"https://example.org/policy"},
        {id:"log",title:"Invoice register",filename:"invoices.txt",data:"SGVsbG8="}],
        taskLinks:[{taskId:"t0",documentId:"brief"}]};
      process.stdout.write(build({mode:"editor",snapshot:encodePlan(p,"sample")}));
    """, kind], cwd=root)


def check(page, kind, width):
    find = page.locator
    panel = find("#panel")
    picker = find(".taskDocumentPicker")
    first = find('[data-task="t0"]')
    def tasks():
        find("#listTab").click()
    def open_task():
        first.locator(".taskTitle").click()
    def preference(enabled):
        find("#moreActions summary").click()
        find("#customizeTabs").click()
        toggle = panel.get_by_label("Show Data sources in the task list")
        assert toggle.is_checked() != enabled
        toggle.set_checked(enabled)
        panel.locator(".saveEdit").click()
        page.reload()
        tasks()
    tasks()
    assert ("showSources" in find("#chart").get_attribute("class")) == (kind == "role")
    if kind != "role":
        open_task()
        expect(panel.locator(".taskSources")).to_be_hidden()
        panel.locator(".taskDetails summary").first.click()
        expect(panel.get_by_label("Add data sources")).to_be_visible()
        page.keyboard.press("Escape")
        preference(True)
    if width <= 680:
        find("#viewOptions").click()
        page.get_by_label("Show detailed rows").check()
        find(".sheetTitle button").click()
    expect(first.locator(".sourceCell")).to_have_text("—")
    open_task()
    panel.get_by_label("Add data sources").click()
    expect(picker.locator("h3")).to_have_text(["Connectors", "Data sources", "Library"])
    picker.get_by_label("Outlook").check()
    search = picker.get_by_label("Search sources")
    search.fill("no matches")
    expect(picker).to_contain_text("No matching sources")
    search.fill("AP inbox")
    picker.get_by_label("AP inbox").check()
    search.fill("invoices.txt")
    picker.get_by_label("Invoice register").check()
    search.fill("")
    expect(picker.locator(":checked")).to_have_count(3)
    assert picker.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.screenshot(path=out / f"sources-picker-{width}.png")
    picker.get_by_role("button", name="Apply").click()
    expect(panel.locator(".taskSources .assignmentBadge")).to_have_count(3)
    panel.get_by_label("Edit data sources").click()
    picker.get_by_role("button",name="Clear all").click()
    picker.get_by_role("button",name="Cancel").click()
    expect(panel.locator(".taskSources .assignmentBadge")).to_have_count(3)
    panel.locator(".saveEdit").click()
    page.reload()
    tasks()
    expect(first.locator(".sourceName")).to_be_visible()
    expect(first.locator(".sourceName")).to_have_text("Outlook")
    expect(first.locator(".sourceMore")).to_have_text("+2")
    expect(first.locator(".taskDocCount")).to_have_text("2")
    assert find("#chart").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.screenshot(path=out / f"sources-list-{width}.png")
    open_task()
    page.screenshot(path=out / f"sources-task-{width}.png")
    expect(panel.locator(".taskSources")).to_contain_text("Invoice register")
    panel.get_by_label("Unlink Invoice register").click()
    expect(panel.locator(".taskSources .assignmentBadge")).to_have_count(2)
    panel.locator(".cancel").click()
    expect(first.locator(".sourceMore")).to_have_text("+2")
    find("#accessSettings").click()
    panel.get_by_label("Manage connectors and data sources").click()
    panel.get_by_label("Remove Outlook").click()
    panel.get_by_label("Add connector", exact=True).click()
    panel.get_by_role("button", name="Gmail", exact=True).click()
    panel.locator(".saveEdit").click()
    tasks()
    open_task()
    panel.get_by_label("Edit data sources").click()
    expect(picker.get_by_label("Gmail")).not_to_be_checked()
    expect(picker.get_by_label("Outlook")).to_be_checked()
    expect(picker).to_contain_text("No longer in Settings")
    picker.get_by_role("button",name="Cancel").click()
    page.keyboard.press("Escape")
    find("#accessSettings").click()
    page.get_by_label("Preview as Guest").click()
    tasks()
    assert "Invoice register" not in first.inner_html()
    open_task()
    assert "Internal archive" not in panel.inner_text() and "Invoice register" not in panel.inner_text()
    expect(panel.locator(".taskSources button")).to_have_count(0)
    page.keyboard.press("Escape")
    find(".exitPreview").click()
    tasks()
    open_task()
    panel.get_by_label("Edit data sources").click()
    picker.get_by_role("button",name="Clear all").click()
    picker.get_by_role("button",name="Apply").click()
    panel.locator(".saveEdit").click()
    page.reload()
    tasks()
    expect(first.locator(".sourceCell")).to_have_text("—")
    expect(first.locator(".taskDocCount")).to_have_text("2")
    page.get_by_label("Add task to Finance", exact=True).click()
    panel.get_by_label("Work item name").fill("Verify balance")
    panel.get_by_label("Add data sources").click()
    expect(picker.get_by_label("Outlook")).to_have_count(0)
    picker.get_by_label("Gmail").check()
    picker.get_by_label("Payment policy").check()
    picker.get_by_role("button", name="Apply").click()
    panel.locator(".saveEdit").click()
    expect(panel).to_be_hidden()
    page.reload()
    tasks()
    created = find(".job").filter(has_text="Verify balance")
    expect(created.locator(".sourceName")).to_have_text("Gmail")
    expect(created.locator(".sourceMore")).to_have_text("+1")
    preference(False)
    expect(find(".sourceCell:visible")).to_have_count(0)
    find(".taskTitle").filter(has_text="Verify balance").click()
    expect(panel.locator(".taskSources .sourceFile")).to_have_text("Payment policy")


with TemporaryDirectory() as folder, sync_playwright() as pw:
    browser = launch_chrome(pw)
    for kind, width in [("role", 1360), ("project", 768), ("campaign", 390), ("role", 320)]:
        path = Path(folder, kind+".html")
        path.write_bytes(fixture(kind))
        page = browser.new_page(viewport=dict(width=width, height=850), reduced_motion="reduce", has_touch=width<1000)
        page.set_default_timeout(4000)
        errors=[]
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.on("request", lambda req: errors.append(req.url) if req.url.startswith("http") else None)
        page.goto(path.as_uri())
        try:
            check(page, kind, width)
            print("PASS", kind, width)
        finally:
            assert not errors, errors
            page.close()
    browser.close()
