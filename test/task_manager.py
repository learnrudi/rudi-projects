"""Two editors and a loopback plan. Only the separate test worker may write."""
from pathlib import Path
from subprocess import Popen, PIPE, check_output
from tempfile import TemporaryDirectory
from contextlib import contextmanager
from playwright.sync_api import sync_playwright, expect

from browser import launch_chrome


@contextmanager
def server(*cmd):
    process = Popen(cmd, stdout=PIPE, text=True)
    try:
        yield process.stdout
    finally:
        process.terminate()
        process.wait()


def offline_example(browser):
    with TemporaryDirectory() as folder:
        path = Path(folder, "building-rudi-task-manager.html")
        path.write_bytes(check_output(["node", "scripts/task-manager-pilot.mjs", "--html"]))
        page = browser.new_page(viewport={"width": 1366, "height": 1024})
        requests = []
        page.on("request", lambda req: requests.append(req.url))
        page.goto(path.as_uri())
        expect(page.get_by_role("dialog", name="RUDI Task Manager")).to_be_visible()
        expect(page.locator(".managerEvidence")).to_contain_text("Example checked")
        expect(page.locator(".managerStats b")).to_have_text(["20", "1", "1", "7"])
        page.get_by_role("button", name="Check now").click()
        expect(page.locator(".managerReport")).to_contain_text("No reported changes")
        assert requests == [path.as_uri()]
        assert page.evaluate("localStorage.length") == 0
        page.close()
        print("PASS standalone report opens offline with no network or storage writes")


def browser_copy(browser):
    with server("node", "scripts/demo.mjs") as lines:
        projects = [lines.readline().strip() for _ in range(3)][2]
        context = browser.new_context()
        page, worker = context.new_page(), context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(projects + "#task-manager")
        report = page.locator(".managerReport")
        expect(report).to_contain_text("Confirm pilot scope and domain")
        expect(report.locator(".managerStats b")).to_have_text(["20", "1", "1", "7"])
        for width in [320, 390, 840, 1350]:
            page.set_viewport_size({"width": width, "height": 760})
            assert page.locator("#panel").evaluate("el=>el.scrollWidth<=el.clientWidth")
        expect(page.get_by_label("Check frequency")).to_have_value("0")
        page.get_by_text("6 waiting on dependencies").click()
        expect(report).to_contain_text("Needs Confirm pilot scope and domain")
        assert page.evaluate("localStorage.length") == 0
        worker.goto(projects)
        worker.locator("#listTab").click()
        worker.locator('[data-task="pilot"] .taskTitle').first.click()
        worker.locator(".taskDetails > summary").click()
        worker.locator("#panel select").filter(has=worker.locator("option[value=Blocked]")).select_option("In progress")
        worker.locator("#panel .saveEdit").click()
        saved = worker.evaluate("JSON.stringify(localStorage)")
        page.get_by_role("button", name="Check now").click()
        expect(report).to_contain_text("Blocked → In progress")
        expect(report.locator(".managerStats b")).to_have_text(["20", "2", "0", "7"])
        assert page.evaluate("JSON.stringify(localStorage)") == saved
        page.keyboard.press("Escape")
        page.get_by_role("button", name="Project settings").click()
        page.locator("#panel").get_by_role("button", name="Task Manager").click()
        expect(report).to_contain_text("Human owner")
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog", name="Project settings")).to_be_visible()
        page.get_by_role("button", name="Preview as Brandon Z. Hoff").click()
        expect(page.get_by_role("button", name="Task Manager")).to_have_count(0)
        assert not errors, errors
        context.close()
        print("PASS browser copy, second editor, mobile layout and access preview")


def shared_plan(browser):
    with TemporaryDirectory() as folder:
        plan = Path(folder, "building-rudi-projects.rudi.json")
        original = check_output(["node", "--input-type=module", "-e",
            'import {projectsExample} from "./scripts/projects-example.mjs";'
            'import {encodePlan} from "./src/plan.mjs";'
            'console.log(encodePlan(projectsExample(),"building-rudi-projects"))'])
        plan.write_bytes(original)
        with server("node", "scripts/projects.mjs", "serve", "building-rudi-projects", "--direct", "--dir", folder) as lines:
            url = lines.readline().strip()
            page = browser.new_page()
            requests = []
            page.on("request", lambda req: requests.append((req.method, req.url)))
            page.clock.install()
            page.goto(url + "#task-manager")
            expect(page.locator(".managerOwner")).to_contain_text("Brandon")
            cadence = page.get_by_label("Check frequency")
            cadence.select_option("1")
            page.clock.fast_forward(61000)
            expect(page.locator(".managerReport")).to_contain_text("No reported changes")
            assert requests.count(("GET", url + "/task-manager")) == 2
            page.keyboard.press("Escape")
            page.clock.fast_forward(120000)
            assert requests.count(("GET", url + "/task-manager")) == 2
            assert plan.read_bytes() == original
            page.get_by_role("button", name="Task Manager").click()
            expect(page.locator(".managerOwner")).to_contain_text("Brandon")
            cadence.select_option("1")
            plan.rename(Path(folder, "disconnected"))
            page.clock.fast_forward(61000)
            expect(page.locator(".managerStatus")).to_contain_text("Check stopped")
            expect(page.locator(".managerReport")).to_be_empty()
            expect(cadence).to_have_value("0")
            assert not plan.exists()
            assert all(method == "GET" for method, _ in requests)
            page.close()
            print("PASS scoped GET polling, cancellation on close and missing source")


with sync_playwright() as playwright:
    chrome = launch_chrome(playwright)
    offline_example(chrome)
    browser_copy(chrome)
    shared_plan(chrome)
    chrome.close()
