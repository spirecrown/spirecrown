#!/usr/bin/env bash
# Whether a commit is still the newest on a ref, so that a slow run or a re-run never deploys an
# older commit over a newer one: writes newest=true to the step's outputs if it is, and a line to
# the job's summary if it isn't.
#
#   .github/newest.sh refs/heads/main "$GITHUB_SHA"
set -euo pipefail
ref=$1
sha=$2
head=$(git ls-remote --exit-code origin "$ref" | cut -f1)
if [ "$head" = "$sha" ]; then
  echo "newest=true" >> "$GITHUB_OUTPUT"
else
  echo "Nothing was deployed: $ref has moved on from ${sha::12} to ${head::12}." >> "$GITHUB_STEP_SUMMARY"
fi
