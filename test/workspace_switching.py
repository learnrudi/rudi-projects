"""Switch between isolated base and portal Workers with synthetic users."""
import json
import sys
from pathlib import Path
from subprocess import PIPE, Popen
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
base = "https://rudi-projects.learnrudi.com"
home = base + "/workspace"
studio = "https://example-studio-projects.learnrudi.com"
owner = "owner@example.org"


def exercise(browser, pipe):
    issues = []
    actions = []

    def session(email):
        context = browser.new_context(viewport={"width": 1240, "height": 800}, service_workers="block")
        context.set_default_timeout(6500)

        def route_request(route):
            req = route.request
            parsed = urlsplit(req.url)
            site = parsed.scheme + "://" + parsed.netloc
            if site not in (base, studio) or parsed.query:
                issues.append("Unexpected URL")
                return route.abort()
            if site == studio and ("referer" in req.headers or req.method != "GET"):
                issues.append("Unexpected handoff")
                return route.abort()
            info = dict(site=site, path=parsed.path, email=email, origin=req.headers.get("origin"))
            if req.method == "POST":
                info["body"] = req.post_data_json
                actions.append(info["body"]["action"])
            print(json.dumps(info), file=pipe.stdin, flush=True)
            route.fulfill(**json.loads(pipe.stdout.readline()))

        context.route("**/*", route_request)
        context.on("page", lambda page: page.on("pageerror", lambda err: issues.append(str(err))))
        page = context.new_page()
        page.goto(home)
        expect(page.get_by_role("heading", name="Overview", exact=True)).to_be_visible()
        return page

    page = session(owner)
    toggle = page.locator("#workspaceSwitcher summary")
    menu = page.locator("#workspaceSwitcher .accountOptions")
    studio_link = menu.get_by_role("link", name="Example Studio")
    rudi_link = menu.get_by_role("link", name="RUDI")
    toggle.focus()
    toggle.press("Enter")
    expect(rudi_link).to_have_attribute("aria-current", "page")
    toggle.press("Escape")
    expect(menu).to_be_hidden()
    expect(toggle).to_be_focused()
    page.get_by_role("link", name="Clients", exact=True).click()
    expect(page.get_by_text("Unassigned", exact=True)).to_be_visible()

    def fit(screen):
        for width in (320, 390, 768, 1280):
            page.set_viewport_size({"width": width, "height": 800})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (screen, width)
            assert menu.evaluate("el=>el.getBoundingClientRect().right<=innerWidth")
            if len(sys.argv) > 1 and width in (390, 1280):
                image = Path(sys.argv[1]) / f"{screen}-{width}.png"
                image.parent.mkdir(exist_ok=True, parents=True)
                page.screenshot(path=image, animations="disabled")

    toggle.click()
    fit("rudi")
    actions.clear()
    studio_link.click()
    expect(page.get_by_role("heading", name="Example Studio")).to_be_visible()
    assert actions == ["workspace"]
    assert "/workspace/spaces/" in page.url
    selected = page.url
    assert "Building RUDI Projects" not in page.locator("body").inner_text()
    expect(page.get_by_role("link", name="Clients")).to_have_count(0)
    page.reload()
    expect(toggle).to_contain_text("Example Studio")
    toggle.click()
    expect(studio_link).to_have_attribute("aria-current", "page")
    fit("studio")
    toggle.click()
    if len(sys.argv) > 1:
        page.screenshot(path=Path(sys.argv[1]) / "studio-projects.png")
    with page.expect_popup() as opened:
        page.get_by_role("link", name="Studio Launch").click()
    editor = opened.value
    editor.wait_for_url(studio + "/projects/studio-launch")
    expect(editor.locator("#title")).to_contain_text("Studio Launch")
    assert editor.evaluate("window.opener === null && document.referrer === ''")
    assert not editor.locator("#workspaceSwitcher").count()
    editor.close()
    page.bring_to_front()
    assert page.url == selected
    with page.expect_popup() as timeline:
        page.get_by_role("link", name="Portfolio Gantt").click()
    portfolio = timeline.value
    portfolio.wait_for_url(studio + "/projects/portfolio/gantt")
    expect(portfolio.get_by_role("link", name="Open Studio Launch Gantt")).to_be_visible()
    expect(portfolio.get_by_role("link", name="Open Private training Gantt")).to_be_visible()
    portfolio.close()
    page.bring_to_front()
    toggle.click()
    rudi_link.click()
    expect(page.get_by_role("heading", name="Overview", exact=True)).to_be_visible()
    expect(page.get_by_role("link", name="Clients", exact=True)).to_be_visible()
    assert page.url == home
    other = session("other@example.org")
    expect(other.locator("#workspaceSwitcher")).to_have_count(0)
    assert other.goto(selected).status == 404
    assert "Example Studio" not in other.content()
    assert not issues, issues
    print("Verified base and studio switching, private editor, sign-in boundaries and responsive navigation.")


with Popen(["node", "cloudflare/workspace-bridge.mjs", "--switch"], cwd=root,
           stdin=PIPE, stdout=PIPE, text=True) as bridge:
    try:
        with sync_playwright() as pw:
            chrome = launch_chrome(pw)
            exercise(chrome, bridge)
            chrome.close()
    finally:
        bridge.stdin.close()
