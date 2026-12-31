"""Only serve content-addressed public demo scripts from the expected origin."""
import re
from urllib.parse import urlsplit


def demo_script(route, origin, folder):
    url = route.request.url
    path = urlsplit(url).path
    if route.request.method != "GET" or url != origin + path or not re.fullmatch(r"/demo-[0-9a-f]{64}\.js", path):
        return False
    if folder is None:
        route.continue_()
    else:
        route.fulfill(path=folder/path[1:], content_type="application/javascript; charset=utf-8")
    return True
