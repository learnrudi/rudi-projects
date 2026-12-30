"""Exercise the reviewed portal in a real browser, including changes in tab grants."""
import json
from subprocess import check_output

from playwright.sync_api import sync_playwright

from browser import launch_chrome


def pages():
    return json.loads(check_output(["node","--input-type=module","-e", """
        import {renderView} from './cloudflare/portal-view.mjs';
        import {portalTabs} from './cloudflare/portal-profile.mjs';
        import {page} from './src/shell.mjs';
        import {reviewTabs} from './src/visibility.mjs';

        const rows=["Build","Demo","Release","Wrap"].map((title,i)=>({
          id:"id"+i,title,team:"Project team",group:i%2,kind:i===2?"decision":"work",needs:[],
          start:"2027-01-0"+(i+1),end:"2027-01-0"+(i+1),status:["Done","In progress","Planned","Blocked"][i]
        }));
        const meetings=Array.from({length:6},(_,i)=>({id:"m"+i,title:"Review "+(i+1)}));
        const review={tabs:reviewTabs({}),client:"Test",title:"Shared",first:"2027-01-01",last:"2027-03-31",
          objective:"Reviewed objective",period:"Q1",rows,groups:["Work","Testing"],caveat:"Estimates",
          workspace:{team:[{name:"Alex",role:"Pilot"}],documents:[{title:"Reference",url:"https://example.org/ref.pdf"}],
            strategy:"Scope",textDownloads:false}};
        const record={document:JSON.stringify({tasks:[
          ...rows.map(row=>({...row,name:"PRIVATE task",assignee:"PRIVATE name",notes:"PRIVATE note",
            comments:[{text:"PRIVATE comment"}]})),
          ...meetings.map((m,i)=>({id:m.id,kind:"meeting",start:"2027-02-1"+i,name:"PRIVATE invite"})),
          {id:"hidden",name:"PRIVATE activity",kind:"work"}],
          team:[{name:"PRIVATE member"}],library:{items:[{title:"PRIVATE attachment"}]},objective:"PRIVATE draft"})};
        const template=page({reviewed:{workspace:{}},portal:true}).replace(/(id="schedule-data">)[^<]+/,"$1~REVIEWED_DATA~");
        const render=tabs=>renderView({review,meetings,page:template},record,false,tabs);
        console.log(JSON.stringify([render(portalTabs),render(["overview"]),render(["gantt"]),render(["overview","tasks"])]));
    """]))


def check(browser):
    html=pages()
    assert all("PRIVATE" not in body for body in html)
    assert all(text not in html[1] for text in ["Alex","https://example.org/ref.pdf",'"title":"Release"'])
    page=browser.new_page()
    page.set_default_timeout(3500)
    errors,requests=[],[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    mode=0
    def answer(route):
        requests.append((route.request.method,route.request.resource_type))
        route.fulfill(content_type="text/html",body=html[mode])
    page.route("**/*",answer)
    url="https://example.org/sample/"
    page.goto(url)
    pane=page.locator("#overview")
    for width in (1366,390,320):
        page.set_viewport_size({"width":width,"height":790})
        assert pane.locator(".progressToggle strong").inner_text()=="25%",errors
        assert pane.locator("#dates time").count()==6
        assert pane.locator(".overviewStatus").all_inner_texts()==["Blocked","Active"]
        assert pane.locator(".workstream").count()==2
        assert pane.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert "Task Manager" not in pane.inner_text()
        assert not page.locator("#saveCopy,#addTask,#moreActions,.saveEdit,form,[contenteditable]").count()
        pane.locator(".overviewRow").first.click()
        assert page.locator("#detail-title").inner_text()=="Wrap"
        assert not page.locator("#panel input,#panel textarea,#panel select").count()
        page.keyboard.press("Escape")
        for tab in ("gantt","list"):
            page.locator("#"+tab+"Tab").click()
            chart=page.locator("#chart")
            assert "Unassigned" not in chart.inner_text()
            assert not chart.locator('[aria-label*="Unassigned"],.roleLabel').count()
            assert chart.locator(".assigneeLabel").first.inner_text()=="Project team"
            if width>680:
                assert chart.locator(".axislead").inner_text().strip()=="Team"
            else:
                page.locator("#viewOptions").click()
            assert page.get_by_label("Filter by assignee").is_hidden()
            assert not page.get_by_label("Filter by role").count()
            assert page.get_by_label("Filter by team",exact=True).is_visible()
            if width<=680:
                page.keyboard.press("Escape")
        page.locator("#overviewTab").click()
    pane.locator(".overviewDate").click()
    assert page.locator("#detail-title").inner_text()=="Release"
    page.keyboard.press("Escape")
    pane.locator(".progressToggle").click()
    pane.get_by_role("button",name="1 Active").click()
    assert page.locator(".job:visible").count()==1
    page.locator("#overviewTab").click()
    pane.locator(".overviewMembers button").click()
    assert page.locator("#team").is_visible()
    page.locator("#overviewTab").click()
    pane.get_by_role("button",name="Resources").click()
    pane.get_by_text("View project documents",exact=False).click()
    assert "Reference" in page.locator("#records").inner_text()
    assert "Text downloads" not in page.locator("#records").inner_text()
    for name in ("library","gantt","list","team","overview","library"):
        tab=page.locator("#"+name+"Tab")
        tab.click()
        page.reload()
        assert tab.get_attribute("aria-pressed")=="true",name
        assert page.evaluate("history.state")=={"workforceTab":name}
    page.goto(url+"?visit=2#gantt")
    assert page.locator("#ganttTab").get_attribute("aria-pressed")=="true"
    page.locator("#libraryTab").click()
    page.reload()
    assert page.locator("#libraryTab").get_attribute("aria-pressed")=="true"
    mode=1
    page.reload()
    assert page.locator("#overviewTab").get_attribute("aria-pressed")=="true"
    assert pane.locator("#dates time").count()==6
    assert not pane.locator(".overviewMembers,.overviewRow,.workstream,.progressToggle,#overview-resources").count()
    mode=2
    page.reload()
    assert page.locator("#ganttTab").get_attribute("aria-pressed")=="true"
    assert not pane.inner_text()
    mode=3
    page.reload()
    pane.locator(".workstream").first.click()
    assert page.locator("#listTab").get_attribute("aria-pressed")=="true"
    assert page.locator("#ganttTab").is_hidden()
    assert not errors,errors
    assert set(requests)=={("GET","document")},requests
    page.close()
    print("PASS reviewed overview, no private data, safe details, reload and revoked access")


with sync_playwright() as pw:
    browser=launch_chrome(pw)
    check(browser)
    browser.close()
