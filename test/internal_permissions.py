"""Acceptance checks for the packaged, internal-only Cloud host in a disposable DB."""
from uuid import uuid4

def run_internal(info, owner, session, api, control, button, field, details, proof):
    ids=info["ids"]
    url=info["url"].removesuffix("/task-editor")
    origin={"Origin":url.split("/workspaces/")[0]}
    editor=session("editor",420)
    viewer=session("viewer",390)
    partner=session("partner",320)
    workspace={"action":"workspace"}
    body=dict(id=info["child"],via="tasks",action="details",policyRevision=3)
    patch=dict(body,action="task.update",changes={"description":"Internal acceptance"},taskRevision=1)
    def direct(page,status=200):
        r=page.request.get(url+"?via=tasks&taskId="+info["child"])
        assert r.status==status,(r.status,status)
        assert "no-store" in r.headers["cache-control"]
        return r.json()
    def direct_write(page,revision):
        r=page.request.post(url,headers=origin,data=dict(via="tasks",revision=2,
            mutationId=str(uuid4()),policyRevision=revision,
            operation=dict(kind="taskPatch",taskId=info["child"],changes={"description":"Denied"})))
        assert r.status in (403,404),r.status
    def save(label):
        with owner.expect_response(lambda r:r.request.method=="POST" and
                r.request.post_data_json.get("action") in ("team.revoke","team.save")) as response:
            button(owner,label).click()
        assert response.value.status==200,response.value.status
        owner.locator("#panel").wait_for(state="hidden")
        owner.locator(".teamNotice:not(:empty)").wait_for()
    if info.get("gateway"):
        landing=owner.request.get(url.split("/projects/")[0],max_redirects=0)
        assert landing.status==303 and landing.headers["location"]==info["url"].split(origin["Origin"])[1]
        assert partner.request.get(url.split("/projects/")[0],max_redirects=0).status==403
        for path in (url+"/views",url+"/shares",url.rsplit("/",1)[0],url.replace(info["project"],info["hidden"])):
            assert owner.request.post(path,headers=origin,data=workspace).status==405
        proof("workspace landing checks access before redirect, sign-in recovery and unrelated writes stay gated")
    state=api(owner,workspace)
    assert len(state["accessList"])==3 and ids["partner"] not in str(state)
    assert "External reviewer" not in str(state)
    assert "Launch checklist" not in partner.content()
    api(partner,workspace,403)
    api(partner,patch,403)
    direct(partner,403)
    api(owner,dict(action="team.read",memberId=ids["partner"],policyRevision=3),403)
    api(editor,dict(workspace,actorId=ids["owner"]),422)
    api(viewer,patch,403)
    api(editor,patch,403,"https://invalid.example")
    assert control()["document"]["revision"]==1
    proof("packaged editor rejects non-internal member, unapproved grants, forged identity and cross-origin save")
    if not info.get("gateway"):
        for page in (owner, editor, viewer):
            nav = page.locator("#workspaceTabs").bounding_box()
            for key in ("overview","team","gantt","list","deliverables","analytics","library"):
                page.locator("#"+key+"Tab").click()
                assert page.locator("#workspaceTabs").bounding_box()==nav
                pane=page.locator(".screen:visible,#schedule:visible")
                assert abs(pane.bounding_box()["x"]-nav["x"])<=1
                assert pane.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                if key not in ("gantt","list"):
                    assert pane.locator(".viewHeading h2").is_visible()
                if key=="analytics":
                    assert pane.locator(".taskPie").is_visible()
                    assert pane.locator(".chartKey .keyLine").count()==4
                assert not pane.locator(".viewActions button,#addTask,#addSection").count()
        proof("connected desktop and mobile layouts share the controls and preserve host permissions")
    details(editor)
    field(editor,"Notes").fill("Internal acceptance")
    with editor.expect_response(lambda r:r.request.method=="POST" and r.request.post_data_json.get("action")=="task.update") as sent:
        button(editor,"Save changes").click()
    assert sent.value.status==200
    details(viewer)
    assert field(viewer,"Notes").input_value()=="Internal acceptance"
    assert field(viewer,"Notes").is_disabled()
    assert "Internal acceptance" in str(direct(owner))
    assert control()["document"]["revision"]==2
    proof("editor's saved Notes survive fresh viewer and owner reads through the compiled Cloud writer")
    owner.locator("#teamTab").click()
    button(owner,"Permissions for Alex Hill").click()
    form=owner.locator(".permissionForm")
    field(form,"Edit task fields").select_option("no")
    field(form,"Internal comments").select_option("none")
    save("Save permissions")
    editor.get_by_text("Reload to check",exact=False).wait_for(timeout=11000)
    assert "Internal draft only" not in editor.content()
    editor.reload()
    details(editor)
    assert field(editor,"Notes").is_disabled() and not editor.locator(".discussion").count()
    assert "comments" not in api(editor,dict(body,policyRevision=4))
    assert "Internal draft only" not in str(direct(editor))
    api(editor,dict(patch,taskRevision=2,policyRevision=4),403)
    direct_write(editor,4)
    assert len(control("teamAudit"))==1 and control()["document"]["revision"]==2
    proof("owner change persists and invalidates the editor, both Cloud paths block edits and hide comments")
    button(owner,"Permissions for Alex Hill").click()
    button(owner,"Revoke access").click()
    save("Confirm revoke")
    assert editor.request.get(info["url"]).status==403
    api(editor,workspace,403)
    direct(editor,403)
    assert len(control("teamAudit"))==2 and control()["document"]["revision"]==2
    assert api(viewer,workspace)["policyRevision"]==5
    assert control("revoke")
    if info.get("gateway"):
        assert editor.request.get(info["url"],max_redirects=0).status==303
        audit=control("decisions")
        assert audit["total"]==audit["unique_ids"] and audit["allowed"] and audit["denied"],audit
        assert not audit["outside"] and not audit["missing"],audit
        proof("durable decisions cover both paths, including denials and both Team history references")
    else:
        assert editor.request.get(info["url"]).status==401
    proof("revoked users lose the page and both data paths, viewer retains read access and audit history remains")
    owner.locator("#listTab").click()
    owner.locator("#expandAll").click()
    child='[data-task="'+info["child"]+'"]'
    owner.locator(child+" .assigneeLabel").click()
    picker=owner.get_by_role("dialog",name="Assign work")
    button(picker,"Maya Park").wait_for()
    assert not button(picker,"Alex Hill").count()
    button(picker,"Maya Park").click()
    with owner.expect_response(lambda r:r.request.method=="POST" and
                               r.request.post_data_json.get("action")=="task.reassign") as response:
        button(picker,"Confirm handoff").click()
    assert response.value.status==200
    picker.wait_for(state="hidden")
    assert control()["document"]["tasks"][1]["ownerId"]==ids["viewer"]
    viewer.reload()
    viewer.locator("#ganttTab").click()
    if viewer.locator("#viewOptions").is_visible():
        viewer.locator("#viewOptions").click()
    viewer.locator("#expandAll").click()
    if viewer.locator(".scheduleSheet").is_visible():
        viewer.locator(".sheetTitle button").click()
    assert viewer.locator(child+" .assigneeLabel").is_disabled()
    assert viewer.locator(child+" .assigneeLabel").inner_text()=="Maya Park"
    proof("inline assignment persisted to PostgreSQL, revoked member absent and fresh viewer cannot edit")
    for page in [editor,viewer,partner,owner]:
        page.close()
