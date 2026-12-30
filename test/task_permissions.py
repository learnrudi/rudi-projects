"""Local Chrome exercise. Pass the Connectors Cloud checkout as the only argument."""
import json
import sys
from pathlib import Path
from subprocess import PIPE, Popen, check_output
from playwright.sync_api import sync_playwright

from browser import launch_chrome

cloud = Path(sys.argv[1]).resolve()
fixture = Popen([cloud / "apps/api/node_modules/.bin/tsx", "scripts/permission-fixture.mjs", cloud],
                text=True, stdin=PIPE, stdout=PIPE)
out = Path("output/playwright")
out.mkdir(parents=True, exist_ok=True)
html = check_output(["node","--input-type=module","-e",
    "import {page} from './src/shell.mjs';console.log(page({connected:true}))"],text=True)
assert "Private review copy" not in html and "localStorage" not in html

def call(**args):
    print(json.dumps(args),file=fixture.stdin,flush=True)
    return json.loads(fixture.stdout.readline())

def button(page,name):
    return page.get_by_role("button",name=name,exact=True)

def open_task(page,tab):
    page.locator("#"+tab+"Tab").click()
    page.locator("[data-task=issue] .name").click()
    page.locator(".assignedLine").wait_for()
    assert page.locator("#panel").evaluate("(el)=>el.scrollWidth<=el.clientWidth+1")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")

def checks(page, read, post, move):
    assert bool(page.locator(".discussion").count()) == read
    assert bool(page.locator(".discussion textarea").count()) == post
    assert bool(button(page,"Reassign").count()) == move
    if not read:
        assert "Private review copy" not in page.content() and "Internal comments" not in page.locator("#panel").inner_text()
    else:
        assert "Private review copy" in page.locator(".discussion").text_content()
        assert page.locator(".discussion time").count() >= 1

def transfer(page):
    button(page,"Reassign").click()
    page.get_by_label("Replace",exact=True).select_option("viewer")
    page.get_by_label("With",exact=True).select_option("designated")
    button(page,"Confirm handoff").click()

