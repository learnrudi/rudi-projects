"""Exercise real signed portal routes against only the disposable example tenant."""
import json
from subprocess import Popen, PIPE
from urllib.parse import urlsplit
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit
from portal_workspace import BRIDGE, ROOT


def verify(browser, pipe, width):
    site = json.loads(pipe.stdout.readline())
    origin = site["origin"]
    errors = []

    def send(**msg):
        print(json.dumps(msg), file=pipe.stdin, flush=True)
        return json.loads(pipe.stdout.readline())

    def visit(role, path):
        page = browser.new_page(viewport={"width": width, "height": 840},
                                has_touch=width < 1000, service_workers="block")
        page.set_default_timeout(5000)
        page.on("pageerror", lambda error: errors.append(str(error)))

        def respond(route):
            request = route.request
            assert request.url.startswith(origin + "/")
            result = send(path=urlsplit(request.url).path, role=role, accept=request.headers.get("accept"),
                          body=request.post_data_json if request.method == "POST" else None)
            route.fulfill(**result)
        page.context.route("**/*", respond)
        assert page.goto(origin + path).ok
        return page

    assert send(path="second-fixture")
    owner = visit("owner", site["editor"] + "#permissions")
    panel = owner.locator("#panel")
    panel.get_by_role("button", name="Select viewer1@example.org", exact=True).click()
    access = panel.get_by_label("Initiative role", exact=True)
    access.select_option("manager")
    panel.get_by_role("button", name="Show all").click()
    panel.get_by_label("Open first", exact=True).select_option("board")
    panel.get_by_role("button", name="Move Calendar up").press("Enter")
    expect(panel.get_by_role("button", name="Move Calendar up")).to_be_focused()
    assert panel.evaluate("el=>el.scrollWidth <= el.clientWidth+1")
    Path("output").mkdir(exist_ok=True)
    owner.screenshot(path=f"output/roles-{width}.png")
    with owner.expect_popup() as preview:
        panel.get_by_role("button", name="Preview changes").click()
    expect(preview.value.locator(".taskBoard")).to_be_visible()
    expect(preview.value.locator("#addTask")).to_be_hidden()
    expect(preview.value.locator("#accessSettings")).to_be_hidden()
    preview.value.close()
    panel.get_by_role("button", name="Save permissions").click()
    expect(panel).to_contain_text("Saved for viewer1")
    owner.close()
    owner = visit("owner", "/projects/workspace/home#settings")
    owner.get_by_label("Additional initiative", exact=True).select_option("second")
    owner.get_by_label("Approved sign-in", exact=True).select_option("1")
    owner.get_by_label("Team member on this initiative").select_option("Teammate 1")
    owner.get_by_role("button", name="Review access", exact=True).click()
    modal = owner.locator("dialog[open]")
    modal.get_by_label("Include all listed items").check()
    modal.get_by_label("Initiative role", exact=True).select_option("manager")
    modal.get_by_label("Calendar", exact=True).check()
    modal.get_by_label("Open first", exact=True).select_option("calendar")
    with owner.expect_navigation():
        modal.get_by_role("button", name="Grant manager access").click()
    owner.close()

    if width == 820:
        assert send(path="enroll-directory")
    manager = visit("view", "/workspace/home#settings")
    links = manager.get_by_role("link", name="Manage", exact=True)
    expect(links).to_have_count(2)
    expect(manager.locator(".initiativeAccess")).to_have_count(0)
    manager.screenshot(path=f"output/manager-{width}.png")
    links.first.click()
    panel = manager.locator("#panel")
    expect(panel).to_contain_text("Project settings")
    expect(panel).not_to_contain_text("Branding")
    panel.get_by_role("button", name="Dates & brief").click()
    panel.get_by_label("Objective", exact=True).fill("Shared objective")
    with manager.expect_response(lambda r: r.request.method=="POST") as saved:
        panel.get_by_role("button", name="Save brief", exact=True).click()
    assert saved.value.ok, saved.value.status
    manager.reload()
    expect(manager.locator(".taskBoard")).to_be_visible()
    if not panel.is_visible():
        manager.locator("#accessSettings").click()
    panel.get_by_role("button", name="Manage access by email").click()
    expect(panel.get_by_role("button", name="Select viewer1@example.org", exact=True)).to_have_count(0)
    panel.get_by_role("button", name="Select new+guest@example.org", exact=True).click()
    expect(panel.get_by_label("Initiative role", exact=True).locator("option")).to_have_text(["Viewer","Contributor"])
    panel.get_by_role("button", name="Hide all").click()
    panel.get_by_label("Gantt", exact=True).select_option("view")
    panel.get_by_role("button", name="Save permissions").click()
    expect(panel).to_contain_text("Saved for new+guest")
    manager.close()
    second = visit("view", "/workspace/initiatives/second/")
    expect(second.locator(".workCalendar")).to_be_visible()
    second.close()
    guest = visit("guest", site["shared"]+"#calendar")
    expect(guest.locator("#workspaceTabs button:visible")).to_have_text(["Gantt"])
    expect(guest.locator("body")).not_to_contain_text("PRIVATE notes")
    guest.close()
    # Downgrade, exercise contributor-only edits, then immediately revoke.
    roster = json.loads(send(role="owner",path=site["editor"]+"/permissions")["body"])
    row = next(item for item in roster["viewers"] if item["id"]==1)
    payload = {key:row[key] for key in ("id","email","linkId","member","revision")}
    payload.update(projectRevision=roster["projectRevision"],tabs=["board","calendar"],
                   policy={"role":"contributor","first":"board"})
    assert send(role="owner",path=site["editor"]+"/permissions",body=payload)["status"]==200
    member = visit("view", site["view"])
    member.locator(".boardTitle").first.click()
    form = member.locator(".reviewSchedule")
    form.get_by_label("Status").select_option("In progress")
    member.once("dialog", lambda dialog: dialog.dismiss())
    member.keyboard.press("Escape")
    expect(form).to_be_visible()
    member.route("**"+site["view"],lambda route: route.fulfill(status=409),times=1)
    form.get_by_role("button",name="Save changes").click()
    expect(form.get_by_role("alert")).to_contain_text("Couldn’t confirm")
    with member.expect_navigation():
        form.get_by_role("button",name="Save changes").click()
    member.locator(".boardTitle").first.click()
    expect(form.get_by_label("Status")).to_have_value("In progress")
    assert send(role="view",tabs=[])
    assert member.reload().status==403
    member.close()
    assert not errors, errors
    print("PASS owner, two Manager assignments, delegated Gantt-only viewer, downgrade, stale write and removal",width)


with sync_playwright() as playwright:
    for launch, width in ((launch_chrome,1280),(launch_webkit,820),(launch_chrome,390)):
        browser = launch(playwright)
        with Popen(["node","--eval",BRIDGE],cwd=ROOT,stdin=PIPE,stdout=PIPE,text=True) as bridge:
            try:
                verify(browser,bridge,width)
            finally:
                bridge.stdin.close()
                browser.close()
