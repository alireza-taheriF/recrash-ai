#!/bin/sh
# Usage from the repository root: sh scripts/start-agent.sh 01 origin/main
set -eu
id=${1:-}
base=${2:-HEAD}
case "$id" in
  0[0-9]|1[0-5]) ;;
  *) echo "Choose one assignment from 00 to 15" >&2; exit 2 ;;
esac
sha=$(git rev-parse --verify --end-of-options "$base^{commit}")
git cat-file -e "$sha:docs/agents/$id.md"
short=$(git rev-parse --short "$sha")
dir="../recrash-$id-$short"
branch="agent/$id-$short"
git worktree add -b "$branch" "$dir" "$sha"
printf 'Open %s in a separate agent session. Read AGENTS.md and docs/agents/%s.md. Run npm ci in that directory.\n' "$dir" "$id"
