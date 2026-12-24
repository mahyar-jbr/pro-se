#!/usr/bin/env bash
# Shows what the AI has cost today on one app, and can raise its daily cost cap for today only (SB-161).
# The usual caps are in api/src/ai-cap.ts. A day ends at midnight UTC, and the next one starts from
# zero with the usual cap.
#
# Usage: infra/ai-cap.sh <app>             shows today's cost and cap
#        infra/ai-cap.sh <app> <dollars>   sets today's cap, up to 10 dollars
# <app> is shadowbox or shadowbox-dev. Each server sees a new cap with its next request.
set -euo pipefail
app="${1:-}" dollars="${2:-}"
case "$app" in shadowbox | shadowbox-dev) ;; *) echo "Usage: infra/ai-cap.sh <shadowbox|shadowbox-dev> [dollars]" >&2; exit 2 ;; esac
if [ -n "$dollars" ] && ! node -e 'const d = Number(process.argv[1]); process.exit(d > 0 && d <= 10 ? 0 : 1)' -- "$dollars"; then
  echo "The cap is a number of dollars, more than 0 and up to 10." >&2
  exit 2
fi

bucket=$(aws cloudformation describe-stacks --stack-name "$app-api" --output text \
  --query "Stacks[0].Outputs[?OutputKey=='EvidenceBucketName'].OutputValue")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The API writes the same file, so a change goes in only if nobody else changed it first.
for _ in 1 2 3 4 5 6; do
  date=$(date -u +%F)
  if etag=$(aws s3api get-object --bucket "$bucket" --key "usage/ai/$date.json" "$work/day.json" --query ETag --output text 2> "$work/error"); then
    condition=(--if-match "$etag")
  elif grep -q NoSuchKey "$work/error"; then
    echo "{\"date\":\"$date\",\"cost\":0,\"networks\":{}}" > "$work/day.json"
    condition=(--if-none-match "*")
  else
    cat "$work/error" >&2
    exit 1
  fi
  if [ -z "$dollars" ]; then
    node - "$work/day.json" << 'NODE'
const day = JSON.parse(require("node:fs").readFileSync(process.argv[2], "utf8")), parts = Object.values(day.networks);
const money = (millionths) => `$${(millionths / 1e6).toFixed(2)}`;
console.log(`${day.date} (UTC): ${money(day.cost)} so far, from ${parts.length} network${parts.length === 1 ? "" : "s"}${parts.length ? `, ${money(Math.max(...parts))} at most from one` : ""}.`);
console.log(`Today's cap: ${day.dollars ? `$${day.dollars}, set by hand` : "the usual one"}.${day.stoppedAt ? ` Reached at ${day.stoppedAt.slice(11, 16)} UTC.` : ""}`);
NODE
    exit 0
  fi
  node -e 'const { readFileSync: read, writeFileSync: write } = require("node:fs"), [, file, dollars] = process.argv;
    write(file, JSON.stringify({ ...JSON.parse(read(file, "utf8")), dollars: Number(dollars) }))' "$work/day.json" "$dollars"
  if aws s3api put-object --bucket "$bucket" --key "usage/ai/$date.json" --body "$work/day.json" \
    --content-type application/json "${condition[@]}" > /dev/null 2> "$work/error"; then
    dollars="" # Done. The next time around reads it back and shows it.
  elif ! grep -qE "PreconditionFailed|ConditionalRequestConflict" "$work/error"; then
    cat "$work/error" >&2
    exit 1
  fi
done
echo "The API kept writing first. Try again." >&2
exit 1
