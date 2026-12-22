"""Real browser gestures through the Projects host and isolated Cloud PostgreSQL."""
from datetime import date, timedelta

def run_timeline(info, owner, session, api, control, button, field, details, proof):
    editor=session("editor")
    viewer=session("viewer",390)
    for p in [owner,editor,viewer]:
        p.locator("#ganttTab").click()
        if p==viewer:
            p.locator("#viewOptions").click()
        p.locator("#expandAll").click()
        if p==viewer:
            p.locator(".sheetTitle button").click()
    def bar(p,key="child"):
        return p.locator('[data-task="'+info[key]+'"] .mark')
    def chart(p):
        return field(p,"Timeline range")
    def item():
        return control()["document"]["tasks"][1]
    def drag(p,edge,delta,key="child",cancel=False):
        mark=bar(p,key)
        target=mark.locator('[data-edge="'+edge+'"]') if edge else mark
        target.scroll_into_view_if_needed()
        box=target.bounding_box()
        x,y=box["x"]+box["width"]/2,box["y"]+box["height"]/2
        unit=mark.locator("..").bounding_box()["width"]/28
        p.mouse.move(x,y)
        p.mouse.down()
        p.mouse.move(x+delta*unit,y,steps=6)
        if cancel:p.keyboard.press("Escape")
        p.mouse.up()
    def save(p,edge,delta,status=200,key="child"):
        with p.expect_response(lambda r:r.request.method=="POST" and r.request.post_data_json.get("action")=="task.update") as sent:
            drag(p,edge,delta,key)
        r=sent.value
        assert r.status==status,(r.status,status)
        body=r.request.post_data_json
        assert body["via"]=="gantt" and body["id"]==info[key]
        assert set(body["changes"])==({"start","due"} if not edge else {"start" if edge=="start" else "due"})
        if status==200:p.get_by_text("Dates saved.",exact=True).wait_for()
    assert chart(owner).count()==1,"Cloud Gantt needs timeline controls"
    assert bar(editor).locator(".grip").count()==2
    assert not viewer.locator(".grip").count()
    assert not bar(editor,"empty").is_visible()
    snapshot=control()
    for months in [1,3,6,12,24,36,48,60]:
        chart(owner).select_option(str(months))
        assert owner.locator("#chart").get_attribute("data-range-end")==str(date(2027+months//12,months%12+2,1)-timedelta(days=1))
    owner.screenshot(path="output/playwright/timeline-years.png")
    field(owner,"Timeline scale").select_option("year")
    assert owner.locator("#weeks").get_attribute("aria-label")=="Years"
    field(owner,"Timeline scale").select_option("auto")
    button(owner,"Next period").click()
    assert owner.locator("#chart").get_attribute("data-range-start")=="2032-02-01"
    assert not bar(owner).is_visible()
    button(owner,"Previous period").click()
    chart(owner).select_option("custom")
    field(owner,"Range start").fill("2026-01-01")
    field(owner,"Range finish").fill("2025-12-31")
    button(owner,"Apply range").click()
    assert owner.locator("#chart").get_attribute("data-range-start")=="2027-02-01"
    field(owner,"Range finish").fill("2030-12-31")
    button(owner,"Apply range").click()
    assert owner.locator("#chart").get_attribute("data-range-start")=="2026-01-01"
    field(owner,"Timeline scale").select_option("day")
    assert owner.locator("#chart").evaluate("el=>el.scrollWidth>el.clientWidth")
    owner.locator("#chart").evaluate("el=>el.scrollLeft=1200")
    assert owner.locator(".job .name").first.bounding_box()["x"]>=0
    assert owner.locator("#weeks span").count()<300, "Long daily views should render a bounded set of labels"
    field(owner,"Timeline scale").select_option("auto")
    chart(owner).select_option("fit")
    assert control()==snapshot
    proof("month through five years, navigation, custom range, fit and zoom are view-only")
    viewer.locator("#viewOptions").click()
    for p in [editor,owner,viewer]:chart(p).select_option("1")
    viewer.locator(".sheetTitle button").click()
    editor.screenshot(path="output/playwright/timeline-month.png")
    viewer.screenshot(path="output/playwright/timeline-mobile.png")
    for p in [editor,viewer]:
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
    drag(editor,"",2,cancel=True)
    assert control()==snapshot
    save(editor,"",2)
    assert item()["start"]=="2027-02-10" and item()["due"]=="2027-02-19"
    save(editor,"start",-1)
    save(editor,"end",3)
    assert (item()["start"],item()["due"])==("2027-02-09","2027-02-22")
    assert item()["description"]=="Check the draft."
    assert control()["document"]["revision"]==4
    proof("cancel, move and resize either end commit only changed fields, preserving notes")
    save(owner,"end",1,409)
    assert control()["document"]["revision"]==4
    viewer.reload()
    details(viewer,"gantt")
    assert field(viewer,"Start date").input_value()=="2027-02-09"
    assert field(viewer,"Finish date").input_value()=="2027-02-22"
    assert field(viewer,"Start date").is_disabled()
    forged=dict(id=info["child"],taskRevision=4,policyRevision=3,via="gantt",
                action="task.update",changes={"due":"2032-02-07"})
    api(viewer,forged,403)
    proof("stale drag and direct viewer save rejected, fresh reader sees server dates")
    details(editor,"gantt")
    field(editor,"Finish date").fill("2032-02-07")
    with editor.expect_response(lambda r:r.request.method=="POST" and r.request.post_data_json.get("action")=="task.update") as sent:
        button(editor,"Save changes").click()
    assert sent.value.status==200
    editor.reload()
    editor.locator("#ganttTab").click()
    chart(editor).select_option("fit")
    assert editor.locator("#chart").get_attribute("data-range-end")>="2032-02-07"
    assert item()["due"]=="2032-02-07" and control()["document"]["revision"]==5
    viewer.reload()
    viewer.locator("#ganttTab").click()
    viewer.locator("#viewOptions").click()
    chart(viewer).select_option("fit")
    viewer.locator(".sheetTitle button").click()
    assert viewer.locator("#chart").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    viewer.screenshot(path="output/playwright/timeline-mobile-fit.png")
    proof("a multi-year finish survives a reload and fit includes the final day")
    editor.locator("#expandAll").click()
    editor.screenshot(path="output/playwright/timeline-fit.png")
    chart(editor).select_option("1")
    save(editor,"",1,key="task")
    assert control()["document"]["tasks"][0]["start"]=="2027-02-09"
    assert item()["start"]=="2027-02-09" and item()["due"]=="2032-02-07"
    owner.reload()
    owner.locator("#teamTab").click()
    button(owner,"Permissions for Alex Hill").click()
    field(owner.locator(".permissionForm"),"Gantt").select_option("view")
    button(owner,"Save permissions").click()
    owner.locator(".teamNotice:not(:empty)").wait_for()
    editor.get_by_text("Reload to check",exact=False).wait_for(timeout=11000)
    editor.reload()
    editor.locator("#ganttTab").click()
    assert not editor.locator(".grip,.movable").count()
    for via in ("gantt","tasks"):
        api(editor,dict(forged,via=via,policyRevision=4,taskRevision=6,changes={"due":"2032-03-01"}),403)
    assert control()["document"]["revision"]==6
    assert item()["due"]=="2032-02-07"
    proof("parent move preserves child dates, Gantt downgrade removes handles and blocks date writes")
    # Schedule five full years using the owner's ordinary authenticated writes.
    owner.reload()
    schedules=[
        (info["task"],"Site planning","2027-01-01","2027-10-31"),
        (info["child"],"Feasibility study","2027-02-01","2027-06-30"),
        (info["empty"],"Design and approvals","2027-08-01","2028-09-30"),
        (info["hidden"],"Construction","2028-07-01","2031-12-31")
    ]
    for revision,(key,title,start,finish) in enumerate(schedules,6):
        api(owner,dict(forged,id=key,taskRevision=revision,policyRevision=4,
                       changes={"start":start,"due":finish,"title":title}))
    api(owner,dict(forged,taskRevision=10,policyRevision=4,changes={"start":"2028-02-28","due":"2028-03-01"}))
    owner.reload()
    owner.locator("#ganttTab").click()
    owner.locator("#expandAll").click()
    chart(owner).select_option("custom")
    field(owner,"Range start").fill("2028-02-01")
    field(owner,"Range finish").fill("2028-03-27")
    button(owner,"Apply range").click()
    field(owner,"Timeline scale").select_option("day")
    # Move one day from Feb 28 to Feb 29. The duration must remain three days.
    mark=bar(owner)
    mark.scroll_into_view_if_needed()
    box=mark.bounding_box()
    x,y=box["x"]+box["width"]/2,box["y"]+box["height"]/2
    unit=mark.locator("..").bounding_box()["width"]/56
    with owner.expect_response(lambda r:r.request.method=="POST" and r.request.post_data_json.get("action")=="task.update") as sent:
        owner.mouse.move(x,y)
        owner.mouse.down()
        owner.mouse.move(x+unit,y,steps=4)
        owner.mouse.up()
    assert sent.value.status==200
    owner.get_by_text("Dates saved.",exact=True).wait_for()
    assert (item()["start"],item()["due"])==("2028-02-29","2028-03-02")
    api(owner,dict(forged,taskRevision=12,policyRevision=4,changes={"start":"2027-02-01","due":"2027-06-30"}))
    owner.reload()
    owner.locator("#ganttTab").click()
    owner.locator("#expandAll").click()
    chart(owner).select_option("60")
    assert owner.locator("#chart").get_attribute("data-range-start")=="2027-01-01"
    assert owner.locator("#chart").get_attribute("data-range-end")=="2031-12-31"
    assert owner.locator("#chart").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    final_child=next(t["id"] for t in control()["document"]["tasks"] if t["parentId"]==info["hidden"])
    api(owner,dict(forged,taskRevision=13,policyRevision=4,id=final_child,
                   changes={"title":"Final inspections","start":"2031-07-01","due":"2031-11-30"}))
    owner.reload()
    owner.locator("#ganttTab").click()
    owner.locator("#expandAll").click()
    chart(owner).select_option("60")
    bar(owner,"task").hover()
    owner.screenshot(path="output/playwright/timeline-development.png",animations="disabled")
    proof("five full calendar years and a leap-day move using the authenticated save path")
    for p in [editor,viewer,owner]:p.close()
