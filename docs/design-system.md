# RUDI Workspace design guidelines

Use this guide for product screens, previews and reviews. The reference is
Workspace 0.9.27. Let names, work and decisions carry the most visual weight.
Keep the page continuous, with aligned columns, clear headings and quiet rules.

## Start with the closest working screen

| Need | Reuse |
| --- | --- |
| Page shell and tabs | [Dashboard](../cloudflare/dashboard.css) and [workspace header](../cloudflare/workspace-page.html). Keep the wordmark, account menu and active tab underline. |
| Actions and fields | [Button sizes](../src/controls.css), [native selects](../src/select.css) and [editor styles](../src/design-system.css). |
| Directory and assignment lists | [Initiative Team table](../src/team-table.css) and [its interactions](../src/team-table.mjs). |
| Inline editing and tablet layouts | [Portfolio](../cloudflare/dashboard-portfolio.css). Use the status picker, compact list and row menu as references. |
| Dashboard sections and settings | [Overview](../cloudflare/dashboard-overview.css) and [Settings](../cloudflare/dashboard-settings.mjs). Use section headings, dividers and inline actions. |

Before introducing a pattern, name the existing component you tried and the
specific need it could not meet. Prefer a local adjustment to shared styles
when only one screen needs a change. Preserve brand overrides, approved logos,
and the visible and accessible behavior of shared controls.

## Layout and typography

- Keep the header, tabs, toolbar and first column on the same left edge. Use
  the shell's existing width and gutters. An active tab already names the page.
  Keep the accessible heading without repeating it as a large title.
- Use one compact toolbar where space allows. Keep related controls together.
  Use **4 px** for close pairs, **8 px** between actions, **12 px** for filters,
  **16 px** between groups, **24 px** for sections and **32 px** for major
  regions. These are spacing defaults. Preserve a shared component's own
  spacing and avoid compounding margins across nested containers.
- Use the existing IBM Plex Sans and system fallback stack. Use sentence case,
  tabular numerals for aligned values and existing icons for actions.
  Reserve large figures for a meaningful summary.
- Separate sections with whitespace and thin horizontal rules. Avoid a grid
  of cards, nested panels, decorative badges and shadows on ordinary content.
  Use elevation for menus, dialogs and drawers.

| Text | Size in px | Weight |
| --- | --- | --- |
| Section heading | 18–19 | 600 |
| Body | 15 | 400 |
| Table value | 14 | 400 |
| Name or key value | 14 | 550–600 |
| Navigation | 13–14 | 500–600 |
| Button or dropdown | 13 | 400 for values, 500–600 for actions |
| Table heading | 12–13 | 550 |
| Supporting text | 12–13 | 400 |

Use the nearest existing variables from [layout](../src/layout.css) and the
dashboard. Default colors are page `#FBF8F1`, paper `#FFFDF8`, ink `#0F1115`,
secondary text `#50575C`, dividers `#E6E4DE` and subtle fill `#F2F0EA`.
Use teal `#196F65` for links, selected tabs and dashboard actions, and navy
`#17243A` for the existing primary form action. Preserve the shell's own
ink and paper variants. Pair status color with text or a recognizable symbol.

## Buttons, dropdowns and tables

- Give each area at most one prominent action. Use short teal text actions
  for secondary work and the existing More menu for occasional row actions.
  Keep destructive actions explicit. Give icon buttons accessible names.
- Use `--control-compact`, `--control` and `--control-primary` for **28, 32
  and 36 px** desktop targets. The shared radius is **6 px**. Icons are
  **16 px** on desktop and **18 px** on touch. Give touch controls an
  effective **44 × 44 px** target. Keep an obvious keyboard focus indicator.
- Use labeled native selects with the shared chevron and neutral 1 px outline.
  A standard field is **32 px** tall on desktop. On iPad it looks **36 px**
  tall inside a **44 px** target with 14 px text. Preserve the invisible
  clickable area. Use Portfolio's quiet text and chevron for editable cells.
  Show a plain value for a read-only cell.
- Use aligned sortable headers, thin row dividers and no vertical gridlines.
  Start with **34 px** standard headings and **42 px** compact rows on desktop.
  Allow more room for sortable controls, secondary lines and touch targets.
  Preserve full names and make long values available on tap and by keyboard.

## Applying this to the dashboard

- **Team** shows each verified profile once. Never infer identity from a name.
  For multiple initiatives, summarize the count and reveal assignments on
  demand. Keep each short role, group and supervisor with its initiative.
  Put longer responsibilities in the editor. A role never grants access.
- **Overview** prioritizes Needs attention, Active teams, recent and upcoming
  milestones, and Portfolio. Use flat lists and section links. Keep background
  activity out of the main view.
- **Settings** groups related controls under clear headings. Keep profiles,
  business units, team labels and permissions distinct. Preserve existing
  entry points and avoid adding another permanent navigation level.

## Review before handoff

Use synthetic data. Compare with the reference screen side by side. Check
desktop, iPad portrait and landscape (768 × 1024 and 1180 × 820), split view
and a narrow phone. Collapse secondary controls before reducing type size.
Keep the first useful row near the tabs. Check for clipping, accidental page
scrolling, overlapping targets and columns that lose their labels.

Exercise filtering, sorting, keyboard focus, tapping, cancellation, empty
results, errors and recovery as applicable. Include a long role, a person on
several initiatives and a supervised agent. For application changes, run
`python3 -B test/select_controls.py`, `python3 -B test/design.py` and the
[relevant journey checks](../README.md#development). Report device testing
and browser emulation separately. Keep previews isolated from live data.
