"""Switch between isolated base and portal Workers with synthetic users."""
import base64
import json
import sys
from pathlib import Path
from subprocess import PIPE, Popen
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome
from portfolio_controls import open_gantt

root = Path(__file__).resolve().parents[1]
base = "https://rudi-projects.learnrudi.com"
home = base + "/workspace"
private = "https://rudi.learnrudi.com"
alias = "https://workspace.learnrudi.com"
rudi_sites = (base, private, alias)
studio = "https://example-studio-projects.learnrudi.com"
owner = "owner@example.org"


def exercise(browser, pipe):
    issues = []
    actions = []
    visits = []

    def session(email, start=home):
        context = browser.new_context(viewport={"width": 1240, "height": 800}, service_workers="block")
        context.set_default_timeout(6500)

        # Chrome pauses every redirect hop. Keep the browser offline even if
        # a future page starts a request outside this simulated pair of sites.
        context.set_offline(True)
        context.on("page", lambda page: page.on("pageerror", lambda err: issues.append(str(err))))
        page = context.new_page()
        network = context.new_cdp_session(page)

        def route_request(event):
            req = event["request"]
            request_id = event["requestId"]
            parsed = urlsplit(req["url"])
            site = parsed.scheme + "://" + parsed.netloc
            headers = {k.lower(): v for k, v in req["headers"].items()}
            if site not in (*rudi_sites, studio) or parsed.query:
                issues.append("Unexpected URL")
                return network.send("Fetch.failRequest", dict(requestId=request_id, errorReason="BlockedByClient"))
            if site == studio and (headers.get("referer", "").startswith(rudi_sites) or req["method"] != "GET"):
                issues.append("Unexpected handoff")
            info = dict(site=site, path=parsed.path, email=email, origin=headers.get("origin"))
            if req["method"] == "POST":
                info["body"] = json.loads(req["postData"])
                actions.append(info["body"]["action"])
            print(json.dumps(info), file=pipe.stdin, flush=True)
            result = json.loads(pipe.stdout.readline())
            visits.append((site, parsed.path, result["status"]))
            if site in rudi_sites and any(name in json.dumps(result) for name in
                                    ("Studio Launch", "Private training", "studio-launch")):
                issues.append("Portal initiative returned from the base workspace")
            network.send("Fetch.fulfillRequest", dict(
                requestId=request_id, responseCode=result["status"],
                responseHeaders=[dict(name=k, value=v) for k, v in result["headers"].items()],
                body=base64.b64encode(result["body"].encode()).decode()))

        network.on("Fetch.requestPaused", route_request)
        network.send("Fetch.enable", {"patterns": [{"urlPattern": "https://*"}]})
        page.goto(start, timeout=45000)
        expect(page.get_by_role("heading", name="Overview", exact=True)).to_be_visible()
        return page

    # Capture the redirect itself and its destination without consulting public DNS.
    for site, landing in [(private, "/workspace"), (alias, "/")]:
        visits.clear()
        redirected = session(owner, site + "/workspace/")
        assert visits[:2] == [(site, "/workspace/", 302), (site, landing, 200)], visits
        assert redirected.url == site + landing
        redirected.locator("#workspaceSwitcher summary").click()
        redirected.locator("#workspaceSwitcher").get_by_role("link", name="Example Studio").click()
        redirected.wait_for_url(studio + "/projects/workspace/home")
        expect(redirected.locator("#brandName")).to_have_text("Example Studio")
        redirected.context.close()
    print("Verified both private redirects and handoffs in an offline browser.")
    page = session(owner)
    toggle = page.locator("#workspaceSwitcher summary")
    menu = page.locator("#workspaceSwitcher .accountOptions")
    studio_link = menu.get_by_role("link", name="Example Studio")
    rudi_link = menu.get_by_role("link", name="RUDI")
    toggle.focus()
    toggle.press("Enter")
    expect(rudi_link).to_have_attribute("aria-current", "page")
    handoff = studio_link.get_attribute("href")
    toggle.press("Escape")
    expect(menu).to_be_hidden()
    expect(toggle).to_be_focused()
    page.locator("#accountMenu summary").click()
    page.get_by_role("button", name="Clients", exact=True).click()
    portals = page.get_by_role("dialog", name="Clients")
    expect(portals).to_contain_text("Each client portal checks your sign-in")
    expect(portals.get_by_role("link", name="Example Studio")).to_have_attribute("href", handoff)
    page.keyboard.press("Escape")
    page.get_by_role("link", name="Settings", exact=True).click()
    page.get_by_role("link", name="Manage existing client labels").click()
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
    selected = base + studio_link.get_attribute("href")
    assert "/workspace/spaces/" in selected
    expect(page.locator("main")).not_to_contain_text("Example Studio")
    for width in (1280, 768, 390, 320):
        page.set_viewport_size({"width": width, "height": 800})
        if not menu.is_visible():
            toggle.click()
        visits.clear()
        actions.clear()
        if width == 390:
            toggle.click()
            page.locator("#accountMenu summary").click()
            page.get_by_role("button", name="Clients", exact=True).click()
            portals.get_by_role("link", name="Example Studio").click()
        else:
            studio_link.click()
        page.wait_for_url(studio + "/projects/workspace/home")
        expect(page.get_by_role("navigation", name="Workspace", exact=True)).to_be_visible()
        page.get_by_role("link", name="Portfolio", exact=True).click()
        expect(page.locator(".planRow")).to_have_count(2)
        open_gantt(page)
        page.wait_for_url(studio + "/projects/portfolio/gantt")
        expect(page.get_by_role("link", name="Open Studio Launch Gantt")).to_be_visible()
        expect(page.get_by_role("link", name="Open Private training Gantt")).to_be_visible()
        assert visits[:3] == [(base, urlsplit(selected).path, 302),
                              (studio, "/projects/workspace/home", 200),
                              (studio, "/projects/portfolio/gantt", 200)], visits
        assert not actions
        assert page.evaluate("window.opener === null && document.referrer === ''")
        assert "Building RUDI Projects" not in page.content()
        expect(page.locator("#brandName")).to_be_visible()
        expect(page.locator("#brandName")).to_have_text("Example Studio")
        assert not page.locator("#workspaceSwitcher").count()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if len(sys.argv) > 1 and width in (390, 1280):
            page.screenshot(path=Path(sys.argv[1]) / f"studio-{width}.png", animations="disabled")
        if width == 1280:
            page.get_by_role("link", name="Open Studio Launch Gantt").first.click()
            expect(page.locator("#title")).to_contain_text("Studio Launch")
            assert page.url.startswith(studio + "/projects/studio-launch")
            assert "Building RUDI Projects" not in page.content()
            page.go_back()
            page.wait_for_url(studio + "/projects/portfolio/gantt")
        page.go_back()
        page.wait_for_url(studio + "/projects/workspace/home#portfolio/gantt")
        expect(page.locator(".portfolioMode")).to_have_value("gantt")
        expect(page.locator(".timelineProject")).to_have_count(2)
        page.go_back()
        page.wait_for_url(studio + "/projects/workspace/home#portfolio")
        expect(page.locator(".portfolioMode")).to_have_value("list")
        expect(page.locator(".planRow")).to_have_count(2)
        page.go_back()
        page.wait_for_url(studio + "/projects/workspace/home")
        page.go_back()
        expect(page.get_by_role("heading", name="Clients", exact=True)).to_be_visible()
        expect(page.get_by_text("Unassigned", exact=True)).to_be_visible()
        assert page.url == home + "#clients"
        assert "Studio Launch" not in page.content()
    for width in (390, 1240):
        company = session("second@learnrudi.com")
        company.set_viewport_size({"width": width, "height": 800})
        company.locator("#workspaceSwitcher summary").click()
        link = company.locator("#workspaceSwitcher").get_by_role("link", name="Example Studio")
        expect(link).to_have_attribute("href", handoff)
        link.click()
        company.wait_for_url(studio + "/projects/workspace/home")
        company.get_by_role("link", name="Portfolio", exact=True).click()
        expect(company.locator(".planRow")).to_have_count(2)
        assert company.evaluate("document.documentElement.scrollWidth <= innerWidth")
        company.context.close()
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
