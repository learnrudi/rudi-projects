"""Run against Cloud's private temporary PG17 instance and loopback app."""
from pathlib import Path
from subprocess import PIPE, Popen
import sys
import json
from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome

mode = sys.argv[2:]
timeline = mode[-1:]==["--timeline"]
if timeline:mode.pop()
internal = (len(mode)==2 and mode[0]=="--internal") or (len(mode) in (2,3) and mode[0]=="--gateway")
assert internal or mode in ([], ["--team"])
cloud = Path(sys.argv[1]).resolve()
fixture = Popen([cloud / "apps/api/node_modules/.bin/tsx", "scripts/managed-proof.mjs", cloud, *mode],
                text=True, stdin=PIPE, stdout=PIPE)
out = Path("output/playwright")
out.mkdir(parents=True, exist_ok=True)

def control(op="inspect", **options):
    print(json.dumps(dict(op=op, **options)), file=fixture.stdin, flush=True)
    return json.loads(fixture.stdout.readline())

def run(browser, info):
    url = info["url"]
    errors = []
    def session(user, width=1440):
        page = browser.new_page(viewport={"width": width, "height": 840})
        page.set_default_timeout(5000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        if user:
            page.context.add_cookies([dict(name="rudi_session", value=info["sessions"][user],
                                           url=url.split("/workspaces/")[0]+"/", httpOnly=True, sameSite="Strict")])
        if not user and info.get("gateway"):
            response = page.request.get(url,max_redirects=0)
            assert response.status==303 and response.headers["location"].startswith("/signin?returnTo=")
            return page
        response = page.goto(url)
        refused=internal and user=="partner"
        assert response.status == (403 if refused else 200 if user else 401), response.status
        assert "no-store" in response.headers["cache-control"]
        if user and not refused:
            page.locator("[data-task]").first.wait_for(state="attached")
        return page
    session(None).close()
    owner = session("owner")
    assert control()["document"]["revision"] == 1
    assert owner.request.get(url.replace(info["project"],info["hidden"])).status==404
    print("PASS authenticated workspace + PG read", flush=True)
    def button(p, text):
        return p.get_by_role("button", name=text, exact=True)
    def field(p, text):
        return p.get_by_label(text, exact=True)
    def row(p, key="child"):
        return p.locator('[data-task="'+info[key]+'"]')
    def details(p, tab="list", key="child"):
        p.locator("#"+tab+"Tab").click()
        if key=="child" and not row(p).is_visible():
            if p.locator("#viewOptions").is_visible():
                p.locator("#viewOptions").click()
            p.locator("#expandAll").click()
            if p.locator(".scheduleSheet").is_visible():
                p.locator(".sheetTitle button").click()
        row(p, key).locator(".name").click()
        p.locator(".assignedLine").wait_for()
        assert p.locator("#panel").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    def closed(p):
        p.locator("#panel").wait_for(state="hidden")
        assert "Reload to check" not in p.locator("body").inner_text()
    def submit(p, label="Save changes"):
        with p.expect_response(lambda r: r.request.method=="POST") as response:
            button(p,label).click()
        assert response.value.status == 200, response.value.status
        closed(p)
    def api(p, data, status=200, origin=None):
        response=p.request.post(url, data=data, headers={"Origin":origin or url.split("/workspaces/")[0]})
        assert response.status == status, (data["action"],response.status,status)
        assert "no-store" in response.headers["cache-control"]
        return response.json()
    ids=info["ids"]
    request=dict(id=info["child"],policyRevision=3,via="tasks")
    def change(revision, **patch):
        return dict(request,taskRevision=revision,action="task.update",changes={"description":"Denied"}) | patch
    def transfer(p, who):
        button(p,"Reassign").click()
        field(p,"With").select_option(ids[who])
        button(p,"Confirm handoff").click()
    def changed(snapshot):
        return snapshot["document"]["tasks"][1]
    def unchanged(snapshot):
        assert control()==snapshot, "Unexpected document, receipt or audit write"
    def proof(step):
        assert not errors, errors
        print("PASS "+step,flush=True)
    if timeline:
        from timeline_permissions import run_timeline
        return run_timeline(info, owner, session, api, control, button, field, details, proof)
    if internal:
        from internal_permissions import run_internal
        return run_internal(info, owner, session, api, control, button, field, details, proof)
    if mode:
        from team_permissions import run_team
        return run_team(info, owner, session, api, control, button, field, details, proof, out)
    owner.locator("#teamTab").click()
    button(owner,"Task access for External reviewer").click()
    field(owner,"Work item").select_option(info["child"])
    button(owner,"Preview as External reviewer").click()
    owner.locator(".assignedLine").wait_for()
    assert not owner.locator(".discussion").count() and not field(owner,"Notes").count()
    assert not button(owner,"Save changes").count()
    button(owner,"Close details").click()
    details(owner,"gantt")
    assert button(owner,"Reassign").count()
    owner.locator(".discussion summary").click()
    owner.screenshot(path=out/"managed-gantt-1440.png",animations="disabled")
    assert owner.locator("#panel").evaluate("el=>el.offsetWidth===360")
    owner.keyboard.press("Escape")
    closed(owner)
    # The dialog becomes hidden before its close event restores the row.
    expect(row(owner)).to_be_focused()
    proof("owner access, restricted preview, desktop sidebar and focus restoration")
    details(owner,"list","empty")
    assert not field(owner,"Start date").input_value()
    assert not field(owner,"Finish date").input_value()
    button(owner,"Close details").click()
    closed(owner)

    viewer=session("viewer",420)
    details(viewer)
    assert viewer.locator(".discussion article").count()==1
    assert not viewer.locator(".discussion textarea").count()
    assert not button(viewer,"Save changes").count()
    partner=session("partner",320)
    details(partner)
    assert not partner.locator(".discussion,#panel textarea").count()
    partner.screenshot(path=out/"managed-partner-320.png",animations="disabled")
    assert partner.locator("#ganttTab").is_hidden() and partner.locator("#teamTab").is_hidden()
    response=api(partner,dict(request,action="details"))
    assert set(response["fields"])=={"title","state"}
    assert not any(k in response for k in ["comments","task.comment.read","task.comment.post"])
    for body in [response,api(partner,{"action":"workspace"}),control()["reviewed"]]:
        assert all(t not in json.dumps(body) for t in ["Internal draft only","Check the draft.","Restricted item","authorName"])
    api(partner,dict(request,action="details",id=info["hidden"]),403)
    api(partner,dict(request,action="details",via="gantt"),403)
    api(viewer,dict(request,action="details",previewAs=ids["owner"]),403)
    api(viewer,dict(request,action="access",memberId=ids["owner"]),403)
    api(viewer,dict(request,action="task.comment.post",taskRevision=1,text="No"),403)
    api(partner,change(1),403)
    api(owner,change(1,actorId=ids["editor"]),422)
    api(owner,change(1,previewAs=ids["partner"]),422)
    api(owner,change(1,changes={"ownerId":ids["editor"]}),422)
    api(owner,change(1),403,"https://untrusted.invalid")
    assert control()["receiptCount"]==0
    proof("viewer, partner, restricted task, private response, direct requests and origin checks")

    editor=session("editor",420)
    assert control("limitGantt",level="view")
    details(editor,"gantt")
    assert field(editor,"Notes").is_disabled() and not button(editor,"Save changes").count()
    api(editor,change(1,via="gantt"),403)
    button(editor,"Close details").click()
    closed(editor)
    assert control("limitGantt",level="edit")
    details(editor,"list")
    assert not button(editor,"Reassign").count()
    field(editor,"Notes").fill("Verified notes")
    field(editor,"Status").select_option("In progress")
    field(editor,"Finish date").fill("2027-02-18")
    submit(editor)
    saved=control()
    target=changed(saved)
    assert target["ownerId"]==ids["owner"] and target["state"]=="in_progress"
    assert target["result"]=="Keep this result" and target["description"]=="Verified notes"
    assert target["due"]=="2027-02-18" and target["parentId"]==info["task"]
    assert saved["receiptCount"]==1 and saved["document"]["revision"]==2
    assert saved["audit"][0]["principal_id"]==ids["editor"]
    assert saved["audit"][0]["metadata"]["decisions"][0]["action"]=="task.update"
    editor.reload()
    details(editor,"gantt")
    assert field(editor,"Notes").input_value()=="Verified notes"
    assert field(editor,"Status").input_value()=="In progress"
    editor.locator(".discussion summary").click()
    field(editor,"Add a comment").fill("<b>Private follow-up</b>")
    submit(editor,"Post comment")
    posted=control()
    assert changed(posted)==target
    msg=posted["document"]["messages"][-1]
    assert msg["authorId"]==ids["editor"] and msg["authorName"]=="Alex Hill" and msg["clientVisible"] is False
    assert msg["taskId"]==info["child"] and msg["body"]=="<b>Private follow-up</b>"
    assert posted["reviewed"]["messages"]==[]
    editor.reload()
    details(editor)
    editor.locator(".discussion summary").click()
    assert not editor.locator(".discussion b").count()
    assert editor.locator(".discussion article").count()==2
    editor.screenshot(path=out/"managed-tasks-420.png",animations="disabled")
    proof("Tasks edit, Gantt post, server attribution, preserved fields, reload, reviewed exclusion")

    move=dict(action="task.reassign",assignment={"fromId":ids["owner"],"toId":ids["viewer"]})
    api(editor,change(3,**move),403)
    api(editor,change(2),409)
    api(editor,change(3,policyRevision=2),409)
    api(editor,change(3,changes={"start":"2027-02-21"}),422)
    assert control("policy",patch={"scope":{"tenantId":ids["editor"]}})
    api(editor,dict(request,action="details"),403)
    api(editor,change(3),403)
    assert control("restoreScope")
    assert control("policy",grant=True,expired=True)
    api(editor,change(3,**move),403)
    assert control("policy",grant=True,patch={"writable":["state"]})
    api(editor,change(3,**move),403)
    assert control("policy",grant=True,patch={"writable":["title","description","start","due","state"]})
    editor.reload()
    details(editor,"gantt")
    transfer(editor,"viewer")
    field(editor,"Notes").fill("Must roll back")
    assert control("policy",grant=False)
    button(editor,"Save changes").click()
    editor.get_by_text("Reload to check",exact=False).wait_for()
    assert "Private follow-up" not in editor.content()
    unchanged(posted)
    proof("expired or withdrawn delegation, stale revisions and mixed edits leave no partial writes")

    assert control("policy",grant=True)
    assert control("policy",actor="viewer",patch={"visible":False})
    api(editor,change(3,**move),403)
    unchanged(posted)
    assert control("policy",actor="viewer",patch={"visible":True})
    editor.reload()
    details(editor,"gantt")
    transfer(editor,"viewer")
    field(editor,"Notes").fill("Approved transfer")
    submit(editor)
    moved=control()
    assert changed(moved)["ownerId"]==ids["viewer"] and changed(moved)["description"]=="Approved transfer"
    assert moved["document"]["revision"]==4 and moved["receiptCount"]==3
    assert sorted(e["metadata"]["decisions"][0]["action"] for e in moved["audit"])==["task.comment.post","task.reassign","task.update"]
    viewer.reload()
    details(viewer)
    assert "Maya Park" in viewer.locator(".assignedLine").inner_text()
    proof("delegated Gantt handoff + field edit, per-action audits, second session sees saved owner")

    assert control("policy",patch={"actions":["resource.read","task.comment.read","task.comment.post"]})
    editor.reload()
    details(editor)
    assert field(editor,"Notes").is_disabled() and not button(editor,"Save changes").count()
    editor.locator(".discussion summary").click()
    field(editor,"Add a comment").fill("Only a comment")
    submit(editor,"Post comment")
    before=control()
    assert changed(before)==changed(moved)
    assert before["document"]["revision"]==5
    assert before["reviewed"]==moved["reviewed"]
    assert control("policy",patch={"actions":["resource.read","task.update"]})
    editor.reload()
    details(editor)
    assert not editor.locator(".discussion").count() and field(editor,"Notes").is_enabled()
    api(editor,dict(request,action="task.comment.post",text="Denied",taskRevision=5),403)
    assert control("revoke")
    field(editor,"Notes").fill("Revoked")
    button(editor,"Save changes").click()
    editor.get_by_text("Reload to check",exact=False).wait_for()
    assert "Approved transfer" not in editor.content()
    unchanged(before)
    proof("independent comment and update grants + membership revoked while open")
    # Two independent HTTP writes race for one project revision. Neither may
    # silently overwrite the other or add a duplicate receipt.
    status=owner.evaluate("""async operations=>Promise.all(operations.map(async body=>{
      const r=await fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      return r.status;
    }))""",[change(5,changes={"description":note}) for note in ["First draft","Second draft"]])
    assert sorted(status)==[200,409],status
    winner=control()
    assert changed(winner)["description"]==["First draft","Second draft"][status.index(200)]
    assert winner["receiptCount"]==5 and len(winner["audit"])==5 and winner["document"]["revision"]==6
    assert winner["reviewed"]==before["reviewed"]
    proof("concurrent saves produce exactly one committed change and one conflict")
    for p in [owner,editor,viewer,partner]:
        p.close()

try:
    data = fixture.stdout.readline()
    if not data:
        raise RuntimeError("Local Cloud proof failed to start")
    with sync_playwright() as pw:
        chrome = launch_chrome(pw)
        run(chrome, json.loads(data))
        chrome.close()
finally:
    fixture.stdin.close()
    assert fixture.wait(timeout=15) == 0
