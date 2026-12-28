"""Hosted plans list small files and load each one on demand. Offline Chrome drives the bundled Worker."""
import base64
import json
from pathlib import Path
from subprocess import PIPE, Popen
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

from browser import launch_chrome

root = Path(__file__).resolve().parents[1]
host = "https://rudi-projects.learnrudi.com"
owner = "owner@example.org"


def b64(raw):
    return base64.b64encode(raw).decode()


def exercise(browser, pipe):
    errors = []

    def send(message):
        print(json.dumps(message), file=pipe.stdin, flush=True)
        return json.loads(pipe.stdout.readline())

    def session(email):
        ctx = browser.new_context(viewport={"width": 1100, "height": 820}, accept_downloads=True)
        ctx.set_default_timeout(9000)
        state = dict(seen=[], blocked=False)

        def handle(route):
            req = route.request
            url = urlsplit(req.url)
            if url.scheme + "://" + url.netloc != host:
                errors.append("Request outside the workspace")
                return route.abort()
            state["seen"].append((req.method, url.path))
            if state["blocked"]:
                return route.abort()
            info = dict(path=url.path, email=email, origin=req.headers.get("origin"))
            if req.method == "POST" and (info["origin"] != host or req.header_value("referer") != host + "/"):
                errors.append("Unexpected save or upload origin or referrer")
            if req.headers.get("content-type") == "application/octet-stream":
                info["body"] = b64(req.post_data_buffer)
                info["upload"] = dict(digest=req.headers["x-file-sha256"], revision=req.headers["x-plan-revision"])
            elif req.method == "POST":
                info["body"] = req.post_data_json
            result = send(info)
            if "binary" in result:
                result["body"] = base64.b64decode(result.pop("binary"))
            route.fulfill(**result)

        ctx.route("http*://**/*", handle)
        page = ctx.new_page()
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        return page, state

    def click(page, name):
        if name in ("New folder", "Upload file"):
            page.get_by_role("button", name="Add", exact=True).click()
        page.get_by_role("button", name=name, exact=True).click()

    def saved(page):
        page.locator("#storageNote").filter(has_text="Saved to Cloudflare").wait_for()

    def baseline(page):
        return json.loads(page.locator("#baseline").text_content())["plan"]

    def command(page, name):
        page.locator("#moreActions summary").click()
        with page.expect_download() as event:
            click(page, name)
        return event.value.path().read_text()

    def embedded(html):
        return json.loads(html.split('id="baseline">')[1].split("</script>")[0])["plan"]["library"]["items"]

    def preview(page, title):
        click(page, "Preview " + title)
        text = page.locator(".previewText").text_content()
        page.locator(".previewClose").click()
        return text

    contents = {"Brief": b"Harbor brief", "Notes": b"Harbor notes", "Map": b"Harbor map"}
    items = [dict(id=name.lower(), title=name, folder="", filename=name.lower() + ".txt", data=b64(raw))
             for name, raw in contents.items()]
    task = dict(id="draft", name="Prepare the report", kind="work", group="Reporting", status="Planned", needs=[],
                start="2027-01-02", end="2027-01-05", notes="", lead="", assignee="")
    plan = dict(name="Harbor", month="2027-01", type="project", tasks=[task], team=[], deliverables=[], objective="",
                strategy="", target="", library=dict(folders=[], items=items))
    created = send(dict(path="/workspace/api", email=owner, origin=host, body=dict(action="save", plan=plan)))
    path = "/workspace/plans/" + json.loads(created["body"])["slug"]

    page, state = session(owner)
    page.goto(host + path)
    click(page, "Library")
    page.get_by_role("button", name="Preview Map").wait_for()
    assert not [p for _, p in state["seen"] if "/files" in p], state["seen"]
    assert all("data" not in item and len(item["digest"]) == 64 for item in baseline(page)["library"]["items"])
    assert preview(page, "Notes") == "Harbor notes"
    assert [p for _, p in state["seen"] if "/files" in p] == [path + "/files/notes"]
    click(page, "Preview Brief")
    page.locator(".previewText").wait_for()
    with page.expect_download() as event:
        page.locator(".previewDownload").click()
    assert event.value.path().read_bytes() == contents["Brief"]
    page.locator(".previewClose").click()
    print("PASS a page opens without its files, then loads only the one that is opened")

    copy = command(page, "Save copy")
    assert embedded(copy) == items
    exported = json.loads(command(page, "Export JSON"))
    assert exported["plan"]["library"]["items"] == items
    offline = browser.new_context(offline=True)
    alone = offline.new_page()
    alone.on("pageerror", lambda exc: errors.append(str(exc)))
    alone.set_content(copy)
    click(alone, "Library")
    assert preview(alone, "Map") == "Harbor map"
    offline.close()
    print("PASS Save copy and Export JSON still carry every file and open offline")

    page.once("dialog", lambda d: d.accept())
    click(page, "Options for Notes")
    click(page, "Remove")
    saved(page)
    page.locator("#undo").click()
    page.get_by_role("button", name="Preview Notes").wait_for()
    saved(page)
    page.reload()
    click(page, "Library")
    assert preview(page, "Notes") == "Harbor notes"
    click(page, "Options for Brief")
    click(page, "Edit")
    page.get_by_label("Document title").fill("Signed brief")
    click(page, "Save file")
    saved(page)
    page.reload()
    click(page, "Library")
    assert preview(page, "Signed brief") == "Harbor brief"
    print("PASS renaming a file and undoing a removal keep its contents")

    state["blocked"] = True
    click(page, "New folder")
    page.get_by_label("Folder name").fill("Unsaved folder")
    click(page, "Create folder")
    page.locator("#storageNote").filter(has_text="Save a copy before reloading").wait_for()
    copy = command(page, "Save copy")
    assert "Unsaved folder" in copy
    assert [item.get("url") for item in embedded(copy)] == [host + path + "/files/" + item["id"] for item in items]
    assert "digest" not in json.dumps(embedded(copy))
    page.locator("#storageNote").filter(has_text="3 files couldn’t be loaded").wait_for()
    page.get_by_label("Filter by folder or section").select_option("")
    click(page, "Preview Map")
    page.get_by_text("Unable to open this file.", exact=False).wait_for()
    page.locator(".previewClose").click()
    state["blocked"] = False
    print("PASS with no connection, Save copy keeps the edits and says which files became links")

    page.once("dialog", lambda d: d.accept())
    page.reload()
    click(page, "Library")
    big = b"a" * 1000000
    for name in ("One", "Two", "Three"):
        click(page, "Upload file")
        page.get_by_label("Choose file").set_input_files(dict(name=name + ".txt", mimeType="text/plain", buffer=big))
        page.locator("#panel .saveEdit:enabled").wait_for()
        click(page, "Save file")
        page.locator("#panel").wait_for(state="hidden")
        saved(page)
        page.reload()
        click(page, "Library")
    kept = {item["title"]: item for item in baseline(page)["library"]["items"]}
    assert "storedBytes" not in kept["One.txt"] and "storedBytes" not in kept["Two.txt"]
    assert kept["Three.txt"]["storedBytes"] == len(big)
    print("PASS uploads count the listed files, so the third large one is stored on its own")

    # The task drawer stages the document and uploads it only after a valid task save.
    page.goto(host + path + "#task-draft")
    page.reload()
    click(page, "Add documents")
    picker = page.locator(".taskDocumentPicker[open]")
    picker.get_by_role("checkbox", name="Map").check()
    picker.locator(".saveEdit").click()
    click(page, "Add documents")
    picker.get_by_text("Upload file", exact=True).click()
    before = state["seen"].count(("POST", path + "/uploads"))
    picker.get_by_label("Choose file").set_input_files(
        dict(name="task-attachment.txt", mimeType="text/plain", buffer=b"x" * 1050000))
    picker.locator(".saveEdit").click()
    assert state["seen"].count(("POST", path + "/uploads")) == before
    state["blocked"] = True
    page.locator("#panel .saveEdit").click()
    page.locator("#panel .editInfo.warning").wait_for()
    state["blocked"] = False
    page.locator("#panel .saveEdit").click()
    page.locator("#panel").wait_for(state="hidden")
    saved(page)
    page.reload()
    attachments = baseline(page)["library"]
    assert attachments["items"][-1]["storedBytes"] == 1050000
    assert attachments["taskLinks"] == [dict(taskId="draft", documentId=doc)
                                        for doc in ["map", attachments["items"][-1]["id"]]]
    assert preview(page, "Map") == "Harbor map"
    page.keyboard.press("Escape")
    print("PASS a hosted task save stores links and retries a failed large upload")

    click(page, "Library")
    click(page, "Options for Notes")
    click(page, "Assign to tasks")
    picker.get_by_role("checkbox", name="Prepare the report").check()
    picker.locator(".saveEdit").click()
    saved(page)
    page.reload()
    linked = baseline(page)["library"]
    assert linked["items"] == attachments["items"]
    assert linked["taskLinks"] == attachments["taskLinks"] + [dict(taskId="draft", documentId="notes")]
    page.get_by_label("Search library", exact=True).fill("Notes")
    page.locator(".libraryTask").click()
    assert preview(page, "Notes") == "Harbor notes"
    page.keyboard.press("Escape")
    print("PASS assigning a listed document preserves existing links and file contents after reload")

    # Quick attachment shares the private file uploader without saving the task form.
    click(page, "Gantt")
    tasks_before = baseline(page)["tasks"]
    clip = page.locator('[data-task="draft"] .taskDocCount')
    clip.click()
    click(page, "Add documents")
    picker.get_by_text("Upload file", exact=True).click()
    picker.get_by_label("Choose file").set_input_files(
        dict(name="paperclip.txt", mimeType="text/plain", buffer=b"p" * 1050001))
    state["blocked"] = True
    picker.locator(".saveEdit").click()
    picker.locator(".editInfo.warning").wait_for()
    assert clip.inner_text() == "3" and not page.locator("#panel").is_visible()
    state["blocked"] = False
    picker.locator(".saveEdit").click()
    picker.wait_for(state="hidden")
    saved(page)
    assert clip.inner_text() == "4" and not page.locator("#panel").is_visible()
    page.reload()
    after = baseline(page)
    assert after["tasks"] == tasks_before
    item = after["library"]["items"][-1]
    assert item["storedBytes"] == 1050001 and item["filename"] == "paperclip.txt"
    assert after["library"]["taskLinks"] == linked["taskLinks"] + [dict(taskId="draft", documentId=item["id"])]
    click(page, "Tasks")
    clip.click()
    assert preview(page, "paperclip.txt").startswith("pppp")
    page.keyboard.press("Escape")
    print("PASS a failed paperclip upload retries without a second link or task changes")

    clip.click()
    click(page, "Unlink paperclip.txt")
    saved(page)
    assert clip.inner_text() == "3" and not page.locator("#panel").is_visible()
    page.reload()
    unlinked = baseline(page)
    assert unlinked["tasks"] == tasks_before
    assert unlinked["library"]["items"] == after["library"]["items"]
    assert unlinked["library"]["taskLinks"] == linked["taskLinks"]
    click(page, "Library")
    assert preview(page, "paperclip.txt").startswith("pppp")
    print("PASS unlink keeps the hosted file and all unrelated task links after reload")

    guest, guest_state = session("viewer@example.org")
    click(page, "Team")
    invite = send(dict(path="/workspace/api", email=owner, origin=host,
                       body=dict(action="invite", slug=path.split("/")[-1], email="viewer@example.org", role="viewer")))
    code = json.loads(invite["body"])["code"]
    send(dict(path="/workspace/api", email="viewer@example.org", origin=host, body=dict(action="accept", code=code)))
    guest.goto(host + path)
    click(guest, "Tasks")
    clip = guest.locator('[data-task="draft"] .taskDocCount')
    assert clip.inner_text() == "3"
    guest.locator("#viewOptions").click()
    documents = guest.get_by_label("Filter by documents", exact=True)
    documents.select_option(label="No documents")
    assert clip.is_hidden()
    documents.select_option(label="Has documents")
    guest.locator(".sheetTitle button").click()
    assert clip.is_visible()
    clip.click()
    quick = guest.locator(".linkedDocuments[open]")
    assert quick.locator(".taskDocRow").count() == 3
    assert not guest.locator("#panel").is_visible()
    assert not quick.locator(".taskDocAdd,.taskDocRemove").count()
    assert not [p for _, p in guest_state["seen"] if "/files" in p]
    guest_state["blocked"] = True
    click(guest, "Preview Map")
    guest.locator(".previewMessage").filter(has_text="Unable to open").wait_for()
    assert guest.locator(".previewDownload").is_hidden()
    guest.keyboard.press("Escape")
    guest_state["blocked"] = False
    assert preview(guest, "Map") == "Harbor map"
    assert quick.is_visible() and not guest.locator("#panel").is_visible()
    guest.keyboard.press("Escape")
    assert clip.evaluate("el=>el===document.activeElement")
    click(guest, "Library")
    task_links = guest.get_by_label("Filter by task links", exact=True)
    reads = [p for _, p in guest_state["seen"] if "/files" in p]
    task_links.select_option(label="Not linked to tasks")
    assert guest.get_by_role("button", name="Preview paperclip.txt").is_visible()
    assert not guest.locator(".libraryTask").count()
    task_links.select_option(label="Linked to tasks")
    assert guest.locator(".libraryTask").count() == 3
    assert [p for _, p in guest_state["seen"] if "/files" in p] == reads
    assert preview(guest, "Map") == "Harbor map"
    click(guest, "Options for Notes")
    assert not guest.get_by_role("button", name="Assign to tasks").count()
    guest.keyboard.press("Escape")
    guest.locator(".libraryTask").first.click()
    guest.locator("#panel .taskDocuments").wait_for()
    assert guest.locator(".taskDocAdd,.taskDocRemove").count() == 0
    assert preview(guest, "Map") == "Harbor map"
    people = json.loads(send(dict(path=path + "/permissions", email=owner))["body"])["viewers"]
    page.goto(host + path + "/preview/" + str(people[0]["id"]))
    click(page, "Library")
    assert preview(page, "Map") == "Harbor map"
    print("PASS a viewer, and the owner previewing that viewer's access, can open a listed file")

    pilot = "/projects/building-rudi-projects"
    page.goto(host + pilot)
    click(page, "Library")
    documents = [item for item in baseline(page)["library"]["items"] if "digest" in item]
    page.get_by_role("button", name="Preview " + documents[0]["title"]).click()
    page.locator(".previewText").wait_for()
    page.locator(".previewClose").click()
    for name in ("One", "Two"):
        click(page, "Upload file")
        page.get_by_label("Choose file").set_input_files(dict(name=name + ".txt", mimeType="text/plain", buffer=big))
        page.locator("#panel .saveEdit:enabled").wait_for()
        click(page, "Save file")
        page.locator("#panel").wait_for(state="hidden")
        saved(page)
        page.reload()
        click(page, "Library")
    click(page, "Upload file")
    page.get_by_label("Choose file").set_input_files(dict(name="Three.txt", mimeType="text/plain", buffer=big))
    page.get_by_text("The Library holds up to 2 MiB of files.", exact=False).wait_for()
    assert page.locator("#panel .saveEdit").is_disabled()
    print("PASS an original project opens its files and refuses an upload past its limit")
    assert not errors, errors


with sync_playwright() as play:
    with Popen(["node", "cloudflare/workspace-bridge.mjs"], cwd=root, stdin=PIPE, stdout=PIPE, text=True) as pipe:
        chrome = launch_chrome(play)
        try:
            exercise(chrome, pipe)
        finally:
            chrome.close()
            pipe.stdin.close()
print("Listed files passed.")
