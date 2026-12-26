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
    groups=page.locator("#team .teamGroup:visible")
    assert groups.count()==2
    assert groups.first.locator(".memberName").all_inner_texts()==["Alex West","Taylor Dean"]
    assert groups.last.locator(".memberName").inner_text()=="Sam Lee"
    assert "Private agent" not in page.content()
    assert not page.locator("#team button,#team input,#team .memberAccess").count()
    for width in [1366,768,390,320]:
        page.set_viewport_size({"width":width,"height":800})
        assert page.locator("#team").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert page.locator(".memberRole .fieldValue").first.is_visible()
    page.set_viewport_size({"width":1300,"height":800})
    page.goto(fixture("editor",directory))
    assert groups.count()==3
    page.locator('.teamChoice[value="agent"]').click()
    assert groups.count()==1 and "Internal" in groups.first.inner_text()
    page.locator('.teamChoice[value="human"]').click()
    assert groups.count()==2
    def edit_group(text):
        page.locator('#team .member[data-name="Sam Lee"] button.memberHeading').click()
        page.get_by_role("button",name="Edit profile").click()
        page.get_by_label("Team group",exact=True).fill(text)
        page.get_by_role("button",name="Save member").click()
        page.reload()
    edit_group("Leadership")
    assert groups.count()==2 and groups.first.locator(".groupSize").inner_text()=="3"
    edit_group("")
    assert "Ungrouped" in groups.last.inner_text()
    assert groups.last.locator(".memberName").inner_text()=="Sam Lee"
    assert not errors,errors
    print("PASS team groups, read-only data, owner editing, filters, phone layout and reload")


with TemporaryDirectory() as directory, sync_playwright() as pw:
    browser=launch_chrome(pw)
    check(browser,directory)
    browser.close()
