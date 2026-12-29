"""Smoke-test the Operation builder, execution queue and human gate on both layouts."""
from pathlib import Path
import os
import json
from subprocess import Popen, PIPE, check_output
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from browser import launch_chrome


def verify_work(page, text, expected, steps, width):
    panel = page.locator("#panel")
    page.keyboard.press("Escape")
    page.locator("#ganttTab").click()
    timeline = page.locator("#chart .requestTimeline").first
    expect(timeline).to_contain_text(text)
    expect(timeline.locator(".requestTrack")).to_have_count(steps)
    if steps > 1:
        expect(timeline).to_contain_text("After ")
    timeline.locator("summary").click()
    expect(timeline.locator(".requestTrack").first).not_to_be_visible()
    timeline.locator("summary").click()
    expect(timeline.locator(".requestTrack").first).to_be_visible()
    assert timeline.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    for tab, host in (("list", "#chart"), ("deliverables", "#records"), ("library", "#records")):
        page.locator("#"+tab+"Tab").click()
        work = page.locator(host+" .requestWork")
        expect(work).to_be_visible()
        expect(work).to_contain_text(text)
        rows = work.locator(".requestRow:not(.requestLabels)")
        expect(rows).to_have_count(steps)
        expect(rows.first).to_contain_text("Operations Manager")
        if tab=="list":
            expect(rows.first).to_contain_text("Done")
            expect(page.locator("#empty")).not_to_be_visible()
        elif tab=="deliverables":
            expect(rows.first).to_contain_text("Submitted")
        else:
            expect(rows.first).to_contain_text("Text document")
        assert work.evaluate("e=>e.scrollWidth<=e.clientWidth+1"),tab
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        if os.getenv("WORKFLOW_SCREEN_DIR"):
            page.screenshot(path=os.path.join(os.environ["WORKFLOW_SCREEN_DIR"],str(width)+tab+".png"))
        rows.first.get_by_role("button").click()
        expect(panel).to_contain_text(expected)
        if tab=="library":
            with page.expect_download() as capture:
                panel.get_by_role("button",name="Download text").click()
            assert expected in capture.value.path().read_text()
        page.keyboard.press("Escape")
        search = work.get_by_role("searchbox")
        search.fill("missing ref")
        expect(work).to_contain_text("No matching requests.")
        search.fill(text)
        expect(rows).to_have_count(steps)
    page.locator("#overviewTab").click()
    expect(page.locator("#overview .requestWork")).to_contain_text(text)


