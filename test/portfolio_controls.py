"""Follow the visible Portfolio controls in desktop and compact layouts."""


def view_sheet(page):
    page.locator(".viewPicker").click()
    return page.get_by_role("dialog", name="Portfolio view")


def choose_type(page, title):
    page.locator(".portfolioHeading").wait_for()
    if page.locator(".viewPicker").is_visible():
        sheet = view_sheet(page)
        sheet.get_by_label("Initiative type").select_option("portfolio" if title == "All Initiatives" else title.lower())
        sheet.locator('[type="submit"]').click()
    else:
        page.get_by_role("navigation", name="Initiative type").get_by_role("link", name=title, exact=True).click()


def open_gantt(page):
    page.locator(".portfolioHeading").wait_for()
    if page.locator(".viewPicker").is_visible():
        view_sheet(page).get_by_role("link", name="Portfolio Gantt", exact=False).click()
    else:
        page.get_by_role("link", name="Portfolio Gantt").click()
