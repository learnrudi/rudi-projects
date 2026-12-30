"""Check multi-year schedules in the editor, reviewed export and combined portfolio.

Uses made-up plans, local files and a temporary Chrome profile.
"""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright

from browser import launch_chrome

root=Path(__file__).resolve().parents[1]
source='''
import {writeFileSync} from "node:fs";
import {createPlan,encodePlan} from "./src/plan.mjs";
import {build} from "./scripts/package.mjs";
import {portfolioAssets} from "./cloudflare/portfolio-assets.mjs";
const out=process.argv[1];
const task=(id,name,group,start,end,needs=[],kind="work")=>({id,name,group,start,end,needs,kind,
  status:"Planned",assignee:"Ari",lead:"Lead",notes:""});
const team=[{name:"Ari",type:"human",role:"Lead"}];
const harbor={...createPlan("Harbor pilot","2026-12"),endDate:"2029-02-28",team,tasks:[
  task("kickoff","Kickoff","Discover","2026-12-01","2026-12-01",[],"decision"),
  task("release","Build the first release","Build","2027-01-18","2027-09-30",["kickoff"]),
  task("leap","Leap day review","Build","2028-02-29","2028-02-29",["release"],"decision"),
  task("private","Unreviewed budget work","Build","2028-03-01","2028-06-30",["leap"]),
  task("sites","Expand to six sites","Rollout","2028-03-01","2028-12-15",["leap","private"]),
  task("accept","Accept the program","Rollout","2029-02-28","2029-02-28",["sites"],"decision")]};
const short={...createPlan("Short launch","2026-12"),team,tasks:[
  task("draft","Draft the notice","Plan","2026-12-02","2027-02-28")]};
const save=(name,html)=>writeFileSync(out+"/"+name+".html",html);
save("editor",build({mode:"editor",snapshot:encodePlan(harbor,"harbor")}));
save("short",build({mode:"editor",snapshot:encodePlan(short,"short")}));
save("viewer",build({snapshot:encodePlan(harbor,"harbor"),profile:{client:"Example team",title:"Harbor schedule",
  period:"2026 to 2029",updated:"2026-12-23",workspace:{},activities:harbor.tasks.filter(t=>t.id!=="private")
    .map(t=>({id:t.id,kind:t.kind,title:t.name,group:t.group,team:"Crew"}))}}));
const row=({name,group,start,end,kind,status})=>({name,group,start,end,kind,status});
const study=Array.from({length:8},(_,i)=>row(task("c"+i,"Cohort "+(i+1),"Study",(2027+i)+"-05-01",(2027+i)+"-11-30")));
study.push(row(task("close","Close the study","Study","2034-12-31","2034-12-31",[],"decision")));
const projects=[["short",short.name,short.tasks.map(row)],["harbor",harbor.name,harbor.tasks.map(row)],["study","Eight-year study",study]]
  .map(([slug,name,rows])=>({slug,name,rows,groups:[...new Set(rows.map(r=>r.group))],path:"/projects/"+slug}));
const data={branding:{name:"Example",logo:"",header:"#ffffff",foreground:"#111111",accent:"#14645d"},projects,
  links:{home:"/workspace",label:"Workspace",portfolio:"/workspace/portfolio"}};
save("portfolio",portfolioAssets().html.replace("~PORTFOLIO_DATA~",()=>JSON.stringify(data)));
'''
errors=[]


def open_page(browser, folder, name, width=1280, height=800):
    page=browser.new_page(viewport={"width":width,"height":height})
    page.set_default_timeout(6500)
    page.on("pageerror",lambda error:errors.append(name+": "+str(error)))
    page.goto((folder/(name+".html")).as_uri())
    return page


def gantt(page):
    page.locator("#ganttTab").click()
    page.locator("#chart .job").first.wait_for()


def job(page, key):
    return page.locator(f'.job[data-task="{key}"]')


def fully_drawn(page, key):
    """The rotated diamond and its date label sit inside the lane without touching."""
    return page.evaluate("""key=>{
      const row=document.querySelector('.job[data-task="'+key+'"]');
      const [lane,mark,when]=['.track','.mark','.when'].map(q=>row.querySelector(q).getBoundingClientRect());
      return mark.width>8&&mark.left>=lane.left-.5&&mark.right<=lane.right+.5&&
        (when.right<=mark.left+1||when.left>=mark.right-1);
    }""",key)


