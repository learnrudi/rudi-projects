"""Browser and PostgreSQL checks for owner-managed access on the Cloud host."""
def run_team(info, owner, session, api, control, button, field, details, proof, out):
    ids=info["ids"]
    editor=session("editor",420)
    viewer=session("viewer",390)
    partner=session("partner",320)
    project=control()["document"]
    def read(user,revision):
        return dict(action="team.read",memberId=ids[user],policyRevision=revision)
    def open_policy(name="Alex Hill", page=owner):
        page.locator("#teamTab").click()
        button(page,"Permissions for "+name).click()
        page.locator(".permissionForm").wait_for()
        assert page.locator("#panel").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        return page.locator(".permissionForm")
    def save(label="Save permissions", page=owner):
        with page.expect_response(lambda r:r.request.method=="POST" and
                                  r.request.post_data_json.get("action") in ["team.save","team.revoke"]) as response:
            button(page,label).click()
        assert response.value.status==200,response.value.status
        page.locator("#panel").wait_for(state="hidden")
        page.locator(".teamNotice:not(:empty)").wait_for()
    def fetch_state(page):
        return api(page,{"action":"workspace"})
    def denial(page,request,status=403):
        api(page,request,status)
    def stale(page):
        page.get_by_text("Reload to check",exact=False).wait_for(timeout=11000)
        assert not page.locator("#panel,.discussion,[data-task]").count()
    def reload(page):
        page.reload()
        page.locator("#listTab").wait_for()
    request=dict(id=info["child"],policyRevision=3,via="tasks",action="details")
    change=dict(request,action="task.update",taskRevision=1,changes={"description":"Forbidden"})
    api_url=info["url"].removesuffix("/task-editor")
    def cloud(page, via, status=200):
        result=page.request.get(api_url+"?via="+via)
        assert result.status==status,(via,result.status,status)
        if status==200:
            assert "no-store" in result.headers["cache-control"]
            return result.json()["data"]
    def reject_cloud_write(revision,project_revision):
        from uuid import uuid4
        result=editor.request.post(api_url,headers={"Origin":api_url.split("/workspaces/")[0]},data={
            "via":"tasks","revision":project_revision,"mutationId":str(uuid4()),"policyRevision":revision,
            "operation":{"kind":"taskPatch","taskId":info["child"],"changes":{"description":"Disallowed"}}})
        assert result.status in (403,404),result.status
    initial=fetch_state(editor)
    for tab in ("team","gantt","tasks","overview","deliverables","analytics","library"):
        direct=cloud(editor,tab)
        assert direct["policyRevision"]==3 and direct["items"],tab
        assert "Hidden draft" not in str(direct) and "Restricted.pdf" not in str(direct)
    assert initial["records"]["library"][0]["section"]=="Launch preparation"
    assert "example.org" not in str(initial["records"])
    assert "Restricted.pdf" not in str(initial)
    assert not cloud(partner,"library")["items"]
    proof("Cloud project endpoint uses the same PostgreSQL grants across seven tabs and filters file metadata")
    assert "Child of restricted item" not in str(initial)
    assert "Child of restricted item" not in str(cloud(editor,"tasks"))
    assert "Child of restricted item" in str(fetch_state(owner))
    assert "accessList" not in initial and "Hidden draft" not in str(initial)
    assert len(initial["records"]["deliverables"])==1
    for tab,text in [("deliverables","Launch brief"),("analytics","Weekly progress"),("library","Brief.pdf")]:
        editor.locator("#"+tab+"Tab").click()
        assert text in editor.locator("#records").inner_text()
    if button(editor,"Filters").is_visible():
        button(editor,"Filters").click()
    editor.get_by_label("Filter by folder or section").select_option(label="Launch preparation")
    assert editor.locator(".documentTable tbody tr").count()==1
    assert not editor.locator(".documentTable a,.documentTable select").count()
    details(partner)
    assert not partner.locator(".discussion").count() and not field(partner,"Notes").count()
    assert partner.locator("#teamTab").is_hidden()
    details(viewer)
    assert viewer.locator(".discussion article").count()==1
    assert not button(viewer,"Save changes").count()
    details(editor)
    assert field(editor,"Notes").is_enabled()
    assert not button(editor,"Reassign").count()
    initial_grant=api(owner,read("editor",3))["grant"]
    settings=dict(tabs=initial_grant["tabs"],edit=True,comments="post",handoff="day")
    write=dict(read("editor",3),action="team.save",projectRevision=1,settings=settings)
    for p in [editor,viewer,partner]:
        denial(p,read("editor",3))
        denial(p,write)
        denial(p,dict(read("viewer",3),action="team.revoke",projectRevision=1))
    for target in ["viewer","partner","owner"]:
        denial(owner,dict(write,memberId=ids[target]))
    denial(owner,dict(write,memberId=info["hidden"]))
    denial(owner,dict(write,actorId=ids["owner"]),422)
    denial(owner,dict(write,projectRevision=2),409)
    assert not control("teamAudit")
    proof("four authenticated users, seven views, restricted partner and forged grants denied")
    owner.locator("#teamTab").click()
    owner.screenshot(path=out/"team-list.png",animations="disabled")
    restricted=open_policy("External reviewer")
    assert not restricted.get_by_label("Internal comments").count()
    assert field(restricted,"Team").is_disabled() and field(restricted,"Gantt").is_disabled()
    button(owner,"Hide all").click()
    assert button(owner,"Save permissions").is_disabled()
    button(owner,"Show all").click()
    assert field(restricted,"Team").input_value()=="hidden" and field(restricted,"Gantt").input_value()=="hidden"
    assert field(restricted,"Tasks").input_value()=="view"
    button(owner,"Cancel").click()
    button(owner,"Task access for External reviewer").click()
    field(owner,"Work item").select_option(info["child"])
    button(owner,"Preview as External reviewer").click()
    owner.locator(".assignedLine").wait_for()
    assert not owner.locator(".discussion").count() and not field(owner,"Notes").count()
    assert not button(owner,"Save changes").count()
    owner.keyboard.press("Escape")
    proof("hidden parent blocks child in both routes and the owner preview respects partner restrictions")
    form=open_policy()
    assert button(owner,"Save permissions").is_disabled()
    button(owner,"Hide all").click()
    assert field(form,"Edit task fields").is_disabled() and field(form,"Internal comments").is_disabled()
    assert button(owner,"Save permissions").is_disabled()
    button(owner,"Show all").click()
    assert field(form,"Tasks").input_value()=="view" and field(form,"Edit task fields").is_disabled()
    button(owner,"Cancel").click()
    form=open_policy()
    for name in ["Gantt","Team","Library","Analytics","Deliverables"]:
        field(form,name).select_option("hidden")
    field(form,"Edit task fields").select_option("no")
    field(form,"Internal comments").select_option("none")
    owner.screenshot(path=out/"team-permissions-desktop.png",animations="disabled")
    save()
    assert control()["document"]==project
    denial(owner,write,409)
    denial(editor,change,409)
    stale(editor)
    assert "Internal draft only" not in editor.content()
    reload(editor)
    state=fetch_state(editor)
    assert state["policyRevision"]==4 and state["records"]=={} and not state["plan"]["team"]
    assert "Weekly progress" not in str(state) and "Launch brief" not in str(state)
    assert all(not task["start"] and not task["end"] for task in state["plan"]["tasks"])
    for tab in ["team","gantt","library","analytics","deliverables"]:
        assert editor.locator("#"+tab+"Tab").is_hidden()
    details(editor)
    assert not editor.locator(".discussion").count() and field(editor,"Notes").is_disabled()
    denied=api(editor,dict(request,policyRevision=4))
    assert "comments" not in denied and "Internal draft only" not in str(denied)
    denial(editor,dict(change,policyRevision=4))
    direct=cloud(editor,"tasks&taskId="+info["child"])
    assert direct["policyRevision"]==4 and not direct["messages"] and not direct["files"]
    assert "start" not in direct["items"][0] and not cloud(editor,"library")["items"]
    reject_cloud_write(4,1)
    denial(editor,dict(request,policyRevision=4,via="gantt"))
    proof("owner saved restrictions, affected session cleared, fresh Cloud reads and writes enforce the saved policy")
    owner.reload()
    form=open_policy()
    assert field(form,"Gantt").input_value()=="hidden" and field(form,"Internal comments").input_value()=="none"
    field(form,"Internal comments").select_option("post")
    field(form,"Reassign tasks").select_option("day")
    field(form,"Gantt").select_option("view")
    field(form,"Team").select_option("view")
    save()
    restored=api(owner,read("editor",5))["grant"]
    assert restored["until"] and not restored["edit"]
    reload(editor)
    details(editor)
    assert field(editor,"Notes").is_disabled() and button(editor,"Reassign").count()==1
    editor.locator(".discussion summary").click()
    field(editor,"Add a comment").fill("Team-only note")
    button(editor,"Post comment").click()
    editor.locator("#panel").wait_for(state="hidden")
    assert control()["document"]["messages"][-1]["authorId"]==ids["editor"]
    details(editor)
    button(editor,"Reassign").click()
    field(editor,"With").select_option(ids["viewer"])
    button(editor,"Confirm handoff").click()
    button(editor,"Save changes").click()
    editor.locator("#panel").wait_for(state="hidden")
    assert control()["document"]["tasks"][1]["ownerId"]==ids["viewer"]
    assert "Team-only note" not in str(control()["reviewed"])
    assert "Team-only note" not in str(api(partner,dict(request,policyRevision=5)))
    proof("independent comment and delegated reassignment saved through the Cloud writer with task fields locked")
    owner.set_viewport_size({"width":320,"height":700})
    form=open_policy()
    assert field(form,"Reassign tasks").input_value()=="keep"
    field(form,"Reassign tasks").select_option("none")
    field(form,"Internal comments").select_option("read")
    field(form,"Edit task fields").select_option("yes")
    owner.screenshot(path=out/"team-permissions-phone.png",animations="disabled")
    save()
    reload(editor)
    details(editor)
    assert field(editor,"Notes").is_enabled() and not button(editor,"Reassign").count()
    assert editor.locator(".discussion article").count()==2 and not editor.locator(".discussion textarea").count()
    field(editor,"Notes").fill("Approved edit")
    button(editor,"Save changes").click()
    editor.locator("#panel").wait_for(state="hidden")
    assert control()["document"]["tasks"][1]["description"]=="Approved edit"
    denial(editor,dict(request,policyRevision=6,taskRevision=4,action="task.comment.post",text="Denied"))
    denial(editor,dict(change,policyRevision=6,taskRevision=4,action="task.reassign",changes={},
                       assignment={"fromId":ids["viewer"],"toId":ids["editor"]}))
    denial(editor,dict(change,policyRevision=6,via="gantt",taskRevision=4))
    proof("320px permissions, read-only comments, withdrawn delegation, editable Tasks and view-only Gantt")
    details(editor)
    before=control()
    open_policy()
    button(owner,"Revoke access").click()
    button(owner,"Cancel").click()
    assert len(control("teamAudit"))==3
    open_policy()
    button(owner,"Revoke access").click()
    save("Confirm revoke")
    denial(editor,dict(change,policyRevision=7,taskRevision=4))
    denial(editor,{"action":"workspace"})
    cloud(editor,"tasks",403)
    reject_cloud_write(7,4)
    stale(editor)
    assert control()==before
    form=open_policy()
    assert button(owner,"Restore access").is_disabled()
    field(form,"Tasks").select_option("view")
    save("Restore access")
    reload(editor)
    details(editor)
    assert not button(editor,"Save changes").count() and not editor.locator(".discussion").count()
    history=control("teamAudit")
    assert [x["revision"] for x in history]==list(range(4,9))
    assert all(x["actor_id"]==ids["owner"] and x["member_id"]==ids["editor"] for x in history)
    assert history[-2]["action"]=="project.member.revoke" and len({x["decision_id"] for x in history})==5
    proof("revoke, cancel, explicit limited restoration, audit sequence and no changes to project data")
    active=dict(write,projectRevision=4,policyRevision=8)
    statuses=owner.evaluate("""async requests=>Promise.all(requests.map(async q=>(await fetch(location.pathname,
      {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(q)})).status))""",
      [active,dict(active,settings=dict(settings,comments="none"))])
    assert sorted(statuses)==[200,409],statuses
    assert len(control("teamAudit"))==6 and control()==before
    proof("two owner requests against one revision produce one save, one conflict and one audit entry")
    owner.reload()
    form=open_policy("Maya Park")
    assert field(form,"Tasks").locator('option[value="edit"]').count()==0
    assert not field(form,"Reassign tasks").count()
    field(form,"Internal comments").select_option("none")
    save()
    reload(viewer)
    details(viewer)
    assert not viewer.locator(".discussion").count()
    visible=cloud(viewer,"tasks&taskId="+info["child"])
    assert not visible["messages"] and "Team-only note" not in str(visible)
    assert "Team-only note" not in str(api(viewer,dict(request,policyRevision=10)))
    previous=api(owner,read("editor",10))
    assert control("failTeamHistory")
    failure=owner.request.post(info["url"],data=dict(read("editor",10),action="team.revoke",projectRevision=4),
        headers={"Origin":api_url.split("/workspaces/")[0]})
    assert failure.status in (500,503),failure.status
    assert "proof_failure" not in failure.text()
    assert api(owner,read("editor",10))==previous and control()==before
    assert len(control("teamAudit"))==7
    proof("failed permission history insert rolls back both revision and grant")
    assert control("revoke")
    denial(owner,read("editor",10))
    denial(owner,dict(active,policyRevision=10))
    denial(editor,{"action":"workspace"},401)
    cloud(editor,"tasks",401)
    assert len(control("teamAudit"))==7
    proof("viewer loses comment access on both paths and project grants cannot restore withdrawn workspace membership")
    for page in [owner,partner,viewer,editor]:
        page.close()
