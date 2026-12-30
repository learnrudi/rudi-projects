"""Exercise grouped and ungrouped rosters in the editor and read-only viewer."""
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
from browser import launch_chrome


def fixture(mode, directory):
    html = check_output(["node","--input-type=module","-e", """
        import {build} from "./scripts/package.mjs";
        import {createPlan,encodePlan} from "./src/plan.mjs";
        const plan=createPlan("Sample","2027-01");
        const team=[
          {name:"Alex West",role:"Director · Planning",teamGroup:"Leadership"},
          {name:"Sam Lee",role:"Designer · Community Programs",teamGroup:"Delivery"},
          {name:"Taylor Dean",role:"Lead · Infrastructure and Engineering",teamGroup:"Leadership"}
        ];
        plan.team=team.map(m=>({...m,type:"human"}));
        plan.team.push({name:"Private agent",type:"agent",role:"Research",teamGroup:"Internal"});
        plan.tasks.push({id:"one",kind:"work",name:"Review",start:"2027-01-07",end:"2027-01-08",
          group:"Training",assignee:"Alex West",lead:"",notes:"",status:"Planned",needs:[]});
        const profile={client:"Example",title:"Demo",updated:"2027-01-01",period:"Q1",workspace:{team},
          activities:[{id:"one",kind:"work",title:"Review",group:"Training",team:"Schedule"}]};
        const snapshot=encodePlan(plan,"sample");
        process.stdout.write(build(process.argv[1]==="editor"?{mode:"editor",snapshot}:{snapshot,profile}));
    """,mode])
    path=Path(directory)/f"{mode}.html"
    path.write_bytes(html)
    return path.as_uri()+"#team"


def check(browser,directory):
    page=browser.new_page()
    page.set_default_timeout(4000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(fixture("viewer",directory))
    table=page.get_by_role("table",name="Team members")
    names=page.locator("#team tbody tr:visible .memberName")
    search=page.get_by_label("Search team")
    roles=page.get_by_label("Filter by team role")
    groups=page.get_by_label("Filter by team group")
    assert table.locator("th").all_text_contents()==["Name","Role","Group"]
    assert not page.locator("#team tbody button,#team .memberAccess,#team .memberLoad,#team .viewActions button").count()
    assert "Private agent" not in page.content() and "Internal" not in groups.inner_text()
    assert names.all_inner_texts()==["Alex West","Sam Lee","Taylor Dean"]
    table.get_by_role("button",name="Name").click()
    assert names.first.inner_text()=="Taylor Dean"
    table.get_by_role("button",name="Group").click()
    assert names.first.inner_text()=="Sam Lee"
    groups.select_option(label="Leadership")
    assert names.all_inner_texts()==["Alex West","Taylor Dean"]
    roles.select_option(label="Designer · Community Programs")
    assert table.is_hidden() and page.get_by_text("No matching members").is_visible()
    page.get_by_role("button",name="Clear filters").click()
    assert search.evaluate("e=>e===document.activeElement")
    search.fill("INFRA")
    assert names.all_inner_texts()==["Taylor Dean"]
    search.clear()
    for width in [1366,768,390,320]:
        page.set_viewport_size({"width":width,"height":800})
        assert page.locator("#team").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert page.locator("td.memberRole").first.is_visible()
        assert page.locator("td.memberGroup").first.is_visible()
        assert page.locator("#team .directoryTools").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        assert page.locator("#team .directoryTools").bounding_box()["y"]-page.locator("#team").bounding_box()["y"]<22
        if width<=390:
            page.get_by_label("Sort team by").select_option("name-desc")
            assert names.first.inner_text()=="Taylor Dean"
            groups.select_option(label="Leadership")
            assert names.count()==2
            page.get_by_role("button",name="Clear filters").click()
    page.set_viewport_size({"width":1300,"height":800})
    page.goto(fixture("editor",directory))
    types=page.get_by_label("Filter by team type")
    types.select_option("Agent")
    assert names.all_inner_texts()==["Private agent"]
    types.select_option("Human")
    assert names.count()==3
    def edit_group(text):
        page.locator('#team .member[data-name="Sam Lee"] button.memberHeading').click()
        page.get_by_role("button",name="Edit profile").click()
        page.get_by_label("Team group",exact=True).fill(text)
        page.get_by_role("button",name="Save member").click()
        page.reload()
    edit_group("Leadership")
    groups.select_option(label="Leadership")
    assert names.count()==3
    edit_group("")
    groups.select_option(label="No group")
    assert names.all_inner_texts()==["Sam Lee"]
    page.get_by_role("button",name="Clear filters").click()
    page.locator('#team .member[data-name="Alex West"] button.memberHeading').click()
    page.get_by_role("button",name="Edit profile").click()
    page.locator("#panel").get_by_label("Role",exact=True).fill("Planning coordinator")
    page.get_by_role("button",name="Save member").click()
    page.reload()
    roles.select_option(label="Planning coordinator")
    assert names.all_inner_texts()==["Alex West"]
    for tab in ("list","gantt"):
        page.locator("#"+tab+"Tab").click()
        assert page.locator(".job .assigneeLabel").inner_text()=="Alex West"
        assert "Planning coordinator" not in page.locator("#chart").inner_text()
    assert not errors,errors
    print("PASS team table groups, read-only data, owner editing, filters, phone layout and reload")


with TemporaryDirectory() as directory, sync_playwright() as pw:
    browser=launch_chrome(pw)
    check(browser,directory)
    browser.close()
