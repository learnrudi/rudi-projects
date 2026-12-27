"""Drive the real Library UI against synthetic documents with no external requests."""
import base64
import io
import json
import sys
import zipfile
from pathlib import Path
from subprocess import check_output
from playwright.sync_api import sync_playwright

from browser import launch_chrome

origin = "https://studio.learnrudi.com"
guide = origin + "/studio/library/guide.pdf"


def archive(parts):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as files:
        for name, xml in parts.items():
            files.writestr(name, xml)
    return data.getvalue()


def exercise(browser):
    ctx = browser.new_context()
    ctx.set_default_timeout(11000)
    page = ctx.new_page()
    page.set_content("<main style='padding:5em;font:22px sans-serif;color:#18524f'><h1>Studio guide</h1><a href='https://example.org/guide'>Project review · January 2027</a></main><section style='break-before:page;padding:5em;font:22px sans-serif'>Project budget · February 2027</section>")
    pdf = page.pdf()
    files = {
        "Studio.pdf": pdf,
        "Notes.md": b"<script>throw Error(1)</script>\n# Notes",
        "Icon.png": base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),
        "Plan.docx": archive({"word/document.xml": '<w:p xmlns:w="urn:word"><w:r><w:t>Proposal</w:t></w:r></w:p>'}),
        "Slides.pptx": archive({"ppt/slides/slide1.xml": "<p><t>Project deck</t></p>"}),
        "Data.xlsx": archive({"xl/sharedStrings.xml": "<sst><si><t>Review</t></si></sst>",
                              "xl/worksheets/sheet1.xml": '<row><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row>'}),
        "Invalid.pdf": b"<html>not a PDF</html>",
        "Invalid.docx": archive({"word/document.xml": '<!DOCTYPE p><p><t>Unsafe</t></p>'}),
    }
    pages = json.loads(check_output(["node", "--input-type=module", "-e", """
      import {readFileSync} from "node:fs";
      import {build} from "./scripts/package.mjs";
      import {page} from "./src/shell.mjs";
      import {reviewTabs} from "./src/visibility.mjs";
      import {createPlan,encodePlan} from "./src/plan.mjs";
      const plan=createPlan("Studio","2027-01");
      const items=Object.entries(JSON.parse(readFileSync(0))).map(([filename,data],i)=>
        ({id:"file"+i,filename,title:filename,data}));
      plan.library={folders:[],items};
      const owner=build({mode:"editor",snapshot:encodePlan(plan,"studio")});
      const reviewed={client:"Studio",title:"Project review",period:"Q1",updated:"2027-01-01",
        first:"2027-01-01",last:"2027-03-31",tabs:reviewTabs({}),groups:[],rows:[],meetings:[],objective:"",
        workspace:{team:[],documents:[{title:"Guide to accessible technology and classroom resources",url:"https://studio.learnrudi.com/studio/library/guide.pdf"},
          {title:"Provider",url:"https://example.org/other.pdf"}]}};
      process.stdout.write(JSON.stringify({owner,portal:page({reviewed,portal:true,hostedPDF:true})}));
    """], input=json.dumps({k: base64.b64encode(v).decode() for k, v in files.items()}).encode()))
    issues, downloads, requests, engines = [], [], [], []
    engine = base64.b64encode(Path("assets/pdfjs.gz").read_bytes())
    page.on("pageerror", lambda e: issues.append(str(e)))
    page.on("console", lambda m: issues.append(m.text) if "Content Security Policy" in m.text else None)
    page.on("download", lambda d: downloads.append(d.suggested_filename))
    status = 200

    def handle(route):
        url = route.request.url
        if route.request.headers.get("accept") == "application/vnd.rudi.pdf-engine":
            engines.append(url)
            return route.fulfill(content_type="application/vnd.rudi.pdf-engine", body=engine)
        if url == guide:
            requests.append(url)
            if status == 302:
                return route.fulfill(status=302, headers={"Location": "https://example.org/sign-in"})
            return route.fulfill(status=status, content_type="application/pdf", body=pdf if status == 200 else b"")
        for name, html in pages.items():
            if url == origin + "/" + name:
                return route.fulfill(content_type="text/html", body=html, headers={
                    "Content-Security-Policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"})
        issues.append(url)
        return route.abort()

    ctx.route("http*://**/*", handle)
    dialog = page.locator("dialog.filePreview")
    close = dialog.locator(".previewClose")
    download = dialog.locator(".previewDownload")
    new_tab = dialog.locator(".previewOpen")

    def preview(name):
        page.get_by_role("button", name="Preview " + name, exact=True).click()
        dialog.wait_for()
        assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth")

    def save(name, expected):
        with page.expect_download() as event:
            download.click()
        assert event.value.suggested_filename == name
        assert event.value.path().read_bytes() == expected

    page.goto(origin + "/owner")
    page.locator("#libraryTab").click()
    grid = page.get_by_role("button", name="Grid view", exact=True)
    listing = page.get_by_role("button", name="List view", exact=True)
    cards = page.locator(".documentGrid")
    assert listing.get_attribute("aria-pressed") == "true"
    grid.click()
    cards.locator(".cardImage").wait_for()
    cards.get_by_label("Preview Invalid.pdf").scroll_into_view_if_needed()
    cards.locator(".cardThumb[role=status]").wait_for()
    pdf_thumb = cards.get_by_label("Preview Studio.pdf").locator("canvas")
    pdf_thumb.wait_for()
    assert pdf_thumb.evaluate("el=>getComputedStyle(el).clipPath!=='none'")
    assert cards.locator(".cardImage").evaluate("el=>getComputedStyle(el).clipPath==='none'")
    more = page.get_by_role("button", name="Options for Studio.pdf")
    more.click()
    assert cards.get_by_role("button", name="Edit", exact=True).is_visible()
    more.click()
    cards.locator(".cardMenu:popover-open").wait_for(state="hidden")
    page.reload()
    cards.wait_for()
    listing.click()
    page.get_by_role("button", name="Notes.md", exact=True).click()
    assert dialog.locator("pre").text_content() == files["Notes.md"].decode()
    assert not dialog.locator("script").count()
    with ctx.expect_page() as popup:
        new_tab.click()
    assert popup.value.locator("body").inner_text() == files["Notes.md"].decode()
    popup.value.close()
    assert not downloads
    page.keyboard.press("Escape")
    dialog.wait_for(state="detached")
    preview("Icon.png")
    page.wait_for_function("document.querySelector('.previewImage')?.naturalWidth===1")
    close.click()
    for name, content in [("Plan.docx", "Proposal"), ("Slides.pptx", "Slide 1\nProject deck"),
                          ("Data.xlsx", "Sheet 1\nA1  Review\tB1  42")]:
        preview(name)
        assert dialog.locator(".officePage").text_content().replace(" ", "") == "".join(content.split())
        if name == "Data.xlsx":
            assert dialog.locator(".officePage td").count() == 2
        save(name, files[name])
        close.click()
    for name in ["Invalid.pdf", "Invalid.docx"]:
        preview(name)
        dialog.get_by_text("Preview unavailable", exact=False).wait_for()
        assert new_tab.is_hidden() and download.is_visible()
        close.click()
    preview("Studio.pdf")
    dialog.locator('.pdfPaper canvas[data-rendered]').first.wait_for()
    assert not engines
    assert dialog.locator(".pdfPaper canvas").first.evaluate("el=>getComputedStyle(el).clipPath==='none'")
    link=dialog.locator(".pdfLink").first
    assert link.get_attribute("href") == "https://example.org/guide"
    assert link.get_attribute("rel") == "noopener noreferrer"
    assert dialog.locator(".pdfThumbnail").count() == 2
    dialog.get_by_label("Go to page 2").click()
    assert dialog.get_by_label("Page number").input_value() == "2"
    dialog.get_by_label("Previous page").click()
    dialog.get_by_label("Zoom in").click()
    dialog.get_by_label("Fit width").click()
    dialog.get_by_label("Fit page").click()
    dialog.get_by_label("Full screen", exact=True).click()
    assert dialog.evaluate("el=>el.offsetWidth===innerWidth")
    dialog.get_by_role("button",name="Find in PDF").click()
    dialog.locator(".pdfFind input").fill("budget")
    dialog.locator(".pdfText mark").first.wait_for()
    assert dialog.get_by_label("Page number").input_value() == "2"
    dialog.locator(".pdfFind input").fill("missing")
    dialog.get_by_text("No matches").wait_for()
    page.keyboard.press("Escape")
    assert dialog.is_visible()
    dialog.get_by_label("Next file").click()
    assert dialog.locator("pre").text_content() == files["Notes.md"].decode()
    page.keyboard.press("ArrowLeft")
    dialog.locator('.pdfPaper canvas[data-rendered]').first.wait_for()
    save("Studio.pdf", pdf)
    close.click()
    print("PASS local previews, new tab, safe Office text, original downloads and invalid data")
    page.goto(origin + "/portal")
    page.locator("#libraryTab").click()
    assert page.locator('#records a').get_attribute("href") == "https://example.org/other.pdf"
    assert page.locator(".librarySwitch button").evaluate_all("els=>els.map(b=>b.dataset.view)") == ["list", "grid"]
    assert grid.get_attribute("aria-pressed") == "true"
    cards.locator("canvas").wait_for()
    search = page.get_by_label("Search library")
    search.fill("Provider")
    assert not cards.locator("canvas").count()
    search.fill("guide.pdf")
    assert cards.locator("canvas").is_visible() and not cards.locator("a").count()
    search.clear()
    assert requests == [guide]
    page.get_by_role("button", name="Options for Guide").click()
    menu = cards.locator(".cardMenu:popover-open")
    assert menu.locator("button").all_text_contents() == ["Open preview", "Download"]
    assert not menu.locator("select").count()
    page.keyboard.press("Escape")
    for width in (1120, 320):
        page.set_viewport_size({"width": width, "height": 740})
        assert cards.evaluate("""grid => [...grid.children].every(item => {
            const thumb = item.querySelector('.cardThumb').getBoundingClientRect();
            const title = item.querySelector('.cardTitle').getBoundingClientRect();
            const menu = item.querySelector('.cardOptions')?.getBoundingClientRect();
            const header = item.querySelector('.fileLine').getBoundingClientRect();
            return title.bottom <= thumb.top + 1 && (!menu || (menu.bottom <= thumb.top + 1 &&
                title.right <= menu.left + 1 && Math.abs(menu.top+menu.height/2-header.top-header.height/2)<1));
        })""")
        assert page.locator(".libraryFilters").evaluate("""bar => {
            const search = bar.querySelector("input").getBoundingClientRect();
            const controls = bar.querySelectorAll(".librarySwitch button");
            return bar.scrollWidth <= bar.clientWidth && [...controls].every(button => {
                const box = button.getBoundingClientRect();
                return Math.abs(search.bottom - box.bottom) < 1 &&
                    Math.abs(search.top - box.top) < 1 &&
                    (innerWidth > 680 || (box.width >= 44 && box.height >= 44));
            });
        }""")
        filters = page.get_by_role("button", name="Filters", exact=True)
        kind = page.get_by_label("Filter by document type")
        if width == 320:
            assert cards.evaluate("el=>el.scrollWidth<=el.clientWidth && el.children[0].offsetTop===el.children[1].offsetTop")
            assert filters.is_visible() and kind.is_hidden()
            filters.click()
            assert kind.is_visible()
            page.keyboard.press("Escape")
            assert kind.is_hidden()
        else:
            assert filters.is_hidden() and kind.is_visible()
        preview("Guide to accessible technology and classroom resources")
        dialog.locator('.pdfPaper canvas[data-rendered]').first.wait_for()
        assert new_tab.get_attribute("href") == guide and new_tab.get_attribute("target") == "_blank"
        assert not dialog.locator("iframe").count()
        # A long title must not make the implicit grid column wider than the phone.
        assert dialog.evaluate("""d => {
            const right = Math.min(innerWidth, d.getBoundingClientRect().right);
            const elements = d.querySelectorAll('.previewBar, .pdfTools, .previewBar :is(button,a), .pdfTools button, .pdfPaper');
            return d.scrollWidth <= d.clientWidth && [...elements].every(el => {
                const box = el.getBoundingClientRect();
                return box.left >= -1 && box.right <= right + 1;
            });
        }"""), width
        assert dialog.locator(".pdfTools").evaluate("el=>el.scrollWidth<=el.clientWidth")
        assert engines == [origin + "/portal"]
        assert dialog.locator(".pdfPaper").count() == 2
        if width == 320:
            assert dialog.locator(".previewBar").bounding_box()["height"] < 60
            assert dialog.locator(".pdfPaper").first.bounding_box()["y"] < 115
            dialog.locator(".pdfScroll").evaluate("el=>el.scrollTop=110")
            dialog.locator(".previewPDF.reading").wait_for()
            dialog.locator(".pdfScroll").evaluate("el=>el.scrollTop=0")
            dialog.locator(".previewPDF.reading").wait_for(state="hidden")
            dialog.get_by_label("Page thumbnails").click()
            dialog.get_by_label("Go to page 2").click()
            assert dialog.locator(".pdfRail").is_hidden()
            dialog.get_by_label("Page number").fill("1")
            page.keyboard.press("Enter")
        assert dialog.locator(".previewBar").evaluate("b=>b.scrollWidth<=b.clientWidth")
        if len(sys.argv) > 1:
            page.wait_for_timeout(300)
            page.screenshot(path=Path(sys.argv[1]) / ("preview-" + str(width) + ".png"))
        assert len(downloads) == 4 + int(width == 320)
        if width == 1120:
            with ctx.expect_page() as tab:
                new_tab.click()
            tab.value.wait_for_url(guide, wait_until="commit")
            tab.value.close()
        save("guide.pdf", pdf)
        close.click()
    assert len(requests) == 6
    preview("Guide to accessible technology and classroom resources")
    dialog.locator('.pdfPaper canvas[data-rendered]').first.wait_for()
    status = 403
    download.click()
    dialog.get_by_text("Unable to open", exact=False).wait_for()
    assert new_tab.is_hidden() and download.is_hidden() and len(downloads) == 6
    close.click()
    cards.locator(".cardThumb[role=status]").wait_for()
    assert not cards.locator("canvas").count()
    listing.click()
    page.reload()
    rows = page.locator(".fileRows")
    rows.wait_for()
    assert rows.locator("tbody tr").count() == 2
    assert rows.locator("a").get_attribute("rel") == "noopener noreferrer"
    rows.get_by_label("Options for Guide").click()
    assert rows.locator(".cardMenu:popover-open button").all_text_contents() == ["Open preview", "Download"]
    page.keyboard.press("Escape")
    assert listing.get_attribute("aria-pressed") == "true"
    grid.click()
    cards.locator(".cardThumb[role=status]").wait_for()
    print("PASS grid thumbnails, layout choices, mobile controls and denied thumbnail removal")
    for status in (403, 302):
        preview("Guide to accessible technology and classroom resources")
        dialog.get_by_text("Unable to open", exact=False).wait_for()
        assert download.is_hidden() and new_tab.is_hidden() and not dialog.locator("iframe").count()
        close.click()
    assert not issues, issues
    print("PASS protected PDFs, mobile fit, external links, revoked access and redirect denial")
    ctx.close()


with sync_playwright() as playwright:
    browser = launch_chrome(playwright)
    exercise(browser)
    browser.close()