def check_edges(browser, folder):
    for name in ["editor","viewer"]:
        for width,height in [(1280,800),(820,1100),(390,844),(320,568)]:
            page=open_page(browser,folder,name,width,height)
            gantt(page)
            for key in ["kickoff","leap","accept"]:
                assert fully_drawn(page,key),(name,width,key)
            page.close()
    print("PASS milestones on the first, leap and final days are fully drawn")


def show_dates(page, start, finish):
    if not page.get_by_label("Timeline range").is_visible():
        page.locator("#viewOptions").click()
    page.get_by_label("Timeline range").select_option("custom")
    page.get_by_label("Range start").fill(start)
    page.get_by_label("Range finish").fill(finish)
    page.get_by_role("button",name="Apply range").click()
    assert page.locator("#chart").get_attribute("data-range-start")==start
    assert page.locator("#chart").get_attribute("data-range-end")==finish
    if page.locator("#schedule .scheduleSheet").count() and page.locator("#schedule .scheduleSheet").is_visible():
        page.keyboard.press("Escape")


def linked(page, key):
    return job(page,key).locator(".name .linked").all_inner_texts()


def check_links(browser, folder):
    page=open_page(browser,folder,"editor")
    gantt(page)
    assert page.locator(".linked").count()==0,"Everything is on screen in Fit"
    show_dates(page,"2026-12-01","2027-11-30")
    assert linked(page,"release")==["1 linked ›"]
    assert linked(page,"kickoff")==[],"Its linked work is in view"
    assert linked(page,"leap")==[],"This row already says it is later"
    names="Later: Leap day review · Feb 29, 2028"
    assert job(page,"release").locator(".linked").get_attribute("title")==names
    assert job(page,"release").locator("button.taskTitle").get_attribute("aria-description")==names
    show_dates(page,"2027-12-01","2028-11-30")
    assert linked(page,"leap")==["‹ 1 linked"]
    assert linked(page,"sites")==["1 linked ›"]
    show_dates(page,"2027-12-01","2028-02-29")
    assert linked(page,"leap")==["‹ 3 linked ›"]
    # The sign opens the same details as the rest of the row.
    job(page,"leap").locator(".linked").click()
    page.locator("#panel").wait_for()
    assert page.locator("#panel").get_by_label("Start date").input_value()=="2028-02-29"
    page.keyboard.press("Escape")
    page.locator("#listTab").click()
    assert page.locator(".linked:visible").count()==0,"Tasks has no timeline to leave"
    page.close()
    # Zoomed in, linked work can be scrolled away while the chosen range still includes it.
    page=open_page(browser,folder,"editor")
    gantt(page)
    page.get_by_label("Timeline scale").select_option("day")
    chart=page.locator("#chart")
    expect(job(page,"kickoff").locator(".linked")).to_have_text("1 linked ›")
    chart.evaluate("e=>{e.scrollLeft=e.scrollWidth}")
    expect(job(page,"accept").locator(".linked")).to_have_text("‹ 1 linked")
    expect(job(page,"kickoff").locator(".linked")).to_have_count(0)
    page.get_by_label("Timeline scale").select_option("auto")
    expect(page.locator(".linked")).to_have_count(0)
    page.close()
    # Signs come and go while a zoomed chart scrolls. Long titles must not rewrap under them.
    for width,height in [(1280,800),(820,1100),(390,844)]:
        page=open_page(browser,folder,"editor",width,height)
        gantt(page)
        moved=page.evaluate("""async()=>{
          const chart=document.querySelector('#chart'),scale=document.querySelector("[aria-label='Timeline scale']");
          const jobs=[...chart.querySelectorAll('.job')],signs=new Set();
          for(const row of jobs)row.querySelector('.taskTitle').textContent='Prepare the regional training and support handover';
          scale.value='week';
          scale.dispatchEvent(new Event('change'));
          const heights=()=>jobs.map(row=>Math.round(row.getBoundingClientRect().height)).join();
          const seen=new Set();
          for(let x=0;x<=20;x++){
            chart.scrollLeft=x/20*(chart.scrollWidth-chart.clientWidth);
            await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
            seen.add(heights());
            for(const sign of chart.querySelectorAll('.linked'))signs.add(sign.textContent);
          }
          return [[...seen],signs.size];
        }""")
        assert len(moved[0])==1 and moved[1]>1,(width,moved)
        page.close()
    # Paper shows the whole range at any zoom, so it needs no signs and no space held for them.
    page=open_page(browser,folder,"editor")
    gantt(page)
    page.get_by_label("Timeline scale").select_option("week")
    expect(page.locator(".linked").first).to_be_visible()
    page.emulate_media(media="print")
    assert page.locator(".linked:visible").count()==0
    assert page.locator(".hasLinks").evaluate_all("""els=>els.every(e=>
      ['none','normal'].includes(getComputedStyle(e,'::after').content)||getComputedStyle(e,'::after').display==='none')""")
    page.close()
    # A reader is never told about work outside the reviewed selection.
    page=open_page(browser,folder,"viewer")
    gantt(page)
    show_dates(page,"2027-12-01","2028-02-29")
    assert linked(page,"leap")==["‹ 2 linked ›"]
    assert "Unreviewed budget work" not in page.content()
    page.close()
    for width,height in [(1280,800),(820,1100),(390,844),(320,568)]:
        page=open_page(browser,folder,"editor",width,height)
        gantt(page)
        for start,finish in [("2026-12-01","2027-11-30"),("2027-12-01","2028-11-30"),("2027-12-01","2028-02-29"),("2027-06-01","2027-12-31")]:
            show_dates(page,start,finish)
            assert page.locator(".linked:visible").count()
            clipped=page.locator(".name:has(.linked)").evaluate_all("""els=>els.filter(name=>{
              const cell=name.getBoundingClientRect(),sign=name.querySelector('.linked').getBoundingClientRect();
              const title=name.querySelector('.taskTitle');
              return sign.right>cell.right+1||title.getBoundingClientRect().right>sign.left+1||
                title.scrollWidth>title.clientWidth+1||title.clientWidth<60;
            }).map(e=>e.textContent)""")
            assert not clipped,(width,start,clipped)
        page.close()
    print("PASS visible work points to linked work outside the dates on screen")


