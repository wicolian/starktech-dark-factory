#!/usr/bin/env bash
# Repository hygiene at one commit: credentials, build artefacts, nested git repos, symlinks,
# local absolute paths, and frozen folders unchanged (FREEZE lines: "<folder> <tree-hash>").
# Usage: repo_check.sh <repo> [<commit>]
set -uo pipefail
R=$(cd "$1" && pwd); REV=${2:-HEAD}; FAIL=0
say() { echo "{\"check\":\"$1\",\"ok\":$2${3:+,\"detail\":$3}}"; [ "$2" = true ] || FAIL=1; }
files=$(git -C "$R" ls-tree -r --name-only "$REV")
hits=$(git -C "$R" grep -I -n -E '(sk-[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|xox[abp]-[0-9A-Za-z-]{10,}|band_u_[0-9A-Za-z]{10,}|sk-or-v1-[a-f0-9]{20,})' "$REV" -- . ':!room*.json' | head -5)
[ -z "$hits" ] && say secrets true || say secrets false "$(printf '%s' "$hits" | python3 -c 'import json,sys;print(json.dumps(sys.stdin.read()[:400]))')"
art=$(echo "$files" | grep -E '(__pycache__/|\.pyc$|node_modules/|\.DS_Store$|/dist/|\.sqlite3?$|\.db$|\.log$)' | head -5)
[ -z "$art" ] && say artefacts true || say artefacts false "\"$(echo $art)\""
nested=$(git -C "$R" ls-tree -r "$REV" | awk '$2=="commit"{print $4}' | head -5)
[ -z "$nested" ] && say nested_git true || say nested_git false "\"$(echo $nested)\""
links=$(git -C "$R" ls-tree -r "$REV" | awk '$1=="120000"{print $4}' | head -5)
[ -z "$links" ] && say symlinks true || say symlinks false "\"$(echo $links)\""
paths=$(git -C "$R" grep -I -l -E '/(Users|home)/[a-z][a-z0-9_-]+/' "$REV" -- . ':!room*.json' ':!usage.json' ':!NOTES.md' ':!LEARNING.md' | head -5)
[ -z "$paths" ] && say local_paths true || say local_paths false "\"$(echo $paths)\""
if git -C "$R" cat-file -e "$REV:FREEZE" 2>/dev/null; then
  bad=""
  while read -r folder hash; do
    [ -z "$folder" ] && continue
    now=$(git -C "$R" rev-parse "$REV:$folder" 2>/dev/null)
    [ "$now" = "$hash" ] || bad="$bad $folder"
  done < <(git -C "$R" show "$REV:FREEZE")
  [ -z "$bad" ] && say frozen true || say frozen false "\"changed:$bad\""
fi
exit $FAIL
