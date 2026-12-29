"""Render the same approved PNG on the light portal and dark initiative headers."""
import json
from pathlib import Path
from subprocess import check_output
from playwright.sync_api import expect, sync_playwright
from browser import launch_chrome, launch_webkit

ROOT = Path(__file__).resolve().parents[1]
PAGES = """
import {portalFixture,owner,guest} from "./cloudflare/portal-fixture.mjs";
import {readFileSync} from "node:fs";
const f=await portalFixture({logo:readFileSync(0,"utf8")});
try{
  if(!(await f.grant({sendInvite:false})).ok)throw Error("Fixture grant failed");
  const pages={};
  for(const [path,user,aud] of [
    ["/projects/",owner,"owner"],["/workspace/home",f.viewers[0],"view"],
    ["/shared/",guest,"guest"],[f.view,f.viewers[0],"view"],[f.editor,owner,"owner"]
  ]){
    const res=await f.send(path,user,undefined,aud);
    if(res.status!==200)throw Error("Unexpected portal response");
    pages[f.origin+path]={body:await res.text(),headers:Object.fromEntries(res.headers)};
  }
  console.log(JSON.stringify(pages));
}finally{await f.dispose()}
"""

# Transparent space, white lettering, a colored detail and a translucent edge.
MARK = """() => {
    const canvas=document.createElement('canvas');
    canvas.width=80;
    canvas.height=28;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';
    ctx.fillRect(4,3,60,22);
    ctx.fillStyle='#ba4299';
    ctx.fillRect(64,3,12,22);
    ctx.fillStyle='rgba(255,255,255,0.5)';
    ctx.fillRect(3,3,1,22);
    return canvas.toDataURL();
}"""
SAMPLE = """async img => {
    await img.decode();
    const canvas=document.createElement("canvas");
    const ctx=canvas.getContext("2d");
    ctx.drawImage(img,0,0);
    return [0,8,68,3].map(x=>Array.from(ctx.getImageData(x,10,1,1).data));
}"""


def verify(browser, pages, logo):
    page = browser.new_page(service_workers="block")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.fulfill(**pages[route.request.url])
               if route.request.url in pages else route.abort())
    for url in pages:
        page.goto(url)
        if url.endswith(("/projects/", "/workspace/home", "/shared/")):
            image = page.locator(".workspaceLink img")
            expect(image).to_have_attribute("alt", "Example Studio")
            expect(image).not_to_have_attribute("src", logo)
            clear, ink, accent, edge = image.evaluate(SAMPLE)
            assert clear[3] == 0 and 126 <= edge[3] <= 129
            assert ink == [33, 54, 80, 255] and accent == [186, 66, 153, 255]
            for width in (320, 390, 820, 1180):
                page.set_viewport_size({"width": width, "height": 800})
                assert page.evaluate("""() => document.documentElement.scrollWidth <= innerWidth + 1 &&
                    document.querySelector('.workspaceLink').getBoundingClientRect().right <=
                    document.querySelector('#accountMenu').getBoundingClientRect().left + 1""")
        else:
            expect(page.locator("#companyLogo")).to_have_attribute("src", logo)
    assert not errors, errors
    browser.close()


with sync_playwright() as pw:
    chrome = launch_chrome(pw)
    sample = chrome.new_page()
    logo = sample.evaluate(MARK)
    sample.close()
    pages = json.loads(check_output(["node", "--eval", PAGES],
                                   input=logo, text=True, cwd=ROOT))
    verify(chrome, pages, logo)
    verify(launch_webkit(pw), pages, logo)
    print("PASS portal wordmark contrast, color, transparency and original initiative headers")