def run(browser, width, height):
    page = browser.new_page(viewport={"width": width, "height": height}, has_touch=width<1200, reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(12000)
    page.goto((Path(__file__).resolve().parents[1] / "index.html").as_uri())
    find = page.locator
    panel = find("#panel")
    def click(name):
        page.get_by_role("button", name=name, exact=True).first.click()
    def label(name):
        return panel.get_by_label(name, exact=True).last
    def screen(stage):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert panel.evaluate("p=>p.scrollWidth<=p.clientWidth+1")
        if os.getenv("WORKFLOW_SCREEN_DIR"):
            page.screenshot(path=os.path.join(os.environ["WORKFLOW_SCREEN_DIR"], str(width)+stage+".png"))
    find("#startRole").click()
    label("Operation name").fill("Intake desk")
    find("#panel .saveEdit").click()
    click("Manage workflows")
    expect(panel).to_contain_text("assign a human supervisor")
    page.keyboard.press("Escape")
    find("#teamTab").click()
    click("Add person")
    label("Name").fill("Sam")
    find("#panel .saveEdit").click()
    find("#team .member").filter(has_text="Operations Manager").locator(".memberHeading").click()
    click("Edit profile")
    find("#panel select").select_option(label="Sam")
    find("#panel .saveEdit").click()
    page.keyboard.press("Escape")
    find("#overviewTab").click()
    click("Manage workflows")
    click("New workflow")
    label("Workflow name").fill("Request screening")
    label("When to use it").fill("New request received")
    label("Input name").fill("Reference")
    label("Step name").fill("Verify record")
    label("Assigned to").select_option(label="Operations Manager")
    label("Instructions").fill("Look up the record and confirm its source.")
    label("Expected result").fill("Source reference")
    screen("builder")
    click("Add step")
    label("Step name").fill("Review findings")
    label("Assigned to").select_option(label="Sam")
    label("Type").select_option(label="Human decision")
    label("Instructions").fill("Decide whether to proceed.")
    label("Expected result").fill("Decision")
    click("Save workflow")
    click("Start run")
    label("Reference").fill("Example request 41")
    click("Start run")
    click("Pause run")
    click("Resume run")
    click("Block step")
    expect(panel.locator(".flowError")).to_contain_text("reason")
    label("Reason for blocking").fill("Waiting for a source")
    click("Block step")
    click("Retry step")
    click("Claim step")
    label("Result or reason for blocking").fill("Source verified")
    click("Submit result")
    screen("review")
    label("Review outcome").fill("Proceed")
    click("Accept and continue")
    expect(panel).to_contain_text("Completed")
    page.reload()
    find("#overviewTab").click()
    click("View runs")
    expect(panel).to_contain_text("2 of 2 steps complete")
    screen("queue")
    click("View run")
    expect(panel).to_contain_text("Proceed")
    verify_work(page,"Example request 41","Source verified",2,width)
    assert not errors, errors
    page.close()
    print("PASS Operations", width)


def hosted(browser):
    root = Path(__file__).resolve().parents[1]
    site = "https://workspace.learnrudi.com"
    pipe = Popen(["node", "cloudflare/workspace-bridge.mjs"], cwd=root, stdin=PIPE, stdout=PIPE, text=True)
    ctx = browser.new_context(service_workers="block")
    ctx.set_default_timeout(12000)
    def worker(path, body=None):
        info = dict(path=path, email="owner@example.org", site=site, origin=site, body=body)
        if body is None:
            del info["body"]
        print(json.dumps(info), file=pipe.stdin, flush=True)
        return json.loads(pipe.stdout.readline())
    def route_request(route):
        req = route.request
        if not req.url.startswith(site+"/"):
            return route.abort()
        if req.method=="POST":
            assert req.headers.get("origin")==site
        route.fulfill(**worker(urlsplit(req.url).path, req.post_data_json if req.method=="POST" else None))
    try:
        ctx.route("**/*", route_request)
        plan = json.loads(check_output(["node","--input-type=module","-e",
            'import {createPlan} from "./src/plan.mjs"; console.log(JSON.stringify(createPlan("Intake","2027-01","role","Sam")))'], cwd=root))
        response = worker("/workspace/api", {"action":"save","plan":plan})
        assert response["status"]==200, response["status"]
        slug = json.loads(response["body"])["slug"]
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(site+"/workspace/plans/"+slug)
        panel = page.locator("#panel")
        def click(name):
            page.get_by_role("button",name=name,exact=True).first.click()
        def label(name):
            return panel.get_by_label(name,exact=True).last
        page.locator("#overviewTab").click()
        click("Manage workflows")
        click("New workflow")
        for key, value in [("Workflow name","Screening"),("When to use it","New request"),("Input name","Reference"),
                           ("Step name","Verify"),("Instructions","Verify source"),("Expected result","Evidence")]:
            label(key).fill(value)
        label("Assigned to").select_option(label="Operations Manager")
        click("Save workflow")
        click("Start run")
        label("Reference").fill("Sample input 73")
        click("Start run")
        click("Claim step")
        expect(panel.get_by_role("button", name="Submit result")).to_be_enabled()
        label("Result or reason for blocking").fill("Source verified on the host")
        click("Submit result")
        expect(panel).to_contain_text("Completed")
        page.reload()
        page.locator("#overviewTab").click()
        click("View runs")
        expect(panel).to_contain_text("Sample input 73")
        click("View run")
        expect(panel).to_contain_text("Source verified on the host")
        verify_work(page,"Sample input 73","Source verified on the host",1,"live")
        assert not errors, errors
        print("PASS hosted Operation via isolated Worker, D1 and R2")
    finally:
        ctx.close()
        pipe.stdin.close()
        pipe.wait(timeout=15)


with sync_playwright() as playwright:
    chrome = launch_chrome(playwright)
    for size in [(1280,840),(768,1024),(1180,820),(550,820),(390,840)]:
        run(chrome, *size)
    hosted(chrome)
    chrome.close()
