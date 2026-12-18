#!/bin/zsh
set -eu
cd "${0:A:h}"
if [[ -z "${RUDI_PROJECTS_DIR:-}" ]]; then
  read -r "RUDI_PROJECTS_DIR?Private plan folder (absolute path): "
fi
[[ "$RUDI_PROJECTS_DIR" = /* && -d "$RUDI_PROJECTS_DIR" ]] || { echo "Select an existing plan folder."; exit 1; }
command -v node >/dev/null || { echo "Install Node 24 first."; exit 1; }
read -r "planid?Plan ID (example: hiring-pilot): "
[[ -n "$planid" ]] || exit 0
echo "Leave this terminal open while editing. Press Control-C to stop."
exec node scripts/projects.mjs serve "$planid" --dir "$RUDI_PROJECTS_DIR" --open
