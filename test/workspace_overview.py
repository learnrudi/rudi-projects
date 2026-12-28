"""Exercise dashboard persistence and deep links with the isolated application Worker."""
from pathlib import Path
import json
import sys
from subprocess import PIPE, Popen
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome

ROOT = Path(__file__).resolve().parents[1]
HOST = "https://rudi-projects.learnrudi.com"
HOME = HOST + "/workspace"


def exercise(browser, pipe):
    errors = []
    context = browser.new_context(viewport=dict(width=1280, height=870), service_workers="block", offline=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(7000)

    def handle(route):
        request = route.request
        url = urlsplit(request.url)
        if url.scheme + "://" + url.netloc != HOST or url.query:
            errors.append("Unexpected outbound request")
            return route.abort()
        info = dict(path=url.path, email="owner@example.org", origin=request.headers.get("origin"))
        if request.method == "POST":
            info["body"] = request.post_data_json
        print(json.dumps(info), file=pipe.stdin, flush=True)
        route.fulfill(**json.loads(pipe.stdout.readline()))

    page.route("**/*", handle)
    loc = page.locator
    dialog = loc(".workspacePanel[open]")
    first = "Building RUDI Projects"

    def click(name):
        page.get_by_role("link", name=name, exact=True).click()

    def shot(name):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        if len(sys.argv) > 1:
            folder = Path(sys.argv[1])
            folder.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=folder / (name+".png"), animations="disabled")

    page.goto(HOME)
    expect(loc(".metric strong")).to_have_text(["2", "4", "4", "10"])
    shot("organization")
    loc(".metric").filter(has_text="AI teammates").click()
    expect(loc(".directoryTable tbody tr:visible")).to_have_count(4)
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
    shot("my-work")
    loc(".workBlock").filter(has_text="Work I supervise").locator(".workLine").first.click()
    expect(loc("#panel .taskEditor")).to_be_visible()
    expect(loc("#listTab")).to_have_attribute("aria-pressed", "true")
    page.keyboard.press("Escape")
    search_task = page.get_by_label("Search sections or tasks")
    search_task.fill("xyz task not present")
    expect(loc("#noMatches")).to_be_visible()
    search_task.fill("")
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
    loc(".teamProgress").filter(has_text="Build & QA").click()
    expect(loc(".directoryTable tbody tr:visible")).to_have_count(1)
    click("Overview")
    loc(".teamProgress").filter(has_text="No team assigned").click()
    expect(loc(".directoryTable tbody tr:visible")).to_have_count(7)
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
    loc('[title="Unlink '+first+'"]').click()
    dialog.locator(".primary").click()
    expect(dialog).to_have_count(0)
    click("My work →")
    expect(loc(".coverage")).to_contain_text("No linked team profile")
    click("Portfolio")
    expect(loc(".unitPick")).to_have_count(0)
    expect(loc(".planName")).to_have_count(2)
    click("Settings")
    for title in (first, "Launch verification"):
        loc('[title="Link profile for '+title+'"]').click()
        page.get_by_label("My team profile").select_option(label="Sam Lee")
        dialog.locator(".primary").click()
        expect(dialog).to_have_count(0)
    click("Overview")
    expect(loc(".metric strong")).to_have_text(["2", "3", "4", "10"])
    loc(".metric").filter(has_text="People").click()
    expect(loc(".directoryTable tbody tr:visible")).to_have_count(3)
    loc(".openPerson:visible").filter(has_text="Sam Lee").click()
    expect(dialog.locator(".workLine")).to_have_count(2)
    dialog.get_by_role("button", name="Close").click()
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
    assert not errors, errors
    context.close()
    print("PASS owner links, partial coverage, profile and task navigation, unit controls, phone names and filter restoration")


with sync_playwright() as automation:
    worker = Popen(["node", "cloudflare/workspace-bridge.mjs"], cwd=ROOT, stdin=PIPE, stdout=PIPE, text=True)
    chrome = launch_chrome(automation)
    try:
        exercise(chrome, worker)
    finally:
        chrome.close()
        worker.stdin.close()
        worker.wait(timeout=15)
