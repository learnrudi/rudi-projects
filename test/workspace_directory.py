"""Exercise the owner Team directory against an isolated Worker with synthetic plans."""
from pathlib import Path
import json
import sys
from subprocess import PIPE, Popen
from urllib.parse import quote, urlsplit

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit


ROOT = Path(__file__).resolve().parents[1]
HOST = "https://workspace.invalid"
FIXTURE_ORIGIN = "https://rudi-projects.learnrudi.com"
HOME = HOST + "/workspace"
DESTINATION = "Directory test"


def exercise(browser, pipe, touch):
    # A second writable destination catches accidental fallback from a scoped Add.
    other = dict(name="Alternate team", type="project", month="2027-01", team=[], tasks=[])
    print(json.dumps(dict(path="/workspace/api", email="owner@example.org", body=dict(action="save", plan=other))),
          file=pipe.stdin, flush=True)
    assert json.loads(pipe.stdout.readline())["status"] == 200
    errors, writes = [], []
    fail = {}
    # WebKit blocks offline requests before interception. Every request here is
    # routed from a reserved .invalid URL to Miniflare, including on WebKit.
    context = browser.new_context(viewport=dict(width=820 if touch else 1280, height=870),
                                  service_workers="block", offline=not touch, has_touch=touch, is_mobile=touch)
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
            body = info["body"] = request.post_data_json
            if body["action"].startswith("directory"):
                writes.append(body)
                if fail.pop("stale", False):
                    info["body"] = dict(body, revision="stale")
        print(json.dumps(info), file=pipe.stdin, flush=True)
        response = json.loads(pipe.stdout.readline())
        if request.method == "POST" and body["action"] == "directoryEdit" and fail.pop("receipt", False):
            return route.abort()
        route.fulfill(**response)

    context.route("**/*", handle)
    loc = page.locator
    form = loc(".teamForm")
    visible = loc(".teamRoster tr.profile")
    assignments = loc(".teamAssignment")
    initiative = page.get_by_label("Filter by team initiative")
    search = page.get_by_role("searchbox")
    widths = (540, 768, 820, 1024, 1180) if touch else (320, 375, 650, 768, 820, 1024, 1180, 1280)

    def button(name, parent=page):
        return parent.get_by_role("button", name=name, exact=True)

    def activate(control):
        control.tap() if touch else control.click()

    def check_width(width, name):
        height = {768: 1024, 1180: 820}.get(width, 870)
        page.set_viewport_size(dict(width=width, height=height))
        page.wait_for_function("width=>document.documentElement.clientWidth===width", arg=width, timeout=2000)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (width, name)
        assert loc(".teamRoster, .teamRoster td, .teamTools, .teamForm, .teamFields").evaluate_all(
            "els=>els.every(el=>el.scrollWidth<=el.clientWidth+1)"), (width, name, errors)
        if touch:
            size = loc("main :is(button,select,a):visible").evaluate_all(
                "els=>els.filter(el=>el.offsetWidth<44||el.offsetHeight<44).map(el=>[el.className,el.offsetWidth,el.offsetHeight])")
            assert not size, (width, name, size)
        if len(sys.argv) > 1:
            prefix = "webkit" if touch else "chrome"
            page.screenshot(path=str(Path(sys.argv[1])/f"{prefix}-{name}-{width}.png"))

    def start_add(name, scoped=False):
        activate(button("Add to initiative"))
        form.get_by_label("Team member", exact=True).select_option(
            label=f"{name} · {'AI agent' if name == 'Build Agent' else 'Person'} · Building RUDI Projects")
        where = form.get_by_label("Initiative", exact=True)
        if scoped:
            options = form.get_by_label("Team member", exact=True).locator("option").all_text_contents()
            assert not any(value.startswith("Sam Lee · ") for value in options)
            expect(where).to_be_disabled()
            expect(where.locator("option")).to_have_text(DESTINATION)
        else:
            expect(where.locator("option")).to_have_text(["Choose an initiative", "Alternate team", DESTINATION])
            where.select_option(label=DESTINATION)

    def submit(name="Save changes"):
        activate(button(name, form))
        expect(form).to_have_count(0)

    page.goto(HOME+"#team")
    expect(visible).to_have_count(8)
    expect(loc(".teamTools select")).to_have_count(3)
    expect(loc("h1")).to_have_class("tabTitle")
    expect(loc(".teamRoster th")).to_have_text(["Name", "Type", "Role", "Group", "Initiative", "Supervisor"])
    expect(visible.locator(".personName").filter(has_text="Sam Lee")).to_have_count(2)
    expect(visible.filter(has_text="Building RUDI Projects")).to_have_count(4)
    first = visible.filter(has_text="Building RUDI Projects").filter(has=loc(".personName").filter(has_text="Sam Lee"))
    expect(first.locator(".openPerson")).to_contain_text("Sam Lee")
    expect(first.locator("button, select")).to_have_count(0)
    expect(loc(".teamCount")).to_have_count(0)
    activate(button("Sort by initiative"))
    expect(loc("th.personPlan")).to_have_attribute("aria-sort", "ascending")
    initiative.select_option(label="Studio")
    expect(visible).to_have_count(4)
    expect(visible.filter(has_text="Building RUDI Projects")).to_have_count(0)
    expect(button("Add to initiative")).to_be_hidden()
    activate(button("Clear filters"))
    expect(visible).to_have_count(8)
    check_width(768 if touch else 375, "directory")
    start_add("Build Agent")
    expect(form.get_by_role("alert")).to_have_text("Add a human to this initiative first.")
    expect(button("Add to initiative", form)).to_be_disabled()
    submit("Cancel")
    start_add("Sam Lee")
    role = form.get_by_label("Role on this initiative")
    role.select_option(label="Custom role…")
    custom = form.get_by_label("Custom role", exact=True)
    custom.fill("   ")
    activate(button("Add to initiative", form))
    expect(form.get_by_role("alert")).to_have_text("Enter a role.")
    custom.fill("Review")
    form.get_by_label("Group", exact=True).select_option(label="Delivery")
    check_width(820 if touch else 320, "add")
    submit("Add to initiative")
    expect(loc("#message")).to_contain_text("added to Directory test")
    expect(visible).to_have_count(1)
    expect(initiative.locator("option:checked")).to_have_text(DESTINATION)
    expect(loc(".teamRoster th.personPlan")).to_have_count(0)
    slug = initiative.input_value()
    human_id = writes[-1]["profileId"]
    activate(button("Edit Sam Lee on Directory test"))
    assert "#team/0/" in form.locator(".openPerson").get_attribute("href")
    activate(button("Edit profile"))
    form.get_by_label("Organization title").fill("Design director")
    submit("Save profile")
    assert writes[-1] == dict(action="directoryTitle", profileId=human_id, revision=0, title="Design director")
    search.fill("Design director")
    expect(visible).to_have_count(1)
    search.fill("")
    start_add("Build Agent", scoped=True)
    role.select_option(label="Reviewer")
    form.get_by_label("Group", exact=True).select_option(label="Research")
    form.get_by_label("Human supervisor").select_option(label="Sam Lee")
    submit("Add to initiative")
    assert writes[-1]["profileId"] != human_id
    assert writes[-1]["member"]["supervisor"] == "Sam Lee"
    expect(visible).to_have_count(2)
    start_add("Alex Rivera", scoped=True)
    role.select_option(label="Project lead")
    submit("Add to initiative")
    expect(visible).to_have_count(3)
    activate(button("Edit Build Agent on Directory test"))
    activate(button("Edit profile"))
    form.get_by_label("Specialty").fill("Regression testing")
    submit("Save profile")
    expect(initiative).to_have_value(slug)
    page.reload()
    expect(initiative).to_have_value(slug)
    activate(button("Clear filters"))
    expect(visible).to_have_count(8)
    search.fill("Regression testing")
    expect(visible).to_have_count(1)
    expect(loc(".teamCount")).to_have_text("2 initiatives")
    activate(button("Clear filters"))
    activate(button("Build Agent · 2 initiatives"))
    expect(loc(".assignment")).to_have_count(2)
    expect(loc(".assignment select")).to_have_count(3)
    for width in widths:
        check_width(width, "expanded")
    if not touch:
        button("Build Agent · 2 initiatives").press("Escape")
        expect(loc(".assignment")).to_have_count(0)
        button("Assignments for Build Agent").press("Enter")
        expect(loc(".assignment")).to_have_count(2)
    activate(loc(".assignment .assignmentEdit"))
    submit("Cancel")
    if not touch:
        expect(loc(".assignment .assignmentEdit")).to_be_focused()
    expect(loc(".assignment")).to_have_count(2)
    activate(loc(".assignment .personPlan a").filter(has_text=DESTINATION))
    expect(initiative).to_have_value(slug)
    expect(assignments).to_have_count(3)
    expect(loc(".teamRoster th.personPlan")).to_have_count(0)
    activate(button("Sort by name"))
    activate(button("Sort by name"))
    expect(loc("th.personName")).to_have_attribute("aria-sort", "descending")
    expect(assignments.first.locator(".personName")).to_contain_text("Sam Lee")
    quick = page.get_by_label("Role for Build Agent on Directory test", exact=True)
    for field, before, after in (("Role", "Reviewer", "Contributor"), ("Group", "Research", "Delivery"),
                                 ("Supervisor", "Sam Lee", "Alex Rivera")):
        picker = page.get_by_label(field+" for Build Agent on Directory test", exact=True)
        picker.select_option(label=after)
        expect(button("Undo")).to_be_visible()
        expect(initiative).to_have_value(slug)
        expect(picker).to_have_value(after)
        key = "teamGroup" if field == "Group" else field.lower()
        assert writes[-1]["member"] == {"type": "agent", "name": "Build Agent", key: after}
        activate(button("Undo"))
        expect(picker).to_have_value(before)
        expect(button("Undo")).to_have_count(0)
    blank_group = page.get_by_label("Group for Alex Rivera on Directory test", exact=True)
    blank_group.select_option(label="Leadership")
    expect(blank_group).to_have_value("Leadership")
    activate(button("Undo"))
    expect(blank_group).to_have_value("")
    fail["stale"] = True
    quick.select_option(label="Writer")
    expect(loc("#message")).to_have_class("warning")
    expect(quick).to_have_value("Reviewer")
    quick.select_option(label="Custom role…")
    long_role = "Specialist in review of cross-functional workflows and content delivery for the upcoming campaign"
    custom.fill(long_role)
    form.get_by_label("Group", exact=True).select_option(label="Creative")
    notes = form.get_by_label("Responsibilities", exact=True)
    notes.fill("Review the delivery.\nDocument the result.")
    check_width(820 if touch else 375, "edit")
    fail["receipt"] = True
    activate(button("Save changes", form))
    expect(form.get_by_role("alert")).to_contain_text("Connection interrupted")
    submit()
    assert writes[-2] == writes[-1]
    assert "supervisor" not in writes[-1]["member"]
    expect(quick).to_have_value(long_role)
    expect(quick).to_have_attribute("title", long_role)
    activate(button("Edit Build Agent on Directory test"))
    expect(form.locator(".fullRole")).to_have_text(long_role)
    expect(notes).to_have_value("Review the delivery.\nDocument the result.")
    expect(form.get_by_label("Human supervisor")).to_have_value("Sam Lee")
    submit("Cancel")
    for width in widths:
        check_width(width, "initiative")
    search.fill("missing member")
    expect(loc(".teamRoster")).to_have_count(0)
    expect(loc("main")).to_contain_text("No matching team members.")
    activate(button("Clear filters"))
    expect(visible).to_have_count(8)
    if not touch:
        page.set_viewport_size(dict(width=375, height=800))
        page.get_by_label("Sort team by").select_option("role-desc")
        expect(loc("th.memberRole")).to_have_attribute("aria-sort", "descending")
    page.get_by_label("Filter by team role").select_option(long_role)
    expect(visible).to_have_count(1)
    check_width(768 if touch else 320, "role-filter")
    page.goto(HOME+"#team/role/"+quote(long_role))
    expect(visible).to_have_count(1)
    expect(visible).to_contain_text("Build Agent")
    page.goto(HOME+"#team/group/Creative")
    expect(visible).to_have_count(1)
    page.goto(HOME+"#team/type/Agent")
    expect(visible).to_have_count(4)
    page.goto(HOME+"#team/type/Human")
    expect(visible).to_have_count(4)
    for missing in ("unknown-plan", "%E0", ""):
        page.goto(HOME+"#team/initiative/"+missing)
        expect(loc("main")).to_contain_text("This Team view is unavailable.")
        expect(button("Add to initiative")).to_have_count(0)
        expect(assignments).to_have_count(0)
    activate(page.get_by_role("link", name="Show all team members"))
    expect(visible).to_have_count(8)
    # Archived-only placements leave the default directory but remain reachable.
    def send_action(action, **fields):
        print(json.dumps(dict(path="/workspace/api", email="owner@example.org", body=dict(action=action, **fields))),
              file=pipe.stdin, flush=True)
        response = json.loads(pipe.stdout.readline())
        assert response["status"] == 200, response["status"]
        return json.loads(response["body"])

    target = next(p for p in send_action("list", dashboard=True)["plans"] if p["slug"] == "launch-verification")
    send_action("setInitiativeStatus", slug=target["slug"], planRevision=target["planRevision"], status="Archived")
    page.reload()
    archive = page.get_by_role("checkbox", name="Include archived")
    expect(archive).not_to_be_checked()
    expect(visible.filter(has_text="Launch verification")).to_have_count(0)
    activate(archive)
    expect(visible.filter(has_text="Launch verification")).to_have_count(4)
    activate(archive)
    expect(visible.filter(has_text="Launch verification")).to_have_count(0)
    assert not errors, errors
    context.close()
    print("PASS", browser.browser_type.name, "directory, reuse, supervision, title, edit, undo, conflicts, filters")


with sync_playwright() as automation:
    for touch in (False, True):
        browser = launch_webkit(automation) if touch else launch_chrome(automation)
        worker = Popen(["node", "cloudflare/workspace-bridge.mjs", "--directory"], cwd=ROOT,
                       stdin=PIPE, stdout=PIPE, text=True)
        try:
            exercise(browser, worker, touch)
        finally:
            browser.close()
            worker.stdin.close()
            worker.wait(timeout=15)
