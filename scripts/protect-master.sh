#!/usr/bin/env bash
# One-off repository setting, kept here so it is reviewed like code: protect
# master. GitHub does not read this file; run it once, by hand, after ci.yml
# from this commit has run on master (the check names below must exist).
#
#   - a pull request merges only when the three ci.yml jobs are green
#   - nobody force-pushes or deletes master
#   - admins can still push straight to master (version bumps). Set
#     enforce_admins to true to close that door as well.
#
# It only ever adds protection: if master already has rules it stops, so it
# cannot replace stricter ones with these.
#
# Usage: bash scripts/protect-master.sh [owner/repo]
set -euo pipefail

repo="${1:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"

if gh api "repos/$repo/branches/master/protection" >/dev/null 2>&1; then
  echo "master on $repo is already protected; leaving its rules alone." >&2
  echo "Review them under Settings > Branches." >&2
  exit 1
fi

gh api --method PUT "repos/$repo/branches/master/protection" --input - <<'JSON'
{
  "required_status_checks": {
    "strict": false,
    "checks": [
      { "context": "lint + unit tests" },
      { "context": "android unit tests" },
      { "context": "ios unit tests" }
    ]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON

echo "master on $repo is protected."