def saved(page):
    """The project as this browser stored it, or None before the first edit."""
    return page.evaluate("""() => {
      const raw=Object.entries(localStorage).find(([key])=>key.startsWith('rudi-projects:v1:'))?.[1];
      return raw?JSON.parse(raw):null;
    }""")


def visible_range(page):
    chart=page.locator("#chart")
    return chart.get_attribute("data-range-start"),chart.get_attribute("data-range-end")


def edit_brief(page, finish, button=".saveEdit"):
    page.locator("#projectSettings").click()
    panel=page.locator("#panel")
    panel.get_by_label("Project finish").fill(finish)
    panel.locator(button).click()
    return panel


def check_finish(browser, folder):
    page=open_page(browser,folder,"editor")
    gantt(page)
    assert visible_range(page)==("2026-12-01","2029-02-28")
    # Cancel first: nothing is written.
    edit_brief(page,"2034-12-31",".cancel")
    assert not page.locator("#panel").is_visible()
    assert saved(page) is None and visible_range(page)==("2026-12-01","2029-02-28")
    edit_brief(page,"2034-12-31")
    long=saved(page)
    assert long["version"]==2 and long["plan"]["endDate"]=="2034-12-31"
    assert visible_range(page)==("2026-12-01","2034-12-31")
    # Shortening past saved work names the allowed dates, keeps the form open and saves nothing.
    panel=edit_brief(page,"2028-12-31")
    assert "between 2026-12-01 and 2028-12-31" in panel.locator(".editInfo.warning").inner_text()
    panel.locator(".cancel").click()
    assert saved(page)==long
    panel=edit_brief(page,"2029-02-28")
    assert not panel.is_visible()
    short=saved(page)["plan"]
    assert short=={**long["plan"],"endDate":"2029-02-28"},"Only the finish changed"
    # Zoom, steps and scale belong to the page. They never reach the saved project.
    for choice in ["1","12","60","120","fit"]:
        page.get_by_label("Timeline range").select_option(choice)
    page.get_by_label("Timeline scale").select_option("week")
    page.get_by_label("Timeline range").select_option("12")
    page.get_by_role("button",name="Next period").click()
    assert visible_range(page)==("2027-12-01","2028-11-30")
    assert saved(page)["plan"]==short
    page.reload()
    gantt(page)
    assert visible_range(page)==("2026-12-01","2029-02-28")
    assert saved(page)["plan"]==short
    page.close()
    page=open_page(browser,folder,"short")
    gantt(page)
    assert visible_range(page)==("2026-12-01","2027-02-28")
    job(page,"draft").locator(".name").click()
    page.locator("#panel .taskDetails > summary").click()
    page.locator("#panel").get_by_label("Finish date").fill("2027-01-31")
    page.locator("#panel .saveEdit").click()
    kept=saved(page)
    assert kept["version"]==1 and "endDate" not in kept["plan"]
    page.close()
    print("PASS finish changes, refusal, cancel, reload, zoom and three-month plans")


