"""Link work to another project from the local editor, by mouse, keyboard and phone width.

Uses made-up plans in a temporary folder, the loopback editor and a temporary Chrome profile.
Optional: --shots=<folder> saves screenshots and --only=<check> runs one check.
"""
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path
from subprocess import PIPE, Popen, run
from tempfile import TemporaryDirectory
import json
import sys

from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
options = dict(arg.removeprefix("--").split("=", 1) for arg in sys.argv[1:])
shots = Path(options["shots"]) if "shots" in options else None
errors = []
today = date.today()


def day(offset):
    return (today + timedelta(days=offset)).isoformat()


def cli(folder, command, **value):
    result = run(["node", "scripts/projects.mjs", command, json.dumps(value), "--dir", str(folder)],
                 cwd=root, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def read(folder, key):
    return cli(folder, "read", id=key)


def on_disk(folder, key, task_id):
    """The saved task. The CLI returns states in place of saved links."""
    envelope = json.loads(Path(folder, key + ".rudi.json").read_text())
    return next(t for t in envelope["plan"]["tasks"] if t["id"] == task_id)


def task(folder, key, **value):
    saved = cli(folder, "task", id=key, revision=read(folder, key)["revision"], task=value)
    return next(t["id"] for t in saved["plan"]["tasks"] if t["id"] == value.get("id") or t["name"] == value.get("name"))


def project(folder, key, name):
    start = (today.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
    cli(folder, "create", id=key, name=name, type="project", month=start)


def workspace(folder):
    """Harbor waits on Permits. Ledger is another project with many tasks."""
    project(folder, "harbor", "Harbor works")
    project(folder, "permits", "Permits desk")
    project(folder, "ledger", "Ledger cleanup")
    ids = {
        "dock": task(folder, "harbor", name="Build the dock", start=day(6), end=day(9)),
        "paint": task(folder, "harbor", name="Paint the rails", start=day(7), end=day(8)),
        "grant": task(folder, "permits", name="Grant the permit", kind="decision", start=day(4), end=day(4)),
        "survey": task(folder, "permits", name="Survey the shore", start=day(1), end=day(12)),
    }
    member = {"name": "Mira Sol", "type": "human"}
    cli(folder, "member", id="permits", revision=read(folder, "permits")["revision"], member=member)
    task(folder, "permits", id=ids["grant"], assignee="Mira Sol")
    file = Path(folder, "ledger.rudi.json")
    saved = json.loads(file.read_text())
    saved["plan"]["tasks"] = [{"id": f"row-{n}", "name": f"Sort box {n}", "group": "Sorting", "kind": "work", "start": day(1),
                               "end": day(2), "status": "Planned", "assignee": "", "lead": "", "notes": "", "needs": []}
                              for n in range(1, 61)]
    file.write_text(json.dumps(saved))
    return ids


@contextmanager
def editor(browser, folder, key="harbor", width=1280, height=900):
    process = Popen(["node", "scripts/projects.mjs", "serve", key, "--dir", str(folder)], cwd=root, stdout=PIPE, text=True)
    page = browser.new_page(viewport={"width": width, "height": height})
    page.set_default_timeout(6500)
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.goto(process.stdout.readline().strip())
        yield page
    finally:
        page.close()
        process.terminate()
        process.wait()


def open_task(page, name):
    page.locator("#listTab").click()
    page.locator("#chart .taskTitle").filter(has_text=name).first.click()
    form = page.locator("#panel form")
    expect(form).to_be_visible()
    return form


def summary(form):
    if form.locator(".taskDetails:not([open])").count():
        form.locator(".taskDetails > summary").click()
    return form.locator("details.dependencies").first.locator("summary")


def projects(form):
    return form.get_by_role("combobox", name="Project", exact=True)


def saved(page):
    expect(page.locator("#panel")).not_to_be_visible()
    expect(page.locator("#storageNote")).to_contain_text("saved")


def settled_top(box):
    box.page.wait_for_timeout(250)
    return box.bounding_box()["y"]


def picture(page, name):
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(shots / (name + ".png")))


def link(folder, waiting, source, project="permits", key="harbor", **value):
    cli(folder, "prerequisite", id=key, revision=read(folder, key)["revision"], taskId=waiting,
        prerequisite={"project": project, "task": source}, **value)


def held_workspace(folder):
    """Each state once: a held parent, a held subtask, a blocked row and one that can't be checked."""
    ids = workspace(folder)
    ids["piles"] = task(folder, "harbor", name="Set the piles", parentId=ids["dock"], start=day(6), end=day(7))
    ids["yard"] = task(folder, "harbor", name="Fit out the yard and its long eastern boundary fence", start=day(-2), end=day(9))
    ids["gate"] = task(folder, "harbor", name="Hang the gate", parentId=ids["yard"], start=day(1), end=day(3))
    ids["oil"] = task(folder, "harbor", name="Oil the hinges", parentId=ids["yard"], start=day(4), end=day(5))
    ids["ropes"] = task(folder, "harbor", name="Splice the ropes", start=day(0), end=day(2))
    ids["timber"] = task(folder, "harbor", name="Order timber", start=day(2), end=day(3))
    ids["form"] = task(folder, "permits", name="File the late form", start=day(-9), end=day(-3))
    link(folder, ids["dock"], ids["grant"])
    link(folder, ids["gate"], ids["form"])
    link(folder, ids["ropes"], ids["survey"])
    link(folder, ids["timber"], "row-3", "ledger")
    Path(folder, "ledger.rudi.json").rename(Path(folder, "ledger.away"))
    return ids


def signs(page, key):
    """What a row says about work in other projects, as one string for each sign."""
    return [" ".join(text.split()) for text in page.locator(f'.job[data-task="{key}"] .held').all_inner_texts()]


def look_again(page):
    """Coming back to the tab reads the other projects, as it did before."""
    with page.expect_response("**/prerequisites"):
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")


def marks(browser):
    with TemporaryDirectory() as folder:
        ids = held_workspace(folder)
        shown = {"dock": ["Waiting Other project"], "yard": ["Overdue Subtask · Other project"],
                 "ropes": ["Blocked Other project"], "timber": ["Unavailable Other project"], "paint": []}
        with editor(browser, folder) as page:
            for tab in ("gantt", "list"):
                page.locator(f"#{tab}Tab").click()
                # Until the first read returns, a held row can only say Unavailable.
                expect(page.locator(f'.job[data-task="{ids["dock"]}"] .held')).to_have_text("Waiting Other project")
                expect(page.locator(f'.job[data-task="{ids["dock"]}"] .held')).to_be_visible()
                for name, expected in shown.items():
                    assert signs(page, ids[name]) == expected, (tab, name, signs(page, ids[name]))
                picture(page, f"marks-{tab}-1280-folded")
            # Paper lists every subtask, so a folded parent doesn't answer for them there.
            page.emulate_media(media="print")
            expect(page.locator(f'.job[data-task="{ids["yard"]}"] .held')).to_be_hidden()
            expect(page.locator(f'.job[data-task="{ids["gate"]}"] .held')).to_be_visible()
            page.emulate_media(media="screen")
            # Opening a parent moves the sign to the row it belongs to. An inherited wait is not a second problem.
            page.locator("#viewOptions").click()
            page.locator("#expandAll").click()
            page.locator(".sheetTitle button").click()
            assert signs(page, ids["yard"]) == []
            assert signs(page, ids["gate"]) == ["Overdue Other project"]
            assert signs(page, ids["oil"]) == []
            assert signs(page, ids["dock"]) == ["Waiting Other project"]
            assert signs(page, ids["piles"]) == ["Held with parent task"]
            picture(page, "marks-list-1280-open")
            page.locator("#ganttTab").click()
            picture(page, "marks-gantt-1280-open")
            page.locator("#viewOptions").click()
            page.locator("#collapseAll").click()
            page.locator(".sheetTitle button").click()
            expect(page.locator("#progress")).to_contain_text("4 on hold")
            page.locator(".fold").first.click()
            # A screen reader hears the state and the source. A pointer gets the same words.
            label = lambda name: page.locator(f'.job[data-task="{ids[name]}"] button.taskTitle').get_attribute("aria-label")
            assert "on hold, Waiting: Grant the permit in Permits desk, due " in label("dock"), label("dock")
            assert "on hold, Overdue inside: Hang the gate" in label("yard"), label("yard")
            assert "on hold, Unavailable: a requirement in another project can’t be checked" in label("timber"), label("timber")
            assert "on hold" not in label("paint"), label("paint")
            tip = page.locator(f'.job[data-task="{ids["dock"]}"] .held').get_attribute("title")
            assert tip.startswith("Waiting: Grant the permit in Permits desk, due "), tip
            # Finishing the source clears the signs. Reopening it brings them back. Nothing is saved here.
            before = Path(folder, "harbor.rudi.json").read_bytes()
            task(folder, "permits", id=ids["grant"], status="Done")
            look_again(page)
            expect(page.locator(f'.job[data-task="{ids["dock"]}"] .held')).to_have_count(0)
            assert signs(page, ids["piles"]) == [] and "on hold" not in label("dock")
            expect(page.locator("#progress")).to_contain_text("3 on hold")
            task(folder, "permits", id=ids["grant"], status="In progress")
            look_again(page)
            expect(page.locator(f'.job[data-task="{ids["dock"]}"] .held')).to_have_text("Waiting Other project")
            assert Path(folder, "harbor.rudi.json").read_bytes() == before, "A mark never saves anything"
            # Finished work isn't held, whatever its source says.
            task(folder, "harbor", id=ids["ropes"], status="Done")
            page.reload()
            page.locator("#ganttTab").click()
            expect(page.locator(f'.job[data-task="{ids["dock"]}"] .held')).to_have_text("Waiting Other project")
            assert signs(page, ids["ropes"]) == []
    print("PASS held rows and folded parents say so in Gantt and Tasks, and follow the source")


def names_nothing(html):
    """An unavailable or hidden source has no name, owner or way in, even in the page source."""
    for word in ("Permits desk", "Grant the permit", "Mira", "Owner:", "/source/"):
        assert word not in html, word


def open_source(browser):
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        link(folder, ids["dock"], ids["grant"])
        with editor(browser, folder) as page:
            form = open_task(page, "Build the dock")
            summary(form).click()
            row = form.locator(".prerequisiteList li")
            expect(row).to_contain_text("Permits desk · Waiting · Due ")
            expect(row).to_contain_text("Owner: Mira Sol · Checked ")
            picture(page, "form-1280")
            # A new choice shows its owner. It can be opened once the link is saved.
            projects(form).select_option(label="Permits desk")
            form.get_by_role("checkbox", name="Survey the shore").check()
            expect(row).to_have_count(2)
            expect(row.nth(1)).to_contain_text("Owner: Unassigned · Checked ")
            expect(form.get_by_role("link")).to_have_count(1)
            form.get_by_role("checkbox", name="Survey the shore").uncheck()
            form.get_by_label("Notes").fill("Not saved yet")
            way_in = form.get_by_role("link", name="Open Grant the permit in Permits desk")
            with page.context.expect_page() as opening:
                way_in.click()
            source = opening.value
            source.set_default_timeout(6500)
            source.on("pageerror", lambda error: errors.append(str(error)))
            expect(source.locator("#title")).to_have_text("Permits desk")
            detail = source.locator("#panel form")
            expect(detail.get_by_label("Work item name")).to_have_value("Grant the permit")
            assert source.evaluate("window.opener") is None and source.evaluate("document.referrer") == ""
            assert source.url.split("#")[0] != page.url and "permits" not in source.url, source.url
            picture(source, "source-1280")
            # Finish the source there. The open form here follows on the next read and keeps what was typed.
            detail.locator(".taskDetails > summary").click()
            detail.get_by_role("combobox", name="Status", exact=True).select_option("Done")
            detail.locator(".saveEdit").click()
            saved(source)
            source.close()
            look_again(page)
            expect(row).to_contain_text("Permits desk · Complete · Due ")
            expect(form.get_by_label("Notes")).to_have_value("Not saved yet")
            page.once("dialog", lambda prompt: prompt.accept())
            page.keyboard.press("Escape")
            expect(page.locator(f'.job[data-task="{ids["dock"]}"] .held')).to_have_count(0)
            # Reopening the source holds the row again. The link works from the keyboard.
            task(folder, "permits", id=ids["grant"], status="Planned")
            look_again(page)
            expect(page.locator(f'.job[data-task="{ids["dock"]}"] .held')).to_have_text("Waiting Other project")
            form = open_task(page, "Build the dock")
            summary(form).focus()
            page.keyboard.press("Enter")
            page.keyboard.press("Tab")
            while page.evaluate("document.activeElement.tagName") == "INPUT":
                page.keyboard.press("Tab")
            expect(way_in).to_be_focused()
            with page.context.expect_page() as opening:
                page.keyboard.press("Enter")
            expect(opening.value.locator("#panel form").get_by_label("Work item name")).to_have_value("Grant the permit")
            opening.value.close()
            # A background read keeps the reader's place. A source that goes away leaves nothing to open.
            look_again(page)
            expect(way_in).to_be_focused()
            address = way_in.evaluate("link=>link.href")
            Path(folder, "permits.rudi.json").rename(Path(folder, "permits.away"))
            look_again(page)
            expect(row).to_contain_text("Unavailable")
            expect(form.get_by_role("link")).to_have_count(0)
            expect(summary(form)).to_be_focused()
            names_nothing(form.locator(".prerequisiteList").inner_html())
            # The rows behind the form follow the same read.
            expect(page.locator(f'.job[data-task="{ids["dock"]}"] .held')).to_have_text("Unavailable Other project")
            names_nothing(page.locator("#chart").inner_html())
            page.keyboard.press("Escape")
            names_nothing(page.locator(".page").evaluate("el=>el.outerHTML"))
            # A link kept from before says no more than that.
            page.goto(address)
            assert page.locator("body").inner_text() == "Unavailable"
    print("PASS the form names the owner, opens the exact source task and offers nothing for a missing one")


def by_mouse(browser):
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        # A project that shares this one's name shows its ID as well.
        project(folder, "harbor-copy", "Harbor works")
        source = Path(folder, "permits.rudi.json").read_bytes()
        with editor(browser, folder) as page:
            form = open_task(page, "Build the dock")
            expect(summary(form)).to_have_text("Depends on (0)")
            summary(form).click()
            # Same-project dependencies stay a plain list of checkboxes.
            expect(form.locator(".dependencies > .choices input")).to_have_count(1)
            choose = projects(form)
            expect(choose.locator("option")).to_have_text(["Choose a project", "Harbor works (harbor-copy)",
                                                           "Ledger cleanup", "Permits desk"])
            expect(form.get_by_label("Find a task or milestone")).to_be_hidden()
            choose.select_option(label="Ledger cleanup")
            results = form.get_by_role("group", name="Work items in Ledger cleanup")
            expect(results.get_by_role("checkbox")).to_have_count(40)
            expect(form.locator(".prerequisites")).to_contain_text("Showing 40 of 60")
            form.get_by_label("Find a task or milestone").fill("box 57")
            expect(results.get_by_role("checkbox")).to_have_count(1)
            form.get_by_label("Find a task or milestone").fill("nothing like this")
            expect(form.locator(".prerequisites")).to_contain_text("No matches")
            choose.select_option(label="Permits desk")
            expect(form.get_by_label("Find a task or milestone")).to_have_value("")
            results = form.get_by_role("group", name="Work items in Permits desk")
            expect(results).to_contain_text("Milestone")
            results.get_by_role("checkbox", name="Grant the permit").check()
            # The list must not move under the pointer when a chosen item is added above it.
            survey = results.get_by_role("checkbox", name="Survey the shore")
            survey.hover()
            before = settled_top(survey)
            survey.check()
            assert abs(settled_top(survey) - before) < 2, (before, settled_top(survey))
            expect(summary(form)).to_have_text("Depends on (2)")
            links = form.get_by_role("list", name="Linked work in other projects").get_by_role("listitem")
            expect(links).to_have_count(2)
            expect(links.nth(0)).to_contain_text("Grant the permit")
            expect(links.nth(0)).to_contain_text("Permits desk · Waiting · Due ")
            expect(links.nth(0)).not_to_contain_text("Finishes after")
            expect(links.nth(1)).to_contain_text("Finishes after this work starts")
            picture(page, "picker-desktop")
            form.get_by_role("button", name="Remove Survey the shore in Permits desk").click()
            expect(links).to_have_count(1)
            expect(results.get_by_role("checkbox", name="Survey the shore")).not_to_be_checked()
            form.locator(".saveEdit").click()
            saved(page)
            dock = on_disk(folder, "harbor", ids["dock"])
            assert [set(link) for link in dock["prerequisites"]] == [{"workspace", "project", "task"}]
            assert (dock["prerequisites"][0]["project"], dock["prerequisites"][0]["task"]) == ("permits", ids["grant"])
            assert Path(folder, "permits.rudi.json").read_bytes() == source, "Nothing is written to the source"
            # Overview never calls held work ready. A renamed source keeps its link.
            page.locator("#overviewTab").click()
            row = page.locator(".overviewRow", has_text="Build the dock")
            expect(row.locator(".overviewStatus")).to_have_text("Waiting")
            task(folder, "permits", id=ids["grant"], name="Grant the shore permit")
            page.reload()
            row.click()
            form = page.locator("#panel form")
            summary(form).click()
            expect(form.locator(".prerequisiteList li")).to_contain_text("Grant the shore permit")
            page.keyboard.press("Escape")
            # Finishing the source releases the work. Reopening it holds the work again.
            for status, label in [("Done", "Ready"), ("Planned", "Waiting")]:
                task(folder, "permits", id=ids["grant"], status=status)
                page.reload()
                expect(page.locator(".overviewRow", has_text="Build the dock").locator(".overviewStatus")).to_have_text(label)
    print("PASS choose, search, save and remove links; held work is never ready")


def overview_after_switch(browser):
    """A change picked up in Tasks or Gantt must be visible on returning to Overview."""
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        link(folder, ids["dock"], ids["grant"])
        before = Path(folder, "harbor.rudi.json").read_bytes()
        with editor(browser, folder) as page:
            status = page.locator(".overviewRow", has_text="Build the dock").locator(".overviewStatus")
            mark = page.locator(f'.job[data-task="{ids["dock"]}"] .held')
            expect(status).to_have_text("Waiting")
            form = open_task(page, "Build the dock")
            summary(form).click()
            link_row = form.locator(".prerequisiteList li")
            expect(link_row).to_contain_text("Permits desk · Waiting")
            task(folder, "permits", id=ids["grant"], status="Done")
            look_again(page)
            expect(link_row).to_contain_text("Permits desk · Complete")
            page.keyboard.press("Escape")
            page.locator("#overviewTab").click()
            expect(status).to_have_text("Ready")

            page.locator("#ganttTab").click()
            task(folder, "permits", id=ids["grant"], status="Planned")
            look_again(page)
            expect(mark).to_have_text("Waiting Other project")
            page.locator("#overviewTab").click()
            expect(status).to_have_text("Waiting")

            # Losing access to a completed prerequisite must also withdraw readiness.
            task(folder, "permits", id=ids["grant"], status="Done")
            look_again(page)
            expect(status).to_have_text("Ready")
            page.locator("#listTab").click()
            Path(folder, "permits.rudi.json").rename(Path(folder, "permits.away"))
            look_again(page)
            expect(mark).to_have_text("Unavailable Other project")
            page.locator("#overviewTab").click()
            expect(status).to_have_text("Waiting")
            assert Path(folder, "harbor.rudi.json").read_bytes() == before
    print("PASS Overview follows completion, reopening and loss of access across tabs without a reload")


def refusals(browser):
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        cli(folder, "prerequisite", id="permits", revision=read(folder, "permits")["revision"], taskId=ids["grant"],
            prerequisite={"project": "harbor", "task": ids["dock"]})
        before = Path(folder, "harbor.rudi.json").read_bytes()
        with editor(browser, folder) as page:
            form = open_task(page, "Build the dock")
            form.get_by_label("Notes").fill("Keep this text")
            summary(form).click()
            projects(form).select_option(label="Permits desk")
            form.get_by_role("checkbox", name="Grant the permit").check()
            form.locator(".saveEdit").click()
            expect(form.locator(".editInfo")).to_contain_text("cycle")
            expect(form.get_by_label("Notes")).to_have_value("Keep this text")
            assert Path(folder, "harbor.rudi.json").read_bytes() == before
            form.get_by_role("button", name="Remove Grant the permit in Permits desk").click()
            form.get_by_role("checkbox", name="Survey the shore").check()
            # Cancelling while the check is still running saves nothing.
            page.route("**/prerequisites/check", lambda route: (page.wait_for_timeout(400), route.continue_()))
            form.locator(".saveEdit").click(no_wait_after=True)
            page.once("dialog", lambda prompt: prompt.accept())
            page.keyboard.press("Escape")
            page.wait_for_timeout(700)
            page.unroute("**/prerequisites/check")
            assert Path(folder, "harbor.rudi.json").read_bytes() == before
    print("PASS a cycle is explained in the form; cancelling a check saves nothing")


def undo(browser):
    """A refused Undo gives the reason, keeps the saved plan and leaves the editor connected."""
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        link = {"project": "permits", "task": ids["grant"]}
        cli(folder, "prerequisite", id="harbor", revision=read(folder, "harbor")["revision"], taskId=ids["dock"], prerequisite=link)
        with editor(browser, folder) as page:
            form = open_task(page, "Build the dock")
            summary(form).click()
            form.get_by_role("button", name="Remove Grant the permit").click()
            form.locator(".saveEdit").click()
            saved(page)
            cli(folder, "prerequisite", id="permits", revision=read(folder, "permits")["revision"], taskId=ids["grant"],
                prerequisite={"project": "harbor", "task": ids["dock"]})
            page.locator("#undo").click()
            expect(page.locator("#noticeText")).to_contain_text("cycle")
            assert "prerequisites" not in on_disk(folder, "harbor", ids["dock"])
            cli(folder, "prerequisite", id="permits", revision=read(folder, "permits")["revision"], taskId=ids["grant"],
                prerequisite={"project": "harbor", "task": ids["dock"]}, operation="remove")
            page.locator("#undo").click()
            expect(page.locator("#noticeText")).to_contain_text("Saved to workspace")
            assert len(on_disk(folder, "harbor", ids["dock"])["prerequisites"]) == 1
            # A form opened while Undo is still checking must not bring the undone change back.
            form = open_task(page, "Paint the rails")
            form.get_by_label("Notes").fill("First draft")
            form.locator(".saveEdit").click()
            saved(page)
            page.route("**/prerequisites/check", lambda route: (page.wait_for_timeout(500), route.continue_()))
            page.locator("#undo").click(no_wait_after=True)
            expect(page.locator("#noticeText")).to_contain_text("Checking")
            form = open_task(page, "Build the dock")
            page.wait_for_timeout(900)
            assert on_disk(folder, "harbor", ids["paint"])["notes"] == "First draft", "Undo waits for the open form"
            page.keyboard.press("Escape")
            expect(page.locator("#noticeText")).to_contain_text("Saved to workspace")
            assert on_disk(folder, "harbor", ids["paint"])["notes"] == ""
            page.unroute("**/prerequisites/check")
    print("PASS a refused Undo explains itself and can be tried again")


def unavailable(browser):
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        for key in ("grant", "survey"):
            cli(folder, "prerequisite", id="harbor", revision=read(folder, "harbor")["revision"], taskId=ids["dock"],
                prerequisite={"project": "permits", "task": ids[key]})
        Path(folder, "permits.rudi.json").rename(Path(folder, "permits.away"))
        with editor(browser, folder) as page:
            expect(page.locator(".overviewRow", has_text="Build the dock").locator(".overviewStatus")).to_have_text("Waiting")
            form = open_task(page, "Build the dock")
            expect(summary(form)).to_have_text("Depends on (1)")
            summary(form).click()
            rows = form.locator(".prerequisiteList li")
            expect(rows).to_have_count(1)
            expect(rows).to_contain_text("Unavailable")
            for word in ("Permits", "Grant", "Survey", "Due"):
                expect(rows).not_to_contain_text(word)
            names_nothing(page.locator("#panel").inner_html())
            names_nothing(page.locator("#chart").inner_html())
            picture(page, "unavailable")
            # Saving something else keeps both links.
            form.get_by_label("Notes").fill("Timber is on site")
            form.locator(".saveEdit").click()
            saved(page)
            dock = on_disk(folder, "harbor", ids["dock"])
            assert dock["notes"] == "Timber is on site" and len(dock["prerequisites"]) == 2
            # Undo can't bring this work back while its source is away, so the question says so first.
            form = open_task(page, "Paint the rails")
            page.once("dialog", lambda dialog: (free.append(dialog.message), dialog.dismiss()))
            free = []
            form.get_by_role("button", name="Delete task").click()
            page.wait_for_timeout(300)
            assert free and "Undo" not in free[0], free
            page.keyboard.press("Escape")
            form = open_task(page, "Build the dock")
            asked = []
            page.once("dialog", lambda dialog: (asked.append(dialog.message), dialog.accept()))
            before = Path(folder, "harbor.rudi.json").read_bytes()
            form.get_by_role("button", name="Delete task").click()
            saved(page)
            assert "Undo won’t work until the other projects it depends on can be checked." in asked[0], asked
            page.locator("#undo").click()
            expect(page.locator("#noticeText")).to_contain_text("can't be found")
            Path(folder, "permits.away").rename(Path(folder, "permits.rudi.json"))
            page.locator("#undo").click()
            expect(page.locator("#noticeText")).to_contain_text("Saved to workspace")
            assert Path(folder, "harbor.rudi.json").read_bytes() == before
            Path(folder, "permits.rudi.json").rename(Path(folder, "permits.away"))
            # Removing is a deliberate step with its own question.
            form = open_task(page, "Build the dock")
            summary(form).click()
            remove = form.get_by_role("button", name="Remove unavailable requirements")
            page.once("dialog", lambda dialog: dialog.dismiss())
            remove.click()
            expect(rows).to_have_count(1)
            page.once("dialog", lambda dialog: dialog.accept())
            remove.click()
            expect(rows).to_have_count(0)
            assert page.evaluate("document.activeElement.closest('.dependencies')!==null"), "Focus stays in the section"
            form.locator(".saveEdit").click()
            saved(page)
            dock = on_disk(folder, "harbor", ids["dock"])
            assert "prerequisites" not in dock
    print("PASS an unreadable source says only Unavailable, survives a save and needs a deliberate removal")


def pending_choice(browser):
    """A choice stays readable while background reads replace the saved links."""
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        cli(folder, "prerequisite", id="harbor", revision=read(folder, "harbor")["revision"], taskId=ids["paint"],
            prerequisite={"project": "permits", "task": ids["grant"]})
        with editor(browser, folder) as page:
            form = open_task(page, "Build the dock")
            summary(form).click()
            projects(form).select_option(label="Permits desk")
            form.get_by_role("checkbox", name="Survey the shore").check()
            with page.expect_response("**/prerequisites"):
                page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            page.wait_for_timeout(100)
            form.get_by_label("Start date").fill(day(5))
            expect(form.locator(".prerequisiteList li")).to_contain_text("Survey the shore")
    print("PASS an unsaved choice survives a background read")


def subtask(browser):
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        task(folder, "harbor", name="Set the piles", parentId=ids["dock"], start=day(6), end=day(7))
        cli(folder, "prerequisite", id="harbor", revision=read(folder, "harbor")["revision"], taskId=ids["dock"],
            prerequisite={"project": "permits", "task": ids["grant"]})
        with editor(browser, folder) as page:
            for name in ("Build the dock", "Set the piles"):
                expect(page.locator(".overviewRow", has_text=name).locator(".overviewStatus")).to_have_text("Waiting")
            page.locator(".overviewRow", has_text="Set the piles").click()
            form = page.locator("#panel form")
            summary(form).click()
            expect(form.locator(".prerequisites")).to_contain_text("Also waits for the parent task’s requirements in other projects.")
            expect(form.locator(".prerequisiteList li")).to_have_count(0)
            page.keyboard.press("Escape")
            page.get_by_role("button", name="Task Manager").first.click()
            page.get_by_text("2 waiting on dependencies").click()
            expect(page.locator(".managerReport")).to_contain_text("Needs Grant the permit in Permits desk (waiting, due")
    print("PASS a subtask waits for its parent's link in Overview, the form and Task Manager")


def keyboard(browser):
    by_keyboard(browser, 1280, 900)


def keyboard_phone(browser):
    by_keyboard(browser, 375, 740)


def by_keyboard(browser, width, height):
    """Link, save, reopen and remove without a mouse."""
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        with editor(browser, folder, width=width, height=height) as page:
            form = open_task(page, "Build the dock")
            active = lambda: page.evaluate("""()=>{const a=document.activeElement;
              return (a.labels?.[0]?.innerText||a.getAttribute("aria-label")||a.innerText||"").trim()}""")

            def in_view():
                """What has focus must scroll into view, not stay behind the save bar."""
                page.wait_for_timeout(250)
                assert page.evaluate("""()=>{const a=document.activeElement,r=a.getBoundingClientRect();
                  const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                  return !!hit&&(a===hit||a.contains(hit)||a.closest("label")?.contains(hit))}"""), active() + " is hidden"

            def tab_to(text, limit=40):
                for _ in range(limit):
                    if text in active():
                        in_view()
                        return
                    page.keyboard.press("Tab")
                raise AssertionError(f"Tab never reached {text}")

            tab_to("Task details")
            page.keyboard.press("Enter")
            tab_to("Depends on (0)")
            page.keyboard.press("Enter")
            expect(projects(form).locator("option")).to_have_count(3)
            tab_to("Project")
            page.keyboard.type("Permits")
            expect(form.get_by_label("Find a task or milestone")).to_be_visible()
            tab_to("Find a task")
            page.keyboard.type("grant")
            page.keyboard.press("Enter")
            expect(form).to_be_visible()
            assert "prerequisites" not in json.dumps(read(folder, "harbor")), "Enter in the search must not save"
            expect(form.locator(".prerequisites .choices input")).to_have_count(1)
            tab_to("Grant the permit")
            page.keyboard.press("Space")
            assert "Grant the permit" in active(), "Focus stays on the choice"
            in_view()
            expect(form.locator(".prerequisiteList li")).to_have_count(1)
            assert page.locator("#panel").evaluate("el=>el.scrollWidth<=el.clientWidth"), "The form fits its width"
            picture(page, f"picker-{width}")
            tab_to("Save changes")
            page.keyboard.press("Enter")
            saved(page)
            assert len(on_disk(folder, "harbor", ids["dock"])["prerequisites"]) == 1
            form = open_task(page, "Build the dock")
            tab_to("Task details")
            page.keyboard.press("Enter")
            tab_to("Depends on (1)")
            page.keyboard.press("Enter")
            expect(form.get_by_role("button", name="Remove Grant")).to_be_visible()
            if width < 500:
                sizes = form.evaluate("""form=>[...form.querySelectorAll(".prerequisites :is(button,select,label.check,input[type=search])")]
                  .filter(e=>e.offsetParent).map(e=>[e.innerText.slice(0,30)||e.type,e.getBoundingClientRect().height])""")
                assert all(height >= 44 for _, height in sizes) and len(sizes) >= 2, sizes
            tab_to("Remove Grant")
            page.keyboard.press("Enter")
            expect(form.locator(".prerequisiteList li")).to_have_count(0)
            assert "Project" in active(), active()
            in_view()
            tab_to("Save changes")
            page.keyboard.press("Enter")
            saved(page)
            assert "prerequisites" not in json.dumps(read(folder, "harbor"))
    print(f"PASS the picker works by keyboard at {width}px")


def without_a_server(browser):
    """A saved copy can't read other projects. It keeps the link and offers no picker."""
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        cli(folder, "prerequisite", id="harbor", revision=read(folder, "harbor")["revision"], taskId=ids["dock"],
            prerequisite={"project": "permits", "task": ids["grant"]})
        file = Path(folder, "copy.html")
        run(["node", "--input-type=module", "-e", """
          import {writeFileSync,readFileSync} from "node:fs";
          import {build} from "./scripts/package.mjs";
          import {workspace} from "./src/workspace.mjs";
          import {encodePlan} from "./src/plan.mjs";
          const [folder,file]=process.argv.slice(1);
          writeFileSync(file,build({mode:"editor",snapshot:encodePlan(workspace(folder,{})("read",{id:"harbor"}).plan,"harbor")}));
        """, folder, str(file)], cwd=root, check=True)
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.set_default_timeout(6500)
        page.on("pageerror", lambda error: errors.append(str(error)))
        requests = []
        page.on("request", lambda request: requests.append(request.url))
        page.goto(file.as_uri())
        expect(page.locator(".overviewRow", has_text="Build the dock").locator(".overviewStatus")).to_have_text("Waiting")
        form = open_task(page, "Build the dock")
        summary(form).click()
        expect(form.locator(".prerequisiteList li")).to_contain_text("Unavailable")
        expect(form.locator(".prerequisites :is(select,input,button,a)")).to_have_count(0)
        assert signs(page, ids["dock"]) == ["Unavailable Other project"]
        names_nothing(page.locator("#panel").inner_html() + page.locator("#chart").inner_html())
        form.get_by_label("Notes").fill("Edited away from the workspace")
        form.locator(".saveEdit").click()
        expect(page.locator("#panel")).not_to_be_visible()
        stored = page.evaluate("JSON.stringify(localStorage)")
        assert ids["grant"] in stored, "The saved copy keeps the link"
        # A plan with no links has nothing new in its form.
        form = open_task(page, "Paint the rails")
        summary(form).click()
        expect(form.locator(".prerequisites")).to_have_count(0)
        assert requests == [file.as_uri()], requests
        page.close()
    print("PASS a saved copy shows Unavailable, keeps the link and makes no requests")


def hosted(browser):
    """A hosted editor can't read other projects. The owner sees no more about them than anyone else."""
    with TemporaryDirectory() as folder:
        ids = held_workspace(folder)
        run(["node", "--input-type=module", "-e", """
          import {writeFileSync} from "node:fs";
          import {build} from "./scripts/package.mjs";
          import {workspace} from "./src/workspace.mjs";
          import {encodePlan,validatePlan} from "./src/plan.mjs";
          import {visibleDocument} from "./cloudflare/permissions.mjs";
          const folder=process.argv[1],{plan}=workspace(folder,{})("read",{id:"harbor"});
          for(const role of ["owner","contributor","viewer"]){
            const shown=role==="owner"?plan:validatePlan(JSON.parse(visibleDocument(JSON.stringify(plan),["overview","gantt","tasks"])));
            writeFileSync(folder+"/"+role+".html",build({mode:"editor",snapshot:encodePlan(shown,"7")})
              .replace("<body>",'<body data-project-host="cloudflare" data-project-role="'+role+'">'));
          }
        """, folder], cwd=root, check=True)
        address = "https://workspace.example/workspace/plans/w-" + "a" * 64
        for role in ("owner", "contributor", "viewer"):
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.set_default_timeout(6500)
            page.on("pageerror", lambda error: errors.append(str(error)))
            requests = []
            page.on("request", lambda request: requests.append(request.url))
            page.route("**/*", lambda route, _, file=Path(folder, role + ".html"):
                       route.fulfill(path=file, content_type="text/html; charset=utf-8"))
            page.goto(address)
            page.locator("#ganttTab").click()
            for name, expected in {"dock": ["Unavailable Other project"], "yard": ["Unavailable Subtask · Other project"], "paint": []}.items():
                assert signs(page, ids[name]) == expected, (role, name, signs(page, ids[name]))
            page.locator(f'.job[data-task="{ids["dock"]}"] .name').click()
            panel = page.locator("#panel")
            if role != "viewer":
                summary(panel).click()
                expect(panel.locator(".prerequisiteList li")).to_have_count(1)
                expect(panel.locator(".prerequisites :is(a,button,select,input)")).to_have_count(0)
            expect(panel).to_contain_text("Unavailable")
            names_nothing(panel.inner_html() + page.locator(".page").inner_html())
            if role != "owner":
                assert not any(key in page.content() for key in (ids["grant"], ids["form"], '"permits"', '"ledger"')), role
            page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            page.wait_for_timeout(100)
            assert requests == [address], requests
            page.close()
    print("PASS a hosted owner, contributor and viewer see one generic state and no way into another project")


def crowded(browser):
    """A sign keeps its own place beside a date warning, an off-screen link sign and a subtask count."""
    with TemporaryDirectory() as folder:
        ids = held_workspace(folder)
        task(folder, "harbor", id=ids["paint"], needs=[ids["dock"]])
        link(folder, ids["yard"], ids["grant"])
        plain = '.job[data-task="%s"]' % ids["oil"]
        with editor(browser, folder) as page:
            for width, height in ((1280, 800), (820, 900), (375, 740), (320, 640)):
                page.set_viewport_size({"width": width, "height": height})
                page.locator("#ganttTab").click()
                scale = page.get_by_label("Timeline scale")
                scale.evaluate("menu=>{menu.value='day';menu.dispatchEvent(new Event('change'))}")
                dock = page.locator(f'.job[data-task="{ids["dock"]}"]')
                expect(dock.locator(".clash")).to_be_visible()
                expect(dock.locator(".held")).to_have_text("Waiting Other project")
                assert signs(page, ids["yard"]) == ["Blocked Other project", "Overdue Subtask · Other project"]
                page.locator("#chart").evaluate("chart=>{chart.scrollLeft=0}")
                wrong = page.evaluate("""()=>[...document.querySelectorAll('.job:has(.held)')].filter(row=>row.offsetParent).flatMap(row=>{
                  const cell=row.querySelector('.name').getBoundingClientRect(),box=el=>el.getBoundingClientRect();
                  const others=[...row.querySelectorAll('.clash:not([hidden]),.linked,.childCount,.statusMark,.taskDocAttach,.taskDocCount')].filter(el=>el.offsetParent).map(box);
                  return [...row.querySelectorAll('.held')].filter(sign=>{
                    const r=box(sign);
                    return r.width<40||r.right>cell.right+1||r.bottom>cell.bottom+1||sign.scrollWidth>sign.clientWidth+1||
                      others.some(o=>o.left<r.right-1&&o.right>r.left+1&&o.top<r.bottom-1&&o.bottom>r.top+1);
                  }).map(sign=>sign.innerText);
                })""")
                assert not wrong, (width, wrong)
            # A filter that hides a held subtask leaves no sign behind on rows it still shows.
            page.set_viewport_size({"width": 1280, "height": 800})
            task(folder, "harbor", id=ids["gate"], status="In progress")
            page.reload()
            page.locator("#listTab").click()
            page.locator("#viewOptions").click()
            page.get_by_label("Filter by status").select_option("In progress")
            page.locator(".sheetTitle button").click()
            expect(page.locator(f'.job[data-task="{ids["gate"]}"] .held')).to_have_text("Overdue Other project")
            assert signs(page, ids["yard"]) == ["Blocked Other project"], "An open parent answers only for itself"
            expect(page.locator(plain)).to_be_hidden()
    print("PASS signs keep clear of the other marks from 320 to 1280 pixels and follow filters")


def preview_as_member(browser):
    with TemporaryDirectory() as folder:
        ids = workspace(folder)
        cli(folder, "prerequisite", id="harbor", revision=read(folder, "harbor")["revision"], taskId=ids["dock"],
            prerequisite={"project": "permits", "task": ids["grant"]})
        file = Path(folder, "harbor.rudi.json")
        envelope = json.loads(file.read_text())
        envelope["plan"]["team"] = [{"name": "Ira Vale", "type": "human", "role": "Crew", "access": {
            "role": "viewer", "tabs": {"overview": "view", "gantt": "view", "tasks": "view"}}}]
        file.write_text(json.dumps(envelope))
        with editor(browser, folder) as page:
            page.get_by_role("button", name="Project settings").click()
            page.get_by_role("button", name="Preview as Ira Vale").click()
            row = page.locator(".overviewRow", has_text="Build the dock")
            if row.count():
                expect(row.locator(".overviewStatus")).to_have_text("Waiting")
            page.locator("#ganttTab").click()
            page.locator(f'[data-task="{ids["dock"]}"]').first.locator("button").first.click()
            panel = page.locator("#panel")
            expect(panel).to_contain_text("Unavailable")
            for word in ("Permits", "Grant the permit"):
                expect(panel).not_to_contain_text(word)
            assert signs(page, ids["dock"]) == ["Unavailable Other project"]
            names_nothing(panel.inner_html() + page.locator(".page").inner_html())
    print("PASS an access preview names nothing about the other project")


with sync_playwright() as playwright:
    browser = launch_chrome(playwright)
    for check in [marks, open_source, by_mouse, overview_after_switch, refusals, undo, unavailable, pending_choice,
                  subtask, keyboard, keyboard_phone, crowded, without_a_server, hosted, preview_as_member]:
        if options.get("only", check.__name__) == check.__name__:
            check(browser)
    browser.close()
    assert not errors, errors
