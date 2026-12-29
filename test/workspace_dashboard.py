"""Check the hosted Settings → Team and Portfolio journeys against synthetic D1."""
import json
import sys
from pathlib import Path
from subprocess import PIPE, Popen
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit


ROOT = Path(__file__).resolve().parents[1]
HOST = "https://workspace.invalid"
HOME = HOST + "/workspace"
ORIGIN = "https://rudi-projects.learnrudi.com"


def exercise(browser, pipe, touch):
    context = browser.new_context(viewport=dict(width=768 if touch else 1280, height=1024),
                                  has_touch=touch, is_mobile=touch, service_workers="block", offline=not touch)
    page = context.new_page()
    errors, writes = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)

    def handle(route):
        req = route.request
        url = urlsplit(req.url)
        if url.scheme + "://" + url.netloc != HOST or url.query:
            errors.append("Unexpected outbound request")
            return route.abort()
        origin = req.headers.get("origin")
        info = dict(path=url.path, email="owner@example.org", origin=ORIGIN if origin == HOST else origin)
        if req.method == "POST":
            body = info["body"] = req.post_data_json
            if body["action"] == "directoryChoice":
                writes.append(body)
                if len(writes) == 1:
                    return route.fulfill(status=409, json={"reason": "duplicateChoice"})
        print(json.dumps(info), file=pipe.stdin, flush=True)
        route.fulfill(**json.loads(pipe.stdout.readline()))

    context.route("**/*", handle)
    loc = page.locator
    nav = page.get_by_role("navigation", name="Workspace")
    settings = loc(".workspaceSettings")

    def activate(control):
        control.tap() if touch else control.click()

    def tab(title):
        activate(nav.get_by_role("link", name=title, exact=True))
        expect(loc("h1")).to_have_text(title)

    def check_widths(state):
        for width in ((540, 768, 820, 1024, 1180) if touch else (320, 390, 768, 1024, 1280)):
            page.set_viewport_size(dict(width=width, height={768: 1024, 1180: 820}.get(width, 900)))
            page.wait_for_function("w=>document.documentElement.clientWidth===w", arg=width)
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (width, state)
            assert nav.bounding_box()["y"] + nav.bounding_box()["height"] <= settings.bounding_box()["y"]+1
            bad = loc(".workspaceSettings :is(.unitLine,.choiceForm,.blockTop,.labelChoices):visible").evaluate_all(
                "els=>els.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className)")
            assert not bad, (width, state, bad)
            if touch:
                bad = loc(".workspaceSettings :is(a,button,summary,select):visible").evaluate_all(
                    "els=>els.filter(e=>e.offsetHeight<44||e.offsetWidth<44).map(e=>[e.className,e.offsetWidth,e.offsetHeight])")
                assert not bad, (width, state, bad)
            if len(sys.argv)>1 and width in (390,768,1180,1280):
                page.screenshot(path=str(Path(sys.argv[1])/f"{browser.browser_type.name}-{state}-{width}.png"))

    page.goto(HOME+"#settings")
    expect(settings).to_be_visible()
    expect(nav.locator("a")).to_have_text(["Overview", "Portfolio", "Team", "Settings"])
    expect(settings.locator("nav")).to_have_count(0)
    expect(settings).to_contain_text("People & permissions")
    expect(settings).to_contain_text("Initiative access")
    check_widths("settings")
    for kind, name in (("role", "Production lead"), ("group", "Post production")):
        block = loc(f'.labelChoices[data-kind="{kind}"]')
        activate(block.locator(":scope > summary"))
        entry = block.get_by_label("New "+kind+" name")
        add = block.get_by_role("button", name="+ Add "+kind)
        entry.fill("  ")
        activate(add)
        expect(block.get_by_role("alert")).to_have_text("Enter a "+kind+" name.")
        entry.fill("  OWNER  " if kind=="role" else "delivery")
        activate(add)
        expect(block.get_by_role("alert")).to_contain_text("already exists")
        entry.fill(name)
        if kind == "role":
            activate(add)
            expect(block.get_by_role("alert")).to_contain_text("Reload Settings")
            expect(entry).to_have_value(name)
            expect(add).to_be_enabled()
        activate(add)
        expect(block.get_by_text(name, exact=True)).to_be_visible()
        expect(loc(".labelChoices[open]")).to_have_count(1)
        expect(entry).to_have_value("")
        check_widths(kind)
    assert [w["kind"] for w in writes] == ["role", "role", "group"]
    page.reload()
    activate(settings.get_by_role("button", name="Edit my profile"))
    expect(loc("#profileDialog .personalCard")).to_be_visible()
    page.keyboard.press("Escape")
    expect(loc("#profileDialog")).to_be_hidden()
    activate(settings.locator(".ownLinks summary"))
    expect(loc(".ownLinks .unitLine").first).to_be_visible()
    check_widths("links")
    activate(settings.locator(".settingsArea .unitLine").filter(has_text="Studio").get_by_role("link"))
    expect(loc("h1")).to_have_text("Portfolio")
    expect(loc("main")).to_contain_text("Launch verification")
    expect(loc("main")).not_to_contain_text("Building RUDI Projects")
    tab("Settings")
    activate(settings.locator(".workBlock").first.get_by_role("link", name="View team →"))
    expect(loc("h1")).to_have_text("Team")
    activate(page.get_by_role("button", name="Add to initiative", exact=True))
    form = loc(".teamForm")
    form.get_by_label("Team member", exact=True).select_option(label="Sam Lee · Person · Building RUDI Projects")
    form.get_by_label("Initiative", exact=True).select_option(label="Directory test")
    form.get_by_label("Role on this initiative").select_option(label="Production lead")
    form.get_by_label("Group", exact=True).select_option(label="Post production")
    activate(form.get_by_role("button", name="Add to initiative"))
    expect(loc("#message")).to_contain_text("added to Directory test")
    tab("Settings")
    roles = loc('.labelChoices[data-kind="role"]')
    activate(roles.locator(":scope > summary"))
    activate(roles.locator(".unitLine").filter(has_text="Production lead").get_by_role("link"))
    expect(loc(".teamRoster tr.profile")).to_have_count(1)
    expect(loc(".teamRoster")).to_contain_text("Sam Lee")
    tab("Overview")
    expect(loc("main")).to_contain_text("Needs attention")
    assert not errors, errors
    context.close()
    print("PASS", browser.browser_type.name, "Settings, validation, retry, saved menus, profile, unit and role links")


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