def check_refusal(browser, folder):
    hidden=[]
    for width,height in [(320,568),(360,640),(390,844),(1280,600),(1280,800)]:
        page=open_page(browser,folder,"editor",width,height)
        panel=edit_brief(page,"2028-12-31")
        message=panel.locator(".editInfo.warning")
        message.wait_for()
        shown=message.evaluate("""async el=>{
          const whole=()=>{
            const box=el.getBoundingClientRect(),bar=el.closest('form').querySelector('.editActions').getBoundingClientRect();
            return box.height>0&&box.top>=0&&box.bottom<=bar.top+1;
          };
          // The panel may scroll smoothly.
          for(let i=0;i<20&&!whole();i++)await new Promise(done=>setTimeout(done,100));
          return whole();
        }""")
        if not shown:
            hidden.append((width,height))
        page.close()
    assert not hidden,hidden
    print("PASS a refused finish always shows its reason")


def check_overview(browser, folder):
    for name,expected in [("editor",["Dec 1, 2026","Feb 29, 2028","Feb 28, 2029"]),("short",[])]:
        for width in [1280,390,320]:
            page=open_page(browser,folder,name,width)
            page.locator("#overviewTab").click()
            assert page.locator(".overviewDate time").all_inner_texts()==expected
            nexts=page.locator(".overviewRow time").all_inner_texts()
            assert nexts and all((", 20" in text)==(name=="editor") for text in nexts),nexts
            assert not page.locator(".overviewRow,.overviewDate").evaluate_all("""rows=>rows.filter(row=>
              row.scrollWidth>row.clientWidth+1||[...row.children].some(e=>e.tagName==='TIME'&&e.getClientRects().length>1))
              .map(e=>e.textContent)"""),width
            page.close()
    print("PASS Overview dates name the year in plans longer than twelve months")


def type_date(page, field, digits):
    """Type like a person. Playwright's fill sets the whole date at once and hides typing faults."""
    box=field.bounding_box()
    field.click(position={"x":12,"y":box["height"]/2})
    page.keyboard.type(digits,delay=30)


def check_typing(browser, folder):
    page=open_page(browser,folder,"short")
    page.locator("#projectSettings").click()
    finish=page.locator("#panel").get_by_label("Project finish")
    type_date(page,finish,"06152030")
    assert finish.input_value()=="2030-06-15",finish.input_value()
    page.locator("#panel .saveEdit").click()
    assert saved(page)["plan"]["endDate"]=="2030-06-15"
    page.locator("#projectSettings").click()
    type_date(page,finish,"0228")
    assert finish.input_value()=="2030-02-28",finish.input_value()
    # A finish deleted by hand is refused. It does not quietly become three months.
    page.locator("#panel .cancel").click()
    page.locator("#projectSettings").click()
    type_date(page,finish,"")
    for _ in range(3):
        page.keyboard.press("Backspace")
        page.keyboard.press("ArrowRight")
    assert finish.input_value()==""
    page.locator("#panel .saveEdit").click()
    expect(page.locator("#panel .editInfo.warning")).to_contain_text("Choose a project finish")
    assert saved(page)["plan"]["endDate"]=="2030-06-15"
    # Moving the start later still limits the earliest finish.
    page.locator("#panel").get_by_label("Starting month").fill("2026-11")
    assert finish.get_attribute("min")=="2026-11-01"
    page.close()
    print("PASS a typed finish keeps every digit")


