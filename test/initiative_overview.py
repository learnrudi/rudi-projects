"""Test shared overviews, weekly work and AI profile labels in the standalone editor."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
from browser import launch_chrome

URL = (Path(__file__).resolve().parents[1] / "index.html").as_uri()


def overviews(page):
    pane = page.locator("#overview")
    for kind, title in (("campaign", "Campaign"), ("role", "Operation")):
        page.goto(URL + "?example=" + kind)
        expect(pane.locator(".projectOverview")).to_be_visible()
        for width in (320, 390, 820, 1180, 1360):
            page.set_viewport_size({"width": width, "height": 820})
            assert pane.evaluate("e=>e.scrollWidth<=e.clientWidth"), (kind, width)
            expect(pane.locator(".progressToggle")).to_be_visible()
            expect(pane.locator(".overviewMembers")).to_be_visible()
        pane.get_by_role("button", name=title+" brief", exact=True).click()
        assert pane.locator("#objective").is_visible()
        pane.get_by_role("button", name="Resources", exact=True).click()
        assert not pane.locator("#objective").is_visible()
        if kind == "campaign":
            assert "4 prospects" in pane.locator(".pipelineTotals").inner_text()
            pane.locator(".followRow").first.click()
            assert "Drew Bell" == page.locator("#panel").get_by_label("Name", exact=True).input_value()
            page.keyboard.press("Escape")
            pane.get_by_role("button", name="View pipeline").click()
            assert page.locator("#pipelineTab").get_attribute("aria-pressed") == "true"
            continue
        assert pane.locator(".progressToggle strong").inner_text() == "40%"
        assert "Responsibilities" in pane.inner_text()
        assert "In review" in pane.inner_text() and "Blocked" in pane.inner_text()
        pane.locator(".progressToggle").press("Enter")
        pane.get_by_role("button", name="1 Blocked").click()
        assert page.locator(".job:visible").count() == 1
        page.locator("#overviewTab").click()
        page.locator("#weekStart").select_option("2027-04-05")
        assert pane.locator(".progressToggle strong").inner_text() == "0%"
        pane.locator(".overviewBlock").first.get_by_role("button", name="All ").click()
        pane.get_by_role("button", name="Mon · Sort morning messages").click()
        assert page.get_by_label("Start date", exact=True).input_value() == "2027-04-05"
        page.keyboard.press("Escape")
    print("PASS scoped overview, follow-ups, status filters and a future weekly occurrence")


def limited(page):
    with TemporaryDirectory() as folder:
        for kind in ("campaign", "role"):
            html = check_output(["node", "--input-type=module", "-e", """
              import {examplePlans} from "./scripts/examples.mjs";
              import {encodePlan} from "./src/plan.mjs";
              import {build} from "./scripts/package.mjs";
              const p=examplePlans().find(plan=>plan.type===process.argv[1]);
              p.team.push({type:"human",name:"Guest",access:{role:"viewer",tabs:{overview:"view"}}});
              process.stdout.write(build({mode:"editor",snapshot:encodePlan(p,"restricted")}));
            """,kind],cwd=Path(__file__).resolve().parents[1])
            path = Path(folder,kind+".html")
            path.write_bytes(html)
            page.goto(path.as_uri())
            page.locator("#accessSettings").click()
            page.get_by_label("Preview as Guest").click()
            pane = page.locator("#overview")
            pane.locator(".detailToggle").first.click()
            assert pane.locator(".overviewMembers,.workstream,.followRow,.pipelineTotals,.overviewRow,.roleMember,.progressToggle").count()==0
            assert not pane.get_by_role("button", name="Edit brief").count()
    print("PASS limited views hide team, pipeline, assigned work and editing actions")


def badges(page):
    page.goto(URL + "?example=role")
    panel = page.locator("#panel")
    page.get_by_role("button",name="Operation settings",exact=True).click()
    assert panel.locator(".connectionSummary").is_visible()
    panel.get_by_role("button",name="Manage connectors and data sources").click()
    panel.get_by_role("button",name="Add connector",exact=True).click()
    for provider in ("Gmail","Salesforce"):
        panel.get_by_role("button",name=provider,exact=True).click()
    panel.get_by_role("button",name="Remove Outlook",exact=True).click()
    panel.get_by_role("button",name="Add source",exact=True).click()
    panel.get_by_role("button",name="CRM contacts",exact=True).click()
    assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth")
    panel.locator(".saveEdit").click()
    page.reload()
    page.locator("#accessSettings").click()
    expect(panel.locator('.connectionSummary [data-kind="connectors"]')).to_have_text(["Supabase","Gmail","Salesforce"])
    page.keyboard.press("Escape")
    page.locator("#teamTab").click()
    member = page.locator('tr[data-name="Triage Agent"] .memberHeading')
    member.click()
    expect(panel.locator('.assignmentBadge[data-kind="context"]')).to_have_count(3)
    panel.get_by_role("button", name="Edit profile").click()
    supervisor = panel.get_by_role("combobox", name="Supervisor", exact=True).input_value()
    rules = panel.get_by_label("Permissions and approval rules").input_value()
    assert not panel.get_by_role("button",name="Add connector").count()
    for kind, selection in (("skill", "Research"), ("context", "CRM contacts")):
        panel.get_by_role("button", name="Add "+kind, exact=True).click()
        search = panel.get_by_label("Search or add a "+kind)
        search.fill(selection[:4])
        search.press("Enter")
        search.fill(selection.lower())
        expect(panel.get_by_role("status").filter(has_text="Already selected")).to_be_visible()
        search.fill("")
        if kind == "context":
            search.fill("x"*600)
            search.press("Enter")
            expect(panel.get_by_text("up to 600", exact=False)).to_be_visible()
            search.fill("Product notes, orders and open questions.")
            search.press("Enter")
        search.press("Escape")
        assert panel.is_visible() and search.is_hidden()
    assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth")
    panel.locator(".saveEdit").click()
    page.reload()
    member.click()
    names = panel.locator(".assignmentBadge").all_inner_texts()
    assert all(names.count(item)==1 for item in ["Research","RUDI Router","CRM contacts",
                                                 "Product notes, orders and open questions."])
    assert not {"Outlook","Gmail","Salesforce","Supabase"}.intersection(names)
    panel.get_by_role("button", name="Edit profile").click()
    assert panel.get_by_role("combobox", name="Supervisor", exact=True).input_value() == supervisor
    assert panel.get_by_label("Permissions and approval rules").input_value() == rules
    panel.get_by_role("button", name="Add context").click()
    panel.get_by_role("button", name="Edit as text").click()
    text = panel.get_by_label("Data context as text")
    assert "Product notes, orders and open questions." in text.input_value()
    text.fill("Discard this draft")
    panel.get_by_role("button", name="Back to member").click()
    assert panel.locator(".assignmentBadge").all_inner_texts() == names
    print("PASS saved badges, search, removal, duplicates, limits, permission isolation and cancel")


with sync_playwright() as pw:
    browser = launch_chrome(pw)
    errors = []
    for width in (1280, 320):
        page = browser.new_page(viewport={"width":width,"height":820},has_touch=width<680,reduced_motion="reduce")
        page.clock.set_fixed_time("2027-01-13T18:00:00Z")
        page.set_default_timeout(4500)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: errors.append(request.url) if request.url.startswith("http") else None)
        if width == 1280:
            limited(page)
            overviews(page)
        badges(page)
        page.close()
    assert not errors, errors
    browser.close()
