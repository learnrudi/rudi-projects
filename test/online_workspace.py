"""Chrome exercises the real paired origins. Route every request to an isolated local Worker."""
import json
import sys
from pathlib import Path
from subprocess import Popen, PIPE, run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome
from demo_assets import demo_script
from portfolio_controls import choose_type, open_gantt, view_sheet
from tablet_header import check_tablet_header

root=Path(__file__).resolve().parents[1]
demo="https://rudi-projects-demo.pages.dev"
branded_demo="https://demo.workspace.learnrudi.com"
host="https://rudi-projects.learnrudi.com"
alias="https://workspace.learnrudi.com"
private="https://rudi.learnrudi.com"
entry=private+"/workspace"
def exercise(browser,pipe,folder):
    issues=[]
    def session(email, touch=False):
        ctx=browser.new_context(viewport={"width":390,"height":820},service_workers="block",has_touch=touch,is_mobile=touch)
        ctx.set_offline(True)
        ctx.set_default_timeout(7000)
        def handle(route):
            req=route.request
            if demo_script(route,demo,folder) or demo_script(route,branded_demo,folder.parent/"branded"):
                return
            if req.url.split("?")[0] in (demo+"/",branded_demo+"/",demo+"/workspace",branded_demo+"/workspace") and req.method=="GET":
                site_files=folder if req.url.startswith(demo+"/") else folder.parent/"branded"
                headers=dict(row.strip().split(": ",1) for row in (site_files/"_headers").read_text().split("\n/",1)[0].splitlines()[1:])
                asset="workspace.html" if urlsplit(req.url).path=="/workspace" else "index.html"
                return route.fulfill(path=site_files/asset,headers=headers,content_type="text/html; charset=utf-8")
            if req.url==host+"/cdn-cgi/access/logout" and req.method=="GET":
                return route.fulfill(status=200,content_type="text/html",body="Simulated Access logout")
            if not req.url.startswith((alias+"/",private+"/",host+"/workspace",host+"/projects/",host+"/shared/")):
                issues.append("Unexpected network request")
                return route.abort()
            url=urlsplit(req.url)
            path=url.path+("?"+url.query if url.query else "")
            site=url.scheme+"://"+url.netloc
            info=dict(path=path,email=email,site=site,origin=req.headers.get("origin"))
            if req.method=="POST":
                # Safari can send Origin: null under the document's no-referrer policy.
                # Require the site origin but never disclose a plan or invitation path.
                if info["origin"]!=site or req.header_value("referer")!=site+"/":
                    issues.append("Unexpected workspace POST origin or referrer")
                info["body"]=req.post_data_json
            print(json.dumps(info),file=pipe.stdin,flush=True)
            res=json.loads(pipe.stdout.readline())
            route.fulfill(**res)
        ctx.route("**/*",handle)
        ctx.on("page",lambda page: page.on("pageerror",lambda err:issues.append(str(err))))
        return ctx
    def click(p,text):
        p.get_by_role("button",name=text,exact=True).click()
    def screenshot(p,name):
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"), name
        if len(sys.argv)>1:
            target=Path(sys.argv[1])
            target.mkdir(parents=True,exist_ok=True)
            p.screenshot(path=target/(name+".png"))
    def check_guest(people):
        people.get_by_role("heading",name="Share project").wait_for()
        email=people.get_by_label("Email address")
        email.fill("guest@client.example")
        overview=people.get_by_role("checkbox",name="Overview")
        tasks=people.get_by_role("checkbox",name="Tasks")
        assert overview.is_checked() and not tasks.is_checked()
        assert people.get_by_label("Permission").input_value()=="viewer"
        overview.uncheck()
        click(people,"Create link")
        people.get_by_text("Choose at least one tab",exact=False).wait_for()
        tasks.check()
        assert people.locator("#message").inner_text()==""
        for width in [320,390,1280]:
            people.set_viewport_size({"width":width,"height":850})
            screenshot(people,"share-project-"+str(width))
        click(people,"Create link")
        people.get_by_text("No email was sent.",exact=False).wait_for()
        url=people.get_by_label("Invitation link").input_value()
        assert url.startswith(host+"/shared/join/")
        screenshot(people,"share-link")
        wrong=session("other@client.example").new_page()
        wrong.goto(url)
        click(wrong,"Accept invitation")
        wrong.get_by_text("This account does not have access",exact=False).wait_for()
        wrong.context.close()
        guest=session("guest@client.example",touch=True).new_page()
        guest.goto(url)
        guest.get_by_role("heading",name="Open your shared initiative").wait_for()
        assert not guest.locator('a[href^="/workspace"]').count()
        screenshot(guest,"guest-join")
        click(guest,"Accept invitation")
        guest.locator("#listTab").wait_for()
        assert guest.url.startswith(host+"/shared/plans/")
        assert guest.locator("#workspaceTabs button:visible").all_text_contents()==["Tasks"]
        assert not guest.locator("#onlineAction").count()
        assert guest.locator("#projectSettings").is_disabled()
        assert guest.locator("#addTask").is_hidden() or guest.locator("#addTask").is_disabled()
        screenshot(guest,"guest-tasks")
        people.set_viewport_size({"width":390,"height":820})
        people.reload()
        assert people.get_by_label("Project link").input_value()==guest.url
        people.once("dialog",lambda d:d.accept())
        click(people,"Remove")
        people.get_by_text("Access removed.").wait_for()
        assert guest.reload().status==403
        guest.context.close()
        email.fill("guest@client.example")
        dialogs=[]
        def confirm_previous(dialog):
            dialogs.append(dialog.message)
            dialog.accept()
        people.once("dialog",confirm_previous)
        click(people,"Create link")
        people.get_by_text("No email was sent.",exact=False).wait_for()
        assert len(dialogs)==1 and "Tasks" in dialogs[0]
        assert people.get_by_label("Invitation link").input_value()!=url
        people.once("dialog",lambda d:d.accept())
        click(people,"Revoke")
        people.get_by_text("Access removed.").wait_for()
        print("PASS external email, selected tabs, guest-only link, wrong account, phone, revocation and returning guest")

    def check_add_human(q,people):
        box=q.locator("#panel")
        notify=box.get_by_role("checkbox",name="Send invite",exact=True)
        access=box.get_by_label("Project access",exact=True)
        def start(person,address):
            q.reload()
            click(q,"Team")
            click(q,"Add person")
            box.get_by_label("Name",exact=True).fill(person)
            box.get_by_label("Role",exact=True).fill("Client")
            box.get_by_label("Sign-in email",exact=True).fill(address)
            assert access.input_value()=="viewer" and notify.is_checked()
            assert box.get_by_label("Overview",exact=True).input_value()=="view"
            assert box.get_by_label("Tasks",exact=True).input_value()=="hidden"
        def verify(person,address,delivery):
            title={"sent":"Invitation sent","silent":"Access granted","failed":"Access saved, email unconfirmed"}
            click(box,"Grant access" if delivery=="silent" else "Save and send invite")
            box.get_by_text(title[delivery],exact=True).wait_for()
            if delivery=="silent":box.get_by_text("No email was sent.",exact=False).wait_for()
            link=box.get_by_label("Project link",exact=True).input_value()
            assert link.startswith(host+"/shared/plans/")
            screenshot(q,"add-human-"+delivery)
            click(box,"Done")
            q.locator("#team tr.member").filter(has_text=person).get_by_text(address,exact=False).wait_for()
            assert address not in q.locator("#baseline").text_content()
            guest=session(address).new_page()
            assert guest.goto(link).status==200
            guest.locator("#overviewTab").wait_for()
            tabs=guest.locator("#workspaceTabs button:visible").all_text_contents()
            assert tabs==(["Overview","Tasks"] if delivery=="silent" else ["Overview"]),tabs
            people.reload()
            assert people.get_by_label("Project link").input_value()==link
            if delivery=="sent":
                people.once("dialog",lambda d:d.accept())
                click(people,"Email project link")
                people.get_by_text("Project link sent to "+address+".",exact=True).wait_for()
            people.once("dialog",lambda d:d.accept())
            click(people,"Remove")
            people.get_by_text("Access removed.").wait_for()
            assert guest.reload().status==403
            guest.context.close()
            return link
        size=q.viewport_size
        start("Jordan Lee","jordan@client.example")
        for width in [320,390,1280]:
            q.set_viewport_size({"width":width,"height":900})
            box.evaluate("el=>el.scrollTop=0")
            assert box.evaluate("el=>el.scrollWidth<=el.clientWidth")
            screenshot(q,"add-human-invite-"+str(width))
        box.get_by_text("Visible tabs · Overview",exact=True).click()
        click(box,"Hide all")
        assert box.get_by_role("button",name="Save and send invite").is_disabled()
        box.get_by_label("Overview",exact=True).select_option("view")
        link=verify("Jordan Lee","jordan@client.example","sent")
        q.set_viewport_size(size)
        start("Drew Lin","drew@client.example")
        notify.uncheck()
        access.select_option("contributor")
        assert not notify.is_checked()
        box.get_by_text("Visible tabs · Overview, Tasks",exact=True).click()
        assert box.get_by_label("Tasks",exact=True).input_value()=="view"
        verify("Drew Lin","drew@client.example","silent")
        start("Robin Kim","robin@client.example")
        verify("Robin Kim","robin@client.example","failed")
        start("Taylor Kim","tayor@client.example")
        access.select_option("none")
        sign_in=box.get_by_label("Sign-in email",exact=True)
        sign_in.fill("owner@example.org")
        box.get_by_text("Team only. This sign-in will stay unchanged.").wait_for()
        sign_in.fill("taylor@client.example")
        assert access.input_value()=="none"
        assert notify.is_hidden() and box.get_by_label("Overview",exact=True).is_hidden()
        screenshot(q,"add-human-team-only")
        click(box,"Add to team")
        q.locator("#storageNote").filter(has_text="Saved to Cloudflare").wait_for()
        q.reload()
        click(q,"Team")
        taylor=q.locator("#team tr.member").filter(has_text="Taylor Kim")
        taylor.get_by_text("No linked sign-in",exact=True).wait_for()
        assert "taylor@client.example" not in q.locator("#baseline").text_content()
        people.reload()
        people.get_by_role("heading",name="Share project").wait_for()
        assert not people.get_by_text("taylor@client.example").count()
        guest=session("taylor@client.example").new_page()
        assert guest.goto(link).status==403
        guest.context.close()
        print("PASS Add person default invite, later email, silent contributor, mail failure, team only and revocation")
    def columns(page, layout, labels, selectors):
        head=page.locator(".listLabels."+layout).first
        visible=head.locator(":scope > span:visible")
        assert visible.all_text_contents()==labels,(layout,visible.all_text_contents())
        row=page.locator("."+layout+":not(.listLabels)").first
        for title,selector in zip(visible.all(),selectors,strict=True):
            field=row.locator(selector).first
            assert abs(title.bounding_box()["x"]-field.bounding_box()["x"])<1,(layout,selector)
    def plan_columns(page, width, category=False):
        first=page.locator(".planRow").first
        more=first.locator(".planInfo")
        if width<=930:
            assert not page.locator(".planGrid.listLabels").is_visible()
            assert more.is_visible() and more.bounding_box()["width"]>=44
            assert first.locator(".planDetails").is_hidden()
            assert first.locator(".completion").is_visible()
            assert first.locator(".planType").count()==int(not category)
            title=first.locator(".planName").bounding_box()
            progress=first.locator(".completion").bounding_box()
            if width<=649:
                assert progress["y"]>=title["y"]+title["height"] and progress["width"]>=title["width"]
            else:
                assert progress["x"]>=title["x"]+title["width"]
            more.press("Enter")
            expect(more).to_have_attribute("aria-expanded","true")
            assert first.locator(".changed").is_visible() and first.locator(".planAccess").is_visible()
            more.press("Escape")
            expect(more).to_be_focused()
            assert first.locator(".planDetails").is_hidden()
        else:
            assert first.locator(".planContext").is_visible()
            columns(page,"planGrid",["Initiative","Status","Tasks done","Finish","Updated"],
                    [".planName",".planStatus",".completion",".finish",".changed"])
            assert first.locator(".changed").is_visible() and more.is_hidden()
    workspace=host+"/workspace"
    restricted=workspace+"?__cf_access_message=membership_restricted"
    guest=session("")
    recovery=guest.new_page()
    # The first request also starts and seeds the isolated Worker.
    assert recovery.goto(restricted,timeout=45000).status==401
    recovery.get_by_role("heading",name="Sign in with email").wait_for()
    assert recovery.get_by_text("Send login code",exact=True).is_visible()
    for width in (320,768,1280):
        recovery.set_viewport_size({"width":width,"height":820})
        screenshot(recovery,"workspace-sign-in-"+str(width))
    recovery.get_by_role("link",name="Continue to workspace").click()
    assert recovery.url==workspace
    assert recovery.goto(entry+"?__cf_access_message=membership_restricted").status==401
    recovery.get_by_role("link",name="Continue to workspace").click()
    assert recovery.url==entry
    guest.close()

    owner=session("owner@example.org")
    restored=owner.new_page()
    assert restored.goto(restricted+"#projects").status==200
    restored.locator(".planRow").first.wait_for()
    assert restored.url==workspace+"#projects"
    restored.get_by_role("heading",name="Projects",exact=True).wait_for()
    assert restored.get_by_role("status").filter(has_text="Send login code").is_visible()
    screenshot(restored,"workspace-signed-in")
    restored.get_by_role("button",name="Dismiss sign-in tip").click()
    restored.reload()
    restored.locator(".planRow").first.wait_for()
    assert not restored.get_by_text("Send login code",exact=False).count()
    # Simulate a session expiring between loading the page and requesting the plans.
    restored.route(workspace+"/api",lambda route:route.fulfill(status=401,body=""),times=1)
    restored.goto(restricted)
    restored.get_by_text("Sign in again with your approved email address",exact=False).wait_for()
    retry=restored.get_by_role("link",name="Try again")
    assert retry.get_attribute("href")==workspace
    retry.click()
    restored.locator(".metrics").wait_for()
    assert restored.url==workspace
    restored.close()
    print("PASS sign-in instructions, clean retry after session expiry, verified return and tab restoration")
    probe=owner.new_page()
    for width,height in [(390,844),(820,1180),(1440,900)]:
        probe.set_viewport_size({"width":width,"height":height})
        probe.goto(entry)
        probe.locator(".metrics").wait_for()
        assert probe.url==entry
        assert probe.locator(".metric strong").first.inner_text()=="2"
        screenshot(probe,"rudi-workspace-"+str(width))
        probe.get_by_role("link",name="Portfolio",exact=True).click()
        expect(probe.locator(".planRow")).to_have_count(2)
        assert probe.locator(".planName").first.get_attribute("href")==host+"/projects/building-rudi-projects#gantt"
        open_gantt(probe)
        probe.wait_for_url(entry+"/portfolio")
        probe.locator(".portfolioHome").click()
        probe.wait_for_url(entry)
    probe.close()
    print("PASS private path, original links and Portfolio return on phone, tablet and desktop")
    start=owner.new_page()
    start.goto(demo+"/")
    start.locator(".metrics").wait_for()
    screenshot(start,"sign-in")
    with owner.expect_page() as popup:start.get_by_role("link",name="Sign in",exact=True).click()
    home=popup.value
    home.locator(".metrics").wait_for()
    assert home.url==alias+"/"
    assert home.locator("body > nav a").all_text_contents()==["Overview","Portfolio","Team","Settings"]
    assert home.locator(".metric strong").first.inner_text()=="2"
    home.get_by_role("link",name="Portfolio",exact=True).click()
    expect(home.locator(".planRow")).to_have_count(2)
    open_gantt(home)
    home.wait_for_url(alias+"/workspace/portfolio")
    expect(home.locator("button.fold[aria-expanded=false]")).to_have_count(2)
    expect(home.locator("header #onlineAction")).to_have_text("Workspace")
    expect(home.locator("#exampleNav")).to_have_count(0)
    home.locator(".portfolioHome").click()
    home.wait_for_url(alias+"/")
    home.goto(alias+"/#my-work")
    expect(home.get_by_text("My work",exact=True).first).to_be_visible()
    home.get_by_role("link",name="Portfolio",exact=True).click()
    home.locator(".planRow").first.wait_for()
    assert home.locator(".planName").first.get_attribute("href")==host+"/projects/building-rudi-projects#gantt"
    for width in [320,390,600,601,768,800,801,1280]:
        home.set_viewport_size({"width":width,"height":820})
        plan_columns(home,width)
        assert home.locator(".planName").first.bounding_box()["width"]>=100
        screenshot(home,"workspace-"+str(width))
        if width in (320,1280):
            trigger=home.locator(".createMenu summary")
            touch=home.evaluate("matchMedia('(any-pointer:coarse)').matches") or width<=680
            assert trigger.evaluate("e=>e.offsetHeight")==(44 if touch else 36)
            trigger.press("Enter")
            menu=home.locator(".createMenu>div")
            option_heights=menu.locator("a:visible").evaluate_all("els=>els.map(e=>e.offsetHeight)")
            choices=["New project","New campaign","New operation"]
            if width<=649:
                choices.append("Import plan")
                expect(menu.locator(".menuImport")).to_have_attribute("href","/workspace/import")
            assert option_heights==[44 if touch else 32]*len(choices),(width,option_heights)
            assert menu.locator("a:visible").all_text_contents()==choices
            assert menu.evaluate("""e=>{
                const r=e.getBoundingClientRect()
                return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight
            }""")
            screenshot(home,"new-menu-"+str(width))
            home.keyboard.press("Escape")
            assert menu.is_hidden() and trigger.evaluate("e=>e===document.activeElement")
    def switch(tab,name):
        if name in ("Projects","Campaigns","Operations"):
            if not tab.locator(".portfolioHeading").count():
                tab.locator("body > nav").get_by_role("link",name="Portfolio",exact=True).click()
            choose_type(tab,name)
        else:
            tab.locator("body > nav").get_by_role("link",name=name,exact=True).click()
        heading=tab.get_by_role("heading",level=1,name=name,exact=True)
        heading.wait_for()
        expect(heading).to_be_visible()
        # A hash change redraws the heading. Resolve and measure it in the same browser turn.
        heights=heading.evaluate_all("els=>els.map(e=>e.getBoundingClientRect().height)")
        assert heights==[1],(name,heights)
    def check_tablet(email, can_create):
        tablet=session(email,touch=True)
        page=tablet.new_page()
        page.goto(host+"/workspace")
        page.locator(".metrics").wait_for()
        for title in ("Overview","Portfolio","Projects","Campaigns","Operations","Team","Settings"):
            switch(page,title)
            assert page.title() == title + " · RUDI Workspace"
            for width,height in [(320,740),(507,1024),(650,980),(744,1133),(800,1080),(801,1080),(834,1194),(1194,834),(1376,1032)]:
                page.set_viewport_size({"width":width,"height":height})
                assert page.evaluate("""() => document.documentElement.scrollWidth<=innerWidth &&
                    [...document.querySelectorAll("main, .pageHeading, .planGrid, .directoryTable, .accessGrid, .dueGrid")]
                      .every(e=>e.scrollWidth<=e.clientWidth+1)"""), (title,width)
                assert page.locator(".planSearch,.createActions>a,.createActions summary,.accessLinks a").evaluate_all(
                    "els=>els.every(e=>!e.getClientRects().length || e.offsetHeight>=44)"),(title,width,page.evaluate("""() => ({
                        coarse:matchMedia('(any-pointer:coarse)').matches, touch:navigator.maxTouchPoints,
                        heights:[...document.querySelectorAll('.planSearch,.createActions>a,.createActions summary,.accessLinks a')]
                          .map(el=>[el.className,el.offsetHeight])})"""))
                if title in ("Portfolio","Projects","Campaigns","Operations"):
                    if width<=930:
                        assert not page.locator(".portfolioHeading nav:visible,.portfolioTools:visible").count()
                        sheet=view_sheet(page)
                        current=sheet.get_by_label("Initiative type")
                        expect(current).to_have_value(title.lower())
                        assert current.locator("option").count()==4
                        page.keyboard.press("Escape")
                        expect(page.locator(".viewPicker")).to_be_focused()
                    else:
                        strip=page.get_by_role("navigation",name="Initiative type")
                        expect(strip.locator("a[aria-current]")).to_be_in_viewport(ratio=0.99)
                        assert strip.evaluate("""nav=>{
                            const tabs=[...nav.children];
                            return tabs.length===4 && tabs.every(a=>a.offsetTop===tabs[0].offsetTop)
                              && nav.scrollWidth<=nav.clientWidth+1;
                        }"""),(title,width)
                if title in ("Team","Settings"):
                    continue
                assert bool(page.locator(".createActions").count())==can_create
                if page.locator(".planRow").count():
                    plan_columns(page,width,category=title!="Portfolio")
                    if not can_create and title!="Overview":
                        control=".viewPicker" if width<=930 else ".planSearch"
                        assert page.locator(control).evaluate(
                            "e=>e.getBoundingClientRect().bottom<=document.querySelector('.planList').getBoundingClientRect().top")
        if can_create:
            page.goto(host+"/projects/building-rudi-projects#gantt")
            check_tablet_header(page, editor=True)
        tablet.close()
        print("PASS touch workspace for", "owner" if can_create else "viewer")

    def account_checks(page):
        toggle=page.locator("#accountMenu summary")
        signout=page.get_by_role("button",name="Sign out",exact=True)
        toggle.click()
        signout.wait_for()
        screenshot(page,"account-menu")
        page.keyboard.press("Escape")
        assert not signout.is_visible()
        toggle.press("Enter")
        click(page,"My profile")
        page.get_by_role("dialog",name="My profile").wait_for()
        assert page.locator("#profileEmail").inner_text()=="owner@example.org"
        click(page,"Close")
        toggle.click()
        page.locator(".planSearch").click()
        assert not signout.is_visible()
        toggle.click()
        page.get_by_role("link",name="Workspace settings").click()
        page.get_by_role("heading",name="Settings",exact=True).wait_for()
        assert not signout.is_visible()
        switch(page,"Projects")
        page.set_viewport_size({"width":320,"height":800})
        toggle.click()
        expect(page.locator("#account")).to_be_hidden()
        expect(page.locator("#accountMenu .menuIdentity")).to_have_text("owner@example.org")
        expect(page.locator("#accountMenu .menuIdentity")).to_be_visible()
        screenshot(page,"mobile-account-menu")
        prompts=[]
        def cancel(d):
            prompts.append(d.message)
            d.dismiss()
        page.once("dialog",cancel)
        signout.click()
        assert len(prompts)==1 and "all apps" in prompts[0]
        assert page.url==host+"/workspace#projects"
        assert not signout.is_visible()
        toggle.click()
        page.once("dialog",lambda d:d.accept())
        signout.click()
        page.wait_for_url(host+"/cdn-cgi/access/logout")
        assert page.get_by_text("Simulated Access logout").is_visible()
        print("PASS account menu, keyboard, profile, settings, cancel and same-origin Cloudflare logout routing")
    switch(home,"Projects")
    screenshot(home,"originals-compact")
    switch(home,"Campaigns")
    home.get_by_text("No campaigns yet").wait_for()
    screenshot(home,"no-campaigns")
    home.get_by_role("link",name="New campaign",exact=True).click()
    home.get_by_label("Campaign name",exact=True).fill("My new draft")
    assert home.get_by_role("combobox",name="Plan tools",exact=True).input_value()=="deliverables"
    home.get_by_label("Domain",exact=True).fill("Social marketing")
    home.locator("#panel .saveEdit").click()
    home.get_by_role("button",name="Save online",exact=True).wait_for()
    home.reload()
    assert home.locator("#title").inner_text()=="My new draft"
    assert home.locator("#deliverablesTab").is_visible()
    assert all(home.locator("#"+key+"Tab").is_hidden() for key in ("prospects","sequences","pipeline"))
    assert not home.locator("#panel").is_visible()
    home.goto(host+"/workspace#portfolio")
    home.locator(".planName").first.click()
    expect(home.locator("button.fold[aria-expanded=false]").first).to_be_visible()
    assert home.locator("#title").inner_text()=="Building RUDI Projects"
    home.locator("#moreActions summary").click()
    with home.expect_download() as saved:
        home.locator("#saveCopy").click()
    exported=saved.value.path().read_text()
    assert "Launch verification" not in exported and 'id="portalProjects"' not in exported
    home.locator("a.portfolioLink").click()
    open_gantt(home)
    home.wait_for_url(host+"/workspace/portfolio")
    home.get_by_role("button",name="All tasks",exact=True).click()
    assert home.locator("#chart .group").count()==2
    home.get_by_role("link",name="Open Launch verification Gantt").click()
    home.locator(".projectPicker").click()
    home.get_by_role("link",name="Building RUDI Projects",exact=True).click()
    home.wait_for_url(host+"/projects/building-rudi-projects#gantt")
    assert home.locator("#chart").is_visible()
    home.goto(host+"/projects/building-rudi-projects")
    print("PASS private portfolio and direct original project switching")
    assert home.locator("#onlineAction").inner_text()=="Workspace"
    assert not home.get_by_role("button",name="Invite team").count()
    screenshot(home,"original-editor")
    home.locator("#moreActions summary").click()
    screenshot(home,"hosted-commands")
    home.set_viewport_size({"width":320,"height":740})
    screenshot(home,"hosted-commands-mobile")
    with owner.expect_page() as workspace:click(home,"All initiatives")
    workspace.value.locator(".planRow").first.wait_for()
    assert workspace.value.url==host+"/workspace#portfolio"
    workspace.value.close()
    home.goto(host+"/projects/building-rudi-projects")
    home.locator("#moreActions summary").click()
    click(home,"Activity log")
    home.get_by_text("No saved changes yet.").wait_for()
    home.keyboard.press("Escape")
    home.locator("#projectSettings").click()
    home.locator("button.editBrief").click()
    home.get_by_label("Project name",exact=True).fill("Pilot history check")
    home.locator("#panel .saveEdit").click()
    home.locator("#storageNote").filter(has_text="Saved to Cloudflare").wait_for()
    home.goto(host+"/projects/building-rudi-projects#activity")
    home.reload()
    home.get_by_text("Plan saved by owner").wait_for()
    screenshot(home,"private-activity")
    print("PASS owner activity log, save and direct link after reload")
    home.keyboard.press("Escape")
    click(home,"Task Manager")
    home.locator(".managerStats").wait_for()
    home.get_by_text("For saved changes, open More → Activity log.",exact=True).wait_for()
    manager="/projects/task-manager/"+home.locator("body").get_attribute("data-manager-id")
    def request(body=None):
        message=dict(path=manager,email="owner@example.org")
        if body: message.update(origin=host,body=body)
        print(json.dumps(message),file=pipe.stdin,flush=True)
        reply=json.loads(pipe.stdout.readline())
        assert reply["status"]==200
        return json.loads(reply["body"])
    before=request()
    baseline=home.locator("#baseline").text_content()
    event=dict(revision=before["revision"],source="chat:pilot",eventId="review-1",
               taskId=before["tasks"][0]["id"],summary="Checked the layout")
    assert request(event)["duplicate"] is False
    click(home,"Check now")
    home.get_by_text("new comment",exact=False).wait_for()
    assert home.locator("#baseline").text_content()==baseline
    home.keyboard.press("Escape")
    home.locator("#moreActions summary").click()
    click(home,"Activity log")
    home.get_by_text("Plan saved by Task Manager").wait_for()
    print("PASS owner checks a newer task comment without overwriting the open copy")
    monitor=owner.new_page()
    monitor.clock.install()
    monitor.goto(host+"/projects/building-rudi-projects#task-manager")
    monitor.locator(".managerStats").wait_for()
    cadence=monitor.get_by_label("Check frequency")
    assert cadence.input_value()=="0"
    cadence.select_option("1")
    monitor.clock.fast_forward(61000)
    monitor.get_by_text("No reported changes since the last check").wait_for()
    monitor.route(host+manager,lambda route:route.fulfill(status=403,body=""))
    monitor.clock.fast_forward(61000)
    monitor.get_by_text("Check stopped",exact=False).wait_for()
    assert cadence.input_value()=="0" and not monitor.locator(".managerStats").count()
    monitor.close()
    print("PASS hosted report checks are opt-in and clear stale progress on lost access")
    home.goto(host+"/projects/launch-verification#github")
    repo=home.get_by_label("Public GitHub repository")
    repo.fill("not-a-repository")
    click(home,"Check repository")
    home.get_by_text("Enter a GitHub URL",exact=False).wait_for()
    repo.fill("https://github.com/Example/Project")
    click(home,"Check repository")
    home.get_by_text("Example/Project · main",exact=True).wait_for()
    screenshot(home,"connect-preview")
    click(home,"Connect repository")
    home.get_by_text("Waiting for the first GitHub check").wait_for()
    home.reload()
    click(home,"View activity")
    home.get_by_text("Connected Example/Project · main").wait_for()
    click(home,"GitHub settings")
    click(home,"Disconnect")
    click(home,"Confirm disconnect")
    repo.wait_for()
    home.goto(host+"/projects/launch-verification#activity")
    home.reload()
    home.get_by_text("Disconnected Example/Project").wait_for()
    print("PASS preview, connect, persist, disconnect and keep private history")
    home.goto(host+"/workspace")
    home.locator(".metric").last.click()
    home.locator(".workspacePanel .workLine").first.click()
    home.locator("#panel .taskEditor").wait_for()
    home.goto(host+"/workspace#settings")
    home.get_by_text("Branding",exact=True).first.click()
    home.get_by_label("Workspace name",exact=True).wait_for()
    home.close()
    print("PASS public sign-in, original owner projects, responsive dashboard, drafts, next tasks and branding")
    for kind in ["project","campaign","role"]:
        p=owner.new_page()
        public=branded_demo if kind=="campaign" else demo
        p.goto(public+"/?example="+kind)
        p.locator("#projectSettings").click()
        p.locator("button.editBrief").click()
        name="Saved "+kind
        label="Operation" if kind=="role" else kind.capitalize()
        p.get_by_label(label+" name",exact=True).fill(name)
        p.locator("#panel .saveEdit").click()
        screenshot(p,kind+"-local")
        with owner.expect_page() as popup:click(p,"Save online")
        q=popup.value
        q.get_by_role("heading",name=name).wait_for()
        assert q.url==alias+("/workspace/save/demo" if public==branded_demo else "/workspace/save")
        screenshot(q,kind+"-review")
        click(q,"Save private copy")
        saved_heading=q.get_by_role("heading",name="Saved online")
        matches=q.locator('select[aria-label^="Profile for "]')
        saved_heading.or_(matches.first).wait_for()
        if matches.count():
            # The sample plans intentionally use distinct synthetic Teams.
            click(q,"Save private copy")
            q.get_by_text("Choose an existing profile or confirm a separate identity for each match.").wait_for()
            for match in matches.all():
                match.select_option("separate")
            click(q,"Save private copy")
        saved_heading.wait_for()
        p.get_by_role("button",name="Open online").wait_for()
        screenshot(q,kind+"-saved")
        q.get_by_text("Open "+label.lower(),exact=True).click()
        q.get_by_role("button",name="Share project" if kind=="project" else "Invite team",exact=True).first.wait_for()
        assert q.locator("#title").inner_text()==name
        screenshot(q,kind+"-online")
        alternate=owner.new_page()
        plan_path=urlsplit(q.url).path
        alternate.goto(private+plan_path+"#gantt")
        expect(alternate.locator("#title")).to_have_text(name)
        expect(alternate.locator("#onlineAction")).to_have_text("Share project" if kind=="project" else "Invite team")
        screenshot(alternate,kind+"-private-path")
        if kind=="project":
            with owner.expect_page() as popup:alternate.locator("#onlineAction").click()
            members=popup.value
            members.get_by_role("heading",name="Share project").wait_for()
            assert members.url==private+plan_path.replace("/plans/","/members/")
            check_guest(members)
            members.close()
        alternate.close()
        click(q,"Task Manager")
        q.locator(".managerStats").wait_for()
        assert q.locator("body").get_attribute("data-manager-id").isdigit()
        q.get_by_text("Saved plan #",exact=False).wait_for()
        size=q.viewport_size
        for width,height in [(390,844),(820,1180),(1440,900)]:
            q.set_viewport_size({"width":width,"height":height})
            assert q.locator("#panel").evaluate("el=>el.scrollWidth<=el.clientWidth")
            assert q.locator(".managerStats b").count()==4
        q.set_viewport_size(size)
        click(q,"Check now")
        q.get_by_text("No reported changes since the last check").wait_for()
        q.keyboard.press("Escape")
        if kind=="project":
            q.goto(private+plan_path)
        q.locator("#projectSettings").click()
        q.locator("button.editBrief").click()
        q.get_by_label(label+" name",exact=True).fill(name+" updated")
        q.locator("#panel .saveEdit").click()
        q.locator("#storageNote").filter(has_text="Saved to Cloudflare").wait_for()
        q.reload()
        assert q.locator("#title").inner_text()==name+" updated"
        q.goto((alias if kind=="project" else private)+plan_path)
        expect(q.locator("#title")).to_have_text(name+" updated")
        p.reload()
        assert p.locator("#title").inner_text()==name
        print("PASS "+kind+" in local, online and reloaded copies")
        p.close()
        if kind!="project":
            q.close()
            continue
        with owner.expect_page() as popup:q.locator("#onlineAction").click()
        people=popup.value
        people.get_by_label("Email address").fill("friend@example.org")
        click(people,"Create link")
        url=people.get_by_label("Invitation link").input_value()
        assert url.startswith(alias+"/workspace/join/")
        screenshot(people,"invite")
        before=owner.new_page()
        before.goto(host+people.get_by_role("link",name="Manage tab access").get_attribute("href"))
        before.get_by_text("Pending ·",exact=False).wait_for()
        before.close()
        other=session("other@example.org").new_page()
        other.goto(url)
        click(other,"Accept invitation")
        other.get_by_text("This account does not have access",exact=False).wait_for()
        friend=session("friend@example.org").new_page()
        friend.goto(url)
        click(friend,"Accept invitation")
        friend.locator("#overviewTab").wait_for()
        assert friend.locator("#projectSettings").is_disabled()
        assert not friend.get_by_role("button",name="Invite team").count()
        assert friend.locator("body").get_attribute("data-manager-id") is None
        assert not friend.get_by_role("button",name="Activity log").count()
        viewer_home=friend.context.new_page()
        viewer_home.goto(host+"/workspace#portfolio")
        viewer_home.locator(".planRow").first.wait_for()
        assert viewer_home.locator(".planRow").count()==1
        check_tablet("friend@example.org",False)
        assert not viewer_home.locator(".createActions").count()
        switch(viewer_home,"Projects")
        viewer_home.get_by_role("button",name="Open search").click()
        expect(viewer_home.get_by_role("searchbox",name="Search projects")).to_be_focused()
        assert not viewer_home.locator(".createActions").count()
        switch(viewer_home,"Settings")
        assert not viewer_home.locator(".accessLinks").count()
        columns(viewer_home,"accessGrid",["Initiative","Access"],[":scope>a",":scope>span"])
        q.locator("#moreActions summary").click()
        click(q.locator("#moreActions"),"Customize tabs")
        box=q.locator("#panel")
        click(box,"Add tab")
        box.get_by_label("Tab name",exact=True).last.fill("Owner budget")
        click(box,"Save tabs")
        q.locator("#storageNote").filter(has_text="Saved to Cloudflare").wait_for()
        q.reload()
        q.locator("#workspaceTabs").get_by_text("Owner budget",exact=True).wait_for()
        assert friend.reload().status==200
        friend.locator("#overviewTab").wait_for()
        assert "Owner budget" not in friend.locator("#baseline").text_content()
        click(q,"Team")
        click(q,"Add person")
        box.get_by_label("Name",exact=True).fill("Casey Smith")
        sign_in=box.get_by_label("Sign-in email",exact=True)
        sign_in.fill("unknown@example.org")
        assert box.get_by_label("Project access",exact=True).input_value()=="viewer"
        assert box.get_by_role("checkbox",name="Send invite",exact=True).is_checked()
        sign_in.fill("OWNER@example.org")
        box.get_by_text("The owner already",exact=False).wait_for()
        sign_in.fill("FRIEND@example.org")
        box.get_by_text("Approved · View only · friend@example.org").wait_for()
        assert box.get_by_label("Owner budget",exact=True).input_value()=="hidden"
        click(box,"Hide all")
        click(box,"Save member")
        click(box,"Go back")
        box.get_by_label("Team",exact=True).select_option("view")
        screenshot(q,"add-human-access")
        with owner.expect_page() as member_preview:click(box,"Preview changes")
        member_preview.value.locator("#teamTab").wait_for()
        assert member_preview.value.locator("#workspaceTabs button:visible").all_text_contents()==["Team"]
        member_preview.value.close()
        assert friend.reload().status==200
        friend.locator("#overviewTab").wait_for()
        click(box,"Save member")
        box.wait_for(state="hidden")
        q.reload()
        click(q,"Team")
        casey=q.locator("#team tr.member").filter(has_text="Casey Smith")
        casey.get_by_text("friend@example.org",exact=False).wait_for()
        assert friend.reload().status==200
        friend.locator("#teamTab").wait_for()
        assert friend.locator("#workspaceTabs button:visible").all_text_contents()==["Team"]
        assert "friend@example.org" not in friend.locator("#baseline").text_content()
        click(q,"Add person")
        sign_in.fill("friend@example.org")
        box.get_by_text("Already linked to Casey Smith",exact=False).wait_for()
        assert box.get_by_role("button",name="Save member").is_disabled()
        click(box,"Cancel")
        casey.click()
        click(box,"Permissions")
        click(box,"Unlink sign-in")
        click(box,"Confirm unlink")
        box.get_by_label("Unlinked sign-in email").wait_for()
        click(box,"Cancel")
        print("PASS approved email auto-link, duplicate and owner protection, preview, cancel and tab enforcement")
        q.locator('#team tr.member[data-type="human"][data-name="Alex Rivera"]').click()
        click(box,"Permissions")
        box.get_by_label("Unlinked sign-in email").select_option(label="friend@example.org")
        assert not box.get_by_role("button",name="Save permissions").count()
        click(box,"Link sign-in")
        box.get_by_text("Link Alex Rivera to this sign-in?",exact=True).wait_for()
        click(box,"Confirm link")
        box.get_by_text("Linked friend@example.org. Access unchanged.",exact=True).wait_for()
        click(box,"Cancel")
        q.reload()
        click(q,"Team")
        alex=q.locator('#team tr.member[data-type="human"][data-name="Alex Rivera"]')
        alex.get_by_text("friend@example.org",exact=False).wait_for()
        alex.click()
        click(box,"Permissions")
        box.get_by_text("friend@example.org",exact=True).wait_for()
        assert not box.get_by_role("combobox",name="Unlinked sign-in email").count()
        assert box.get_by_role("button",name="Save permissions").is_disabled()
        click(box,"Cancel")
        print("PASS explicit linking and correct locked sign-in on reload")
        click(q,"Manage access")
        box.get_by_role("button",name="Select friend@example.org").click()
        assert box.get_by_label("Owner budget",exact=True).input_value()=="hidden"
        print("PASS new custom tab visible to owner only before sharing")
        click(box,"Hide all")
        click(box,"Save permissions")
        click(box,"Go back")
        assert friend.reload().status==200
        for name, view in [("Board",".taskBoard"),("Calendar",".workCalendar")]:
            box.get_by_label(name,exact=True).select_option("view")
            with owner.expect_page() as layout:click(box,"Preview changes")
            layout.value.locator(view).wait_for()
            assert layout.value.locator("#workspaceTabs button:visible").all_text_contents()==[name]
            assert not layout.value.locator(".boardCard select,.calAdd,#addTask:visible").count()
            layout.value.close()
            box.get_by_label(name,exact=True).select_option("hidden")
        box.get_by_label("Tasks",exact=True).select_option("view")
        with owner.expect_page() as draft:click(box,"Preview changes")
        draft.value.locator("#listTab").wait_for()
        assert draft.value.locator("#workspaceTabs button:visible").all_text_contents()==["Tasks"]
        draft.value.close()
        click(box,"Save permissions")
        box.get_by_text("Saved for friend",exact=False).wait_for()
        with owner.expect_page() as popup:click(box,"Preview saved tabs")
        for tab in [popup.value,friend]:
            tab.reload()
            tab.locator("#listTab").wait_for()
            assert tab.locator("#workspaceTabs button:visible").all_text_contents()==["Tasks"]
            assert not tab.get_by_role("button",name="Manage access").count()
        popup.value.close()
        click(box,"Hide all")
        click(box,"Save permissions")
        click(box,"Confirm hide all")
        box.get_by_text("Saved for friend",exact=False).wait_for()
        assert friend.reload().status==403
        with owner.expect_page() as popup:click(box,"Preview saved tabs")
        popup.value.get_by_text("All tabs hidden",exact=False).wait_for()
        popup.value.close()
        click(box,"Show all")
        click(box,"Save permissions")
        box.get_by_text("Saved for friend",exact=False).wait_for()
        assert friend.reload().status==200
        friend.locator("#overviewTab").wait_for()
        friend.locator("#workspaceTabs").get_by_text("Owner budget",exact=True).wait_for()
        print("PASS draft and saved previews, confirm, cancel, one tab, no tabs and restore including a new tab")
        people.reload()
        people.once("dialog",lambda d:d.accept())
        click(people,"Remove")
        people.get_by_text("Access removed.").wait_for()
        assert friend.reload().status==403
        viewer_home.goto(host+"/workspace")
        viewer_home.get_by_text("No initiatives yet").wait_for()
        print("PASS invitation, wrong recipient, read-only grant and removal")
        check_add_human(q,people)
    home=owner.new_page()
    home.goto(host+"/workspace#portfolio")
    rows=home.locator(".planRow")
    rows.first.wait_for()
    assert rows.count()==5
    check_tablet("owner@example.org",True)
    screenshot(home,"all-plans")
    home.set_viewport_size({"width":1280,"height":850})
    screenshot(home,"all-plans-wide")
    home.get_by_label("Search initiatives").fill("LAUNCH")
    assert rows.count()==1
    home.get_by_label("Search initiatives").fill("missing")
    home.get_by_text("No matching initiatives.",exact=False).wait_for()
    assert not home.locator(".planList .listLabels").is_visible()
    home.get_by_label("Search initiatives").fill("")
    plan_columns(home,1280)
    for name,count in [("Projects",3),("Campaigns",1),("Operations",1)]:
        switch(home,name)
        assert rows.count()==count
        assert home.locator(".planRow").filter(has_text="Saved "+("role" if name=="Operations" else name[:-1].lower())+" updated").count()==1
        assert not home.locator(".ganttLink").count()
        query=home.get_by_label("Search "+name.lower(),exact=True)
        query.fill("saved")
        assert rows.count()==1
        query.fill("")
        for width in [320,390,600,701,768,1280]:
            home.set_viewport_size({"width":width,"height":820})
            assert home.evaluate("document.documentElement.scrollWidth <= innerWidth")
            plan_columns(home,width,category=True)
            home.wait_for_function("""() => {
                const active=document.querySelector('nav [aria-current]').getBoundingClientRect()
                return active.left>=-1 && active.right<=innerWidth+1
            }""")
            top=rows.first.bounding_box()["y"]
            assert top<395,(width,name,top)
            assert rows.locator(".planName").evaluate_all("""els=>els.every(e=>
                e.clientWidth>=90 && e.getBoundingClientRect().right<=innerWidth && e.scrollWidth<=e.clientWidth+1)""")
            assert query.bounding_box()["y"]<top
            if width in [320,390,768,1280]:screenshot(home,"compact-"+name.lower()+"-"+str(width))
        print("PASS",name,"desktop list starts at",round(top),"px")
    switch(home,"Team")
    assert home.locator(".profile").count()>0
    team=home.locator(".teamRoster")
    expect(team.locator("th button")).to_have_text(["Name","Type","Role","Group","Initiative","Supervisor"])
    home.get_by_role("button",name="Sort by initiative",exact=True).click()
    expect(team.locator("th[aria-sort]")).to_have_attribute("aria-sort","ascending")
    initiative=home.get_by_label("Filter by team initiative")
    initiative.select_option(value=initiative.locator("optgroup[label='Initiatives'] option").first.get_attribute("value"))
    expect(team.locator("tr.profile").first).to_be_visible()
    assert not team.locator(".teamCount, .personPlan").count()
    home.get_by_label("Search team").fill("missing member")
    expect(home.get_by_text("No matching team members.")).to_be_visible()
    home.get_by_role("button",name="Clear filters").click()
    screenshot(home,"workspace-team")
    team.locator("button.teamName").first.click()
    home.get_by_role("link",name="Open profile",exact=True).click()
    expect(home.locator("#panel .memberProfile")).to_be_visible()
    home.locator('#teamTab[aria-pressed=true]').wait_for()
    home.goto(host+"/workspace#settings")
    home.locator(".accessRow").first.wait_for()
    assert home.get_by_text("Invite team",exact=True).count()==3
    assert home.get_by_text("Owner only",exact=True).count()==2
    columns(home,"accessGrid",["Initiative","Access","Actions"],[":scope>a",":scope>span",".accessLinks"])
    home.get_by_label("Manage people for").select_option(index=1)
    expect(home.get_by_text("You have full owner access.",exact=False)).to_be_visible()
    expect(home.locator(".peopleActions a")).to_have_count(4)
    screenshot(home,"workspace-settings")
    home.set_viewport_size({"width":320,"height":800})
    for title in ["Settings","Team","Campaigns","Operations","Projects","Overview"]:
        switch(home,title)
        if title=="Team":
            home.get_by_label("Sort team by").select_option("role-desc")
            expect(home.locator(".teamAssignment .personName").first).to_be_visible()
            expect(home.locator(".teamAssignment .memberGroup").first).to_be_visible()
        if title=="Settings":
            columns(home,"accessGrid",["Initiative","Access"],[":scope>a",":scope>span"])
        screenshot(home,"mobile-"+title.lower())
    print("PASS workspace and portfolio views, search, assignments, plan access, mobile layouts and direct links")
    switch(home,"Projects")
    home.set_viewport_size({"width":1280,"height":800})
    account_checks(home)
    home.goto(host+"/workspace#settings")
    click(home,"Organization sign-ins")
    click(home,"Add organization sign-in")
    home.get_by_label("Sign-in email",exact=True).fill("unassigned@client.example")
    click(home,"Save sign-in")
    home.wait_for_load_state()
    home.locator("dialog[open]").wait_for(state="hidden")
    click(home,"Organization sign-ins")
    home.get_by_text("unassigned@client.example",exact=True).wait_for()
    home.keyboard.press("Escape")

    # Drive the isolated Worker's real invitation endpoints, without email.
    def api(path,actor,action,**fields):
        message=dict(path=path,email=actor,site=host,origin=host,body=dict(action=action,**fields))
        print(json.dumps(message),file=pipe.stdin,flush=True)
        reply=json.loads(pipe.stdout.readline())
        assert reply["status"]==200,reply["status"]
        return json.loads(reply["body"])
    reader="portfolio@client.example"
    plans=api("/workspace/api","owner@example.org","list")["plans"]
    chosen=[next(p for p in plans if not p["original"] and p["type"]==kind) for kind in ("project","campaign")]
    for i,p in enumerate(chosen):
        tabs=["overview","team","gantt","tasks","library"] if i==0 else ["tasks"]
        code=api("/workspace/api","owner@example.org","invite",slug=p["slug"],email=reader,
                 role="viewer",tabs=tabs)["code"]
        api("/shared/api",reader,"accept",code=code)
    shared=session(reader,touch=True).new_page()
    shared.goto(host+"/shared/plans/"+chosen[0]["slug"])
    expect(shared.locator("#projectSettings")).to_be_disabled()
    expect(shared.locator(".projectPicker,.editBrief")).to_have_count(0)
    shared.get_by_role("link",name="Portfolio",exact=True).click()
    views=shared.get_by_role("combobox", name="Portfolio view", exact=True)
    expect(shared.locator(".planRow")).to_have_count(2)
    for width in (390,820,1280):
        shared.set_viewport_size({"width":width,"height":880})
        views.select_option("gantt")
        expect(shared.locator(".timelineProject")).to_have_count(1)
        screenshot(shared,"combined-guest-gantt-"+str(width))
        views.select_option("library")
        expect(shared.locator('.combinedLibrary a[href$="#library"]')).to_have_count(1)
        screenshot(shared,"combined-guest-library-"+str(width))
    assert not shared.locator('a[href^="/workspace"],.createActions,.accessLinks').count()
    shared.locator('.combinedLibrary a[href$="#library"]').click()
    shared.locator("#libraryTab").wait_for()
    assert shared.url.endswith(chosen[0]["slug"]+"#library")
    shared.context.close()
    print("PASS organization sign-ins, restricted guest Gantt, Library and direct links")
    assert not issues,issues

with TemporaryDirectory() as temp,sync_playwright() as pw:
    folder=Path(temp)/"site"
    run(["node","scripts/package-demo.mjs",folder],cwd=root,check=True)
    run(["node","scripts/package-demo.mjs",folder.parent/"branded","--workspace-host"],cwd=root,check=True)
    pipe=Popen(["node","cloudflare/workspace-bridge.mjs"],cwd=root,stdin=PIPE,stdout=PIPE,text=True)
    b=launch_chrome(pw)
    try:exercise(b,pipe,folder)
    finally:
        b.close()
        pipe.stdin.close()
        pipe.wait(timeout=10)