def drag(page, locator, days):
    box=locator.bounding_box()
    lane=page.locator("#chart .track").first.bounding_box()["width"]
    start,finish=visible_range(page)
    total=page.evaluate("([a,b])=>(Date.parse(b)-Date.parse(a))/864e5+1",[start,finish])
    x,y=box["x"]+box["width"]/2,box["y"]+box["height"]/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+days*lane/total,y,steps=6)
    page.mouse.up()


def check_final_day(browser, folder):
    page=open_page(browser,folder,"editor")
    gantt(page)
    dates=lambda key:next((t["start"],t["end"]) for t in saved(page)["plan"]["tasks"] if t["id"]==key)
    # In Fit, one pixel covers more than a day. Bars still reach the last day and stop there.
    drag(page,job(page,"sites").locator('.grip[data-edge="end"]'),200)
    assert dates("sites")==("2028-03-01","2029-02-28")
    assert all(t["lead"]=="Lead" for t in saved(page)["plan"]["tasks"])
    drag(page,job(page,"accept").locator(".mark"),-60)
    moved=dates("accept")
    assert moved[0]==moved[1] and "2028-12-20"<moved[0]<"2029-01-10",moved
    drag(page,job(page,"accept").locator(".mark"),200)
    assert dates("accept")==("2029-02-28","2029-02-28")
    assert fully_drawn(page,"accept")
    assert not page.locator("#panel").is_visible()
    page.close()
    print("PASS bars and milestones move through the final day")


def check_portfolio(browser, folder):
    page=open_page(browser,folder,"portfolio")
    collapsed=page.locator("#chart button.fold[aria-expanded=false]")
    collapsed.first.wait_for()
    assert collapsed.count()==3
    for group in page.locator("#chart button.fold").all():
        group.click()
    page.locator("#chart .job").first.wait_for()
    assert visible_range(page)==("2026-12-01","2034-12-31")
    page.get_by_role("button",name="All tasks",exact=True).click()
    assert page.locator("#chart .job").count()==16
    assert page.locator(".axislead span").all_text_contents()==["Workstream","Status"]
    assert not page.get_by_label("Filter by role").count()
    workstream=page.get_by_label("Filter by workstream",exact=True)
    workstream.select_option(index=1)
    chosen=workstream.locator("option:checked").inner_text()
    assert set(page.locator(".job:visible .workstreamLabel").all_inner_texts())=={chosen}
    workstream.select_option(index=0)
    for key in ["p0t0","p1t0","p2t0"]:
        assert job(page,key).locator(".mark").is_visible(),key
    page.get_by_role("button",name="Milestones",exact=True).click()
    assert page.locator("#chart .job").count()==4
    for row in page.locator("#chart .job").all():
        assert fully_drawn(page,row.get_attribute("data-task"))
    page.get_by_label("Timeline range").select_option("36")
    assert visible_range(page)==("2026-12-01","2029-11-30")
    assert "Dec 31, 2034 ›" in page.locator("#chart").inner_text()
    assert page.locator(".linked").count()==0
    page.get_by_role("button",name="Fit portfolio",exact=True).click()
    assert visible_range(page)==("2026-12-01","2034-12-31")
    page.close()
    print("PASS portfolio with three-month, 27-month and eight-year projects")


with TemporaryDirectory() as temporary, sync_playwright() as playwright:
    folder=Path(temporary)
    run(["node","--input-type=module","-e",source,str(folder)],cwd=root,check=True)
    browser=launch_chrome(playwright)
    check_edges(browser,folder)
    check_links(browser,folder)
    check_finish(browser,folder)
    check_typing(browser,folder)
    check_refusal(browser,folder)
    check_overview(browser,folder)
    check_final_day(browser,folder)
    check_portfolio(browser,folder)
    assert not errors,errors
    browser.close()
