"""Run the public gallery with its Pages response headers, or verify the deployed origin."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
import sys
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
online=len(sys.argv)>1
origin=sys.argv[1].rstrip("/") if online else "https://gallery.test"
assert origin.startswith("https://")
errors=[]

def open_gallery(browser, files, width):
    page=browser.new_page(viewport={"width":width,"height":820},has_touch=True)
    page.set_default_timeout(6500)
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("console",lambda msg:errors.append(msg.text[:160]) if msg.type=="error" else None)
    def route(request):
        url=request.request.url
        if request.request.method!="GET" or url.split("?")[0]!=origin+"/":
            errors.append("Unexpected request to "+urlsplit(url).path)
            return request.abort()
        if online:
            return request.continue_()
        headers=dict(line.strip().split(": ",1) for line in (files/"_headers").read_text().splitlines()[1:])
        request.fulfill(path=files/"index.html",headers=headers,content_type="text/html; charset=utf-8")
    page.route("**/*",route)
    reply=page.goto(origin+"/")
    assert reply.status==200 and page.url==origin+"/"
    assert "connect-src 'none'" in reply.headers["content-security-policy"]
    assert page.locator(".exampleGrid a").count()==3, errors
    return page

def exercise(page):
    f=page.locator
    page.get_by_role("link",name="Open campaign example").click()
    assert f(".followRow").count()==3
    assert "Drew Bell" in f(".followRow").first.inner_text()
    for width in (1280,900,780,681,390,320):
        page.set_viewport_size({"width":width,"height":800})
        for key in ("overview","prospects","sequences","pipeline"):
            f("#"+key+"Tab").click()
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
            assert f(".screen:visible").evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(width,key)
            if key!="overview":
                assert f("tbody tr.recordLine").count()==(2 if key=="sequences" else 4)
                assert f("tbody tr").evaluate_all("""rows=>rows.every(row=>{
                    const outer=row.getBoundingClientRect()
                    return [...row.cells].every(c=>{
                      const r=c.getBoundingClientRect()
                      return !r.width || r.left>=outer.left-1 && r.right<=outer.right+1
                    })
                })"""),(width,key)
    assert not f(".stageBar").count()
    stage=page.get_by_label("All stages",exact=True)
    assert "Qualified (2)" in stage.inner_text()
    stage.select_option("Qualified")
    assert f("tr.recordLine").count()==2
    stage.select_option("")
    page.get_by_label("Stage for Robin Ellis").select_option("Do not contact")
    f("#overviewTab").click()
    assert f(".followRow b").all_inner_texts()==["Drew Bell","Sky Miller","Avery Chen"]
    f("#prospectsTab").click()
    page.get_by_role("button",name="View draft for Robin Ellis").click()
    assert "Do not contact" in f("#panel").inner_text()
    page.keyboard.press("Escape")
    f("#sequencesTab").click()
    assert "Do not contact" in f(".sequences tbody").inner_text()
    page.get_by_label("Search sequences").fill("Avery")
    assert f("tr.recordLine").count()==1
    page.reload()
    f("#pipelineTab").click()
    assert page.get_by_label("Stage for Robin Ellis").input_value()=="Do not contact"
    print("PASS campaign tables, filters, follow-ups, draft warning and local persistence")

def check_isolation(browser,files,first):
    page=open_gallery(browser,files,390)
    for kind,tab in (("project","library"),("role","list"),("campaign","pipeline")):
        page.get_by_role("link",name="Open "+kind+" example").click()
        page.locator("#"+tab+"Tab").click()
        assert page.locator("#"+tab+"Tab").get_attribute("aria-pressed")=="true"
        if kind=="campaign":
            assert page.get_by_label("Stage for Robin Ellis").input_value()=="Qualified"
        page.locator("#backToExamples").click()
    for confirm in (False,True):
        first.locator("#moreActions summary").click()
        first.once("dialog",lambda d:d.accept() if confirm else d.dismiss())
        first.get_by_role("button",name="Reset this example").click()
        if confirm:
            first.locator(".followRow").first.wait_for()
            first.locator("#pipelineTab").click()
        assert first.get_by_label("Stage for Robin Ellis").input_value()==("Qualified" if confirm else "Do not contact")
    print("PASS separate anonymous sessions, three examples, reset and cancel")

with TemporaryDirectory() as temp,sync_playwright() as pw:
    files=Path(temp)/"site"
    if not online:
        run(["node","scripts/package-demo.mjs",files],cwd=root,check=True)
        assert sorted(f.name for f in files.iterdir())==["404.html","_headers","index.html"]
        assert (files/"index.html").read_bytes()==(root/"index.html").read_bytes()
    browser=pw.chromium.launch(channel="chrome")
    first=open_gallery(browser,files,390)
    exercise(first)
    check_isolation(browser,files,first)
    assert not errors,errors
    browser.close()
    print("PASS static public demo with no outbound requests or script errors")
