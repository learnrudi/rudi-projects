"""Compare two local package-demo directories in Chromium on a fixed 2 Mbps link."""
from contextlib import contextmanager
from gzip import compress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from statistics import median
from subprocess import run
from sys import argv
from tempfile import TemporaryDirectory
from threading import Thread
from time import perf_counter
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
from browser import launch_chrome


@contextmanager
def serve(folder):
    # Serve the actual packaged bytes. Model compression only when allowed by
    # the build. Browser routing would disable caching, so use a loopback server.
    rules = (folder / "_headers").read_text().split("\n/")
    headers = dict(line.strip().split(": ", 1) for line in rules[0].splitlines()[1:])
    scripts = next((rule for rule in rules if rule.startswith("demo-*.js\n")), "")
    script_headers = dict(headers)
    if "  ! Cache-Control\n" in scripts:
        script_headers["Cache-Control"] = scripts.split("  Cache-Control: ")[1].strip()
    assets = {}
    for page in ("index", "workspace"):
        assets["/" if page == "index" else "/" + page] = ((folder / (page + ".html")).read_bytes(), headers, "text/html")
    for script in folder.glob("demo-*.js"):
        assets["/" + script.name] = (script.read_bytes(), script_headers, "application/javascript")

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def handle(self):
            try:
                super().handle()
            except (ConnectionResetError, BrokenPipeError):
                pass  # The original landing page cancels its first request.

        def do_GET(self):
            path = urlsplit(self.path).path
            if path not in assets:
                return self.send_error(404)
            body, policy, mime = assets[path]
            self.send_response(200)
            for key, value in policy.items():
                self.send_header(key, value)
            if "no-transform" not in policy["Cache-Control"] and "gzip" in self.headers.get("Accept-Encoding", ""):
                body = compress(body, compresslevel=6)
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Type", mime + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield "http://127.0.0.1:" + str(server.server_port)
        finally:
            server.shutdown()


def click_through(browser, origin):
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    session = page.context.new_cdp_session(page)
    session.send("Network.enable")
    session.send("Network.emulateNetworkConditions", {
        "offline": False, "latency": 50, "downloadThroughput": 250000, "uploadThroughput": 250000})
    results = {}

    def measure(name, action, selector, title):
        start = perf_counter()
        action()
        # Locator waits keep Chrome's script policy active throughout the test.
        heading = page.locator(selector).first
        heading.filter(has_text=title).wait_for()
        assert heading.inner_text().strip() == title
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))")
        elapsed = round((perf_counter() - start) * 1000)
        size = page.evaluate("""() => performance.getEntries().filter(e =>
          ['resource','navigation'].includes(e.entryType) && !e.name.endsWith('/favicon.ico')
        ).reduce((sum,e) => sum + (e.transferSize ? e.encodedBodySize : 0), 0)""")
        results[name] = (elapsed, size)

    measure("Home", lambda: page.goto(origin + "/", wait_until="commit"), ".metric strong", "3")
    page.locator("a[href='#portfolio']").first.click()
    page.locator(".planRow").nth(2).wait_for()
    assert page.locator(".planRow").count() == 3
    measure("Project", lambda: page.goto(origin + "/?example=project"), "#title", "Build RUDI Workspace")
    for tab in ["list", "team", "library", "gantt"]:
        button = page.locator("#" + tab + "Tab")
        button.click()
        assert button.get_attribute("aria-pressed") == "true"
    for label, title in [("Campaign", "Reach hiring teams"), ("Operation", "Inbox Coordinator")]:
        page.locator("#projectSettings").click()
        link = page.get_by_role("link", name=title, exact=True)
        link.wait_for()
        measure(label, link.click, "#title", title)
    assert not errors, errors
    page.context.close()
    return results


if __name__ == "__main__":
    if len(argv) == 1:
        # CI checks byte budgets and actual browser cache hits, independent of
        # the runner's CPU speed. The two-directory mode measures elapsed time.
        with TemporaryDirectory() as temp, sync_playwright() as pw:
            folder = Path(temp) / "site"
            run(["node", "scripts/package-demo.mjs", folder, "--workspace-host"],
                cwd=Path(__file__).resolve().parents[1], check=True)
            with serve(folder) as origin:
                browser = launch_chrome(pw)
                sample = click_through(browser, origin)
                browser.close()
            print(sample)
            for view, limit in {"Home": 90000, "Project": 245000, "Campaign": 2000, "Operation": 2000}.items():
                assert 0 < sample[view][1] < limit, view
        raise SystemExit(0)
    if len(argv) != 3:
        raise SystemExit("Usage: python3 -B test/demo_speed.py <baseline-dir> <candidate-dir>")
    with sync_playwright() as pw, serve(Path(argv[1])) as before, serve(Path(argv[2])) as after:
        browser = launch_chrome(pw)
        samples = {before: [], after: []}
        for iteration in range(3):
            for url in ([before, after] if iteration % 2 == 0 else [after, before]):
                sample = click_through(browser, url)
                samples[url].append(sample)
                print("Before" if url == before else "After", sample, flush=True)
        for view in samples[before][0]:
            old, new = [median(sample[view][0] for sample in samples[url]) for url in (before, after)]
            print(f"{view} median {old} ms -> {new} ms, {100*(1-new/old):.1f}% faster")
        browser.close()
