#!/bin/sh
# Chrome starts its updater on macOS. The updater inherits Chrome's output and outlives it,
# so Playwright would wait minutes for that output to close. Used by browser.py.
exec "$PROJECTS_TEST_CHROME" "$@" >/dev/null 2>&1