def run(browser):
    errors=[]
    requests=[]
    def action(q):
        requests.append(q)
        return call(request=q)
    def show(actor="owner",tab="list",width=1440,**facts):
        call(reset={"actor":actor,**facts})
        p=browser.new_page(viewport={"width":width,"height":800})
        p.set_default_timeout(2400)
        p.on("pageerror",lambda err:errors.append(str(err)))
        p.expose_function("rudiTaskHost",action)
        p.set_content(html)
        try:
            if tab:open_task(p,tab)
        except Exception:
            print(errors,p.locator("body").inner_text()[-500:])
            raise
        return p
    # An initial resize can precede the host's response on a slow connection.
    pending=browser.new_page(viewport={"width":390,"height":800})
    pending.on("pageerror",lambda err:errors.append(str(err)))
    pending.evaluate("() => { window.rudiTaskHost = () => new Promise(() => {}) }")
    pending.set_content(html,wait_until="commit",timeout=4000)
    pending.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
    pending.close()
    assert not errors,errors
    print("PASS pending host can resize before receiving any schedule dates")
    for tab in ("list","gantt"):
        p=show(tab=None,width=390,supervised=["agent"])
        p.locator("#"+tab+"Tab").click()
        assert not p.locator(".roleLabel").count()
        assert not p.get_by_label("Filter by role").count()
        p.locator("[data-task=issue] .assigneeLabel").click()
        popup=p.get_by_role("dialog",name="Assign work")
        popup.locator(".pickerChoices").wait_for()
        assert popup.get_by_label("Replace").input_value()=="viewer"
        assert button(popup,"Research assistant").is_visible()
        assert not button(popup,"Design assistant").count()
        button(popup,"Research assistant").click()
        assert call(inspect=True)["revision"]==8
        button(popup,"Confirm handoff").click()
        popup.wait_for(state="hidden")
        assert call(inspect=True)["owners"]==["agent","editor"]
        assert requests[-1]["via"]==("gantt" if tab=="gantt" else "tasks")
        assert requests[-1]["changes"]=={}
        p.close()
    print("PASS inline assignment picker uses supervised targets and preserves other assignees")
    for width in (1440,420,320):
        for tab in ("list","gantt"):
            p=show(tab=tab,width=width)
            checks(p,True,True,True)
            p.locator(".discussion summary").click()
            p.screenshot(path=out/f"details-{tab}-{width}.png")
            button(p,"Reassign").click()
            assert "Research assistant" not in p.get_by_label("With",exact=True).inner_text()
            assert p.locator("#panel").evaluate("(el)=>el.scrollWidth<=el.clientWidth+1")
            button(p,"Cancel handoff").click()
            assert call(inspect=True)["revision"]==8
            transfer(p)
            button(p,"Undo handoff").click()
            transfer(p)
            p.get_by_label("Notes",exact=True).fill("Updated in one operation.")
            button(p,"Save changes").click()
            p.locator("#panel").wait_for(state="hidden")
            actual=call(inspect=True)
            assert actual["owners"]==["designated","editor"] and actual["revision"]==9
            assert actual["fields"]["description"]=="Updated in one operation."
            assert actual["history"]==[{"event":"created"},{"event":"task.reassign","actor":"owner",
                "assignment":{"fromId":"viewer","toId":"designated"}}]
            assert actual["fields"]["state"]=="Planned" and len(actual["comments"])==1
            assert requests[-1]["via"]==("tasks" if tab=="list" else "gantt")
            p.close()
    print("PASS both task entry points at 1440/420/320, confirmation, cancellation, mixed save and co-assignees")
    for actor,rights in [("viewer",(True,False,False)),("editor",(True,True,False)),("designated",(True,True,True)),
                         ("guest",(False,False,False)),("partner",(False,False,False))]:
        p=show(actor,width=420)
        checks(p,*rights)
        assert p.locator("#projectAccess").is_hidden()
        if actor=="editor":
            p.get_by_label("Notes",exact=True).fill("Ordinary change")
            button(p,"Save changes").click()
            p.locator("#panel").wait_for(state="hidden")
            assert requests[-1]["action"]=="task.update" and "assignment" not in requests[-1]
            assert call(inspect=True)["owners"]==["viewer","editor"]
            open_task(p,"gantt")
            p.locator(".discussion summary").click()
            p.get_by_label("Add a comment").fill("<b>Plain text</b>")
            button(p,"Post comment").click()
            p.locator("#panel").wait_for(state="hidden")
            open_task(p,"list")
            assert p.locator(".discussion article").count()==2
            assert p.locator(".discussion b").count()==0
            assert call(inspect=True)["comments"][-1]["author"]=="Alex Hill"
            assert call(inspect=True)["fields"]["description"]=="Ordinary change"
        p.close()
    print("PASS viewer, editor, designated editor, guest, restricted partner, agent, separate post and task.update")
    for actor in ("pending","revoked","agent"):
        p=show(actor,tab=None)
        p.get_by_text("Reload to check",exact=False).wait_for()
        assert not p.locator(".discussion").count()
        if actor=="agent":
            # A scoped worker read is possible, but the contract grants no browser tabs.
            result=call(request={"action":"details","id":"issue","via":"tasks","policyRevision":3})
            assert not result["targets"] and "comments" not in result
            assert not any(k.startswith("task.comment") for k in result)
        p.close()
    p=show(tab=None,width=320)
    p.locator("#teamTab").click()
    button(p,"Task access for Jordan Li").click()
    assert p.locator(".accessSummary strong").all_text_contents()==["Allowed"]*3
    p.screenshot(path=out/"access-320.png")
    button(p,"Preview as Jordan Li").click()
    p.locator(".assignedLine").wait_for()
    checks(p,True,False,False)
    assert not button(p,"Save changes").count()
    button(p,"Back to access").click()
    p.get_by_label("Team member", exact=True).select_option("partner")
    button(p,"Preview as Partner").click()
    p.locator(".assignedLine").wait_for()
    checks(p,False,False,False)
    p.close()
    p=show(tab="gantt",gantt="view")
    checks(p,True,False,False)
    p.close()
    p=show(tab=None,deny="task.comment.read")
    p.locator("#projectAccess").click()
    button(p,"Preview as Maya Park").click()
    p.locator(".assignedLine").wait_for()
    checks(p,False,False,False)
    p.close()
    print("PASS pending, revoked, route limits, Team and project access, preview intersection")
    for facts in [{"revoked":"designated"},{"revision":9},{"policy":4},{"withdrawn":True},{"inactive":"designated"},
                  {"locked":"description"},{"deny":"task.reassign"}]:
        p=show("designated",tab="gantt")
        p.get_by_label("Notes",exact=True).fill("Do not write.")
        transfer(p)
        call(change=facts)
        before=call(inspect=True)
        button(p,"Save changes").click()
        p.get_by_text("Reload to check",exact=False).wait_for()
        assert call(inspect=True)==before and "Private review copy" not in p.content()
        p.close()
    p=show("editor")
    p.locator(".discussion summary").click()
    p.get_by_label("Add a comment").fill("Not authorized now")
    call(change={"deny":"task.comment.post"})
    button(p,"Post comment").click()
    p.get_by_text("Reload to check",exact=False).wait_for()
    assert len(call(inspect=True)["comments"])==1
    p.close()
    print("PASS stale task and policy, denied mixed fields, revoked editor, inactive target, denied post, no partial writes")
    for actor in ("owner","designated"):
        for supervised in ([],["agent"],["second"],["agent","second"]):
            p=show(actor,owners=["agent"],supervised=supervised)
            checks(p,True,True,"agent" in supervised)
            if "agent" in supervised:
                button(p,"Reassign").click()
                assert ("Design assistant" in p.get_by_label("With",exact=True).inner_text())==("second" in supervised)
                if "second" in supervised:
                    p.get_by_label("With",exact=True).select_option("second")
                    button(p,"Confirm handoff").click()
                    button(p,"Save changes").click()
                    p.locator("#panel").wait_for(state="hidden")
                    assert call(inspect=True)["owners"]==["second"]
            p.close()
    p=show()
    p.evaluate("dispatchEvent(new Event('rudi-task-invalidated'))")
    assert "Private review copy" not in p.content()
    p.close()
    assert not errors,errors
    print("PASS supervision for both agents even for owners, access invalidation and no browser errors")

try:
    with sync_playwright() as pw:
        browser=launch_chrome(pw)
        run(browser)
        browser.close()
finally:
    fixture.stdin.close()
    fixture.wait(timeout=5)
