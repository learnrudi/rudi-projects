"""Check the read-only Relationships status against the bundled synthetic Worker."""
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
CAPABILITIES = "/workspace/relationships/capabilities"

# Fixture state is set out of band. The browser only sees real Worker routes.
BRIDGE = """
(async()=>{
  process.env.MINIFLARE_ASSERT_BODIES_CONSUMED="true";
  const {createInterface}=require('node:readline');
  const {fixture,owner}=await import('./cloudflare/workspace-fixture.mjs');
  const {holdKey,readyKey}=await import('./cloudflare/recovery-gate.mjs');
  const {migrateRelationships}=await import('./cloudflare/relationships-schema.mjs');
  const worker=await fixture(undefined,{manager:true});
  try{
    await worker.db.prepare("INSERT INTO organization_accounts(organization,email) VALUES('rudi',?)").bind(owner).run();
    console.log("ready");
    for await(const line of createInterface({input:process.stdin})){
      const {path,body,state}=JSON.parse(line);
      if(state==='ready')await migrateRelationships(worker.db,'rudi');
      if(state==='enabled')await worker.db.prepare('UPDATE relationship_settings SET enabled=1,opportunities=1').run();
      if(state==='error')await worker.bucket.put(holdKey,crypto.randomUUID());
      const response=await worker.send(path,state==='denied'?'staff@example.org':owner,body);
      // Consume the Worker response before the recovery fixture issues more I/O.
      const text=await response.text();
      if(state==='error'){
        const hold=await worker.bucket.get(holdKey);
        await worker.bucket.put(readyKey,await hold.text());
      }
      console.log(JSON.stringify({status:response.status,headers:Object.fromEntries(response.headers),body:text}));
    }
  }finally{await worker.dispose()}
})().catch(error=>{console.error(error);process.stdin.destroy();process.exitCode=1});
"""


def exercise(browser, pipe, touch, images):
    widths = [(768, 1024), (1180, 820), (540, 820), (320, 720)] if touch else [(1280, 900)]
    width, height = widths[0]
    context = browser.new_context(viewport=dict(width=width, height=height), service_workers="block",
                                  has_touch=touch, is_mobile=touch, offline=not touch)
    page = context.new_page()
    page.set_default_timeout(6000)
    errors, reads, posts = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    fixture_state = "missing"

    def handle(route):
        request = route.request
        url = urlsplit(request.url)
        if url.scheme + "://" + url.netloc != HOST or url.query:
            errors.append("Unexpected outbound request")
            return route.abort()
        info = dict(path=url.path)
        if url.path == CAPABILITIES:
            assert request.method == "GET"
            info["state"] = fixture_state
        if request.method == "POST":
            info["body"] = request.post_data_json
            posts.append((url.path, info["body"]["action"]))
        print(json.dumps(info), file=pipe.stdin, flush=True)
        response = json.loads(pipe.stdout.readline())
        if url.path == CAPABILITIES:
            reads.append(response["status"])
        route.fulfill(**response)

    context.route("**/*", handle)
    nav = page.get_by_role("navigation", name="Workspace")
    settings = page.locator(".workspaceSettings")
    relationship = settings.locator(".settingsArea").filter(has=page.get_by_role("heading", name="Relationships", exact=True))
    profile = settings.get_by_role("button", name="Edit my profile")

    def tab(name):
        link = nav.get_by_role("link", name=name, exact=True)
        link.tap() if touch else link.click()
        expect(page.locator("h1")).to_have_text(name)

    def show(state, message, code=200):
        nonlocal fixture_state
        fixture_state = state
        tab("Overview")
        count = len(reads)
        with page.expect_response(lambda response: response.url == HOST + CAPABILITIES) as pending:
            tab("Settings")
        assert pending.value.status == code
        assert reads[count:] == [code]
        expect(profile).to_be_visible()
        if message is None:
            expect(relationship).to_have_count(0)
            return
        expect(relationship).to_be_visible()
        expect(relationship.locator("p")).to_have_text(message)
        expect(relationship.locator("a,button,input,select,textarea")).to_have_count(0)
        for width, height in widths:
            page.set_viewport_size(dict(width=width, height=height))
            page.wait_for_function("width => document.documentElement.clientWidth === width", arg=width)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (state, width)
            assert relationship.evaluate("el => el.scrollWidth <= el.clientWidth+1"), (state, width)
            assert nav.bounding_box()["y"] + nav.bounding_box()["height"] <= settings.bounding_box()["y"]+1
            if images and state in ("missing", "ready", "error"):
                relationship.scroll_into_view_if_needed()
                page.screenshot(path=images / f"relationships-{browser.browser_type.name}-{state}-{width}.png")

    page.goto(HOME)
    expect(page.locator("h1")).to_have_text("Overview")
    assert reads == []
    show("missing", "Setup on hold. The database schema has not been verified.")
    show("ready", "Database ready. Relationships off.")
    show("enabled", "Database ready. Relationships on. Opportunities on.")
    show("error", "Could not verify database status. Reopen Settings to retry.", 503)
    show("recovered", "Database ready. Relationships on. Opportunities on.")
    show("denied", None, 404)
    expect(settings.get_by_role("heading", name="Roles & groups")).to_be_visible()
    profile.tap() if touch else profile.click()
    dialog = page.locator("#profileDialog")
    expect(dialog.locator(".personalCard")).to_be_visible()
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    assert not errors, errors
    assert set(posts) <= {("/workspace/api", action) for action in ("list", "identity", "profile")}, posts
    context.close()
    print("PASS", browser.browser_type.name, "Relationships hold, disabled, enabled, recovery, denied and profile")


if __name__ == "__main__":
    images = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    if images:
        images.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as automation:
        for touch in (False, True):
            browser = launch_webkit(automation) if touch else launch_chrome(automation)
            with Popen(["node", "-e", BRIDGE], cwd=ROOT,
                       stdin=PIPE, stdout=PIPE, text=True) as worker:
                try:
                    # Miniflare builds the bundle before any browser request.
                    # Keep its cold start outside the page interaction timeout.
                    assert worker.stdout.readline().strip() == "ready", "Synthetic Worker failed to start"
                    exercise(browser, worker, touch, images)
                finally:
                    browser.close()
                    worker.stdin.close()
                    worker.wait(timeout=15)
