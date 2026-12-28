"""Open Chrome or WebKit for the browser checks."""
import os
import sys
from pathlib import Path

mac_chrome = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")


def launch_chrome(playwright):
    if sys.platform != "darwin" or not mac_chrome.exists():
        # Playwright explains how to install Chrome when it is missing.
        return playwright.chromium.launch(channel="chrome")
    if Path(playwright.chromium.executable_path).exists():
        # macOS treats a hidden test copy of Google Chrome as the open app, so the Dock icon
        # opens no window. Playwright's own Chromium is a separate app.
        return playwright.chromium.launch(channel="chromium")
    return playwright.chromium.launch(channel="chrome", executable_path=Path(__file__).with_name("chrome.sh"),
                                      env={**os.environ, "PROJECTS_TEST_CHROME": str(mac_chrome)})


def launch_webkit(playwright):
    """Use Playwright's WebKit runtime with touch contexts for tablet checks."""
    return playwright.webkit.launch()
