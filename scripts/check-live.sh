#!/usr/bin/env bash
set -euo pipefail

site=https://projectdomain.ru/neuroatlas/
expected_revision="${1:?expected a Git commit hash}"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

curl --fail --silent --show-error --retry 2 --max-time 25 "${site}revision.txt" -o "$scratch/revision.txt"
[[ $(<"$scratch/revision.txt") == "$expected_revision" ]]
curl --fail --silent --show-error --max-time 25 "$site" -o "$scratch/index.html"
grep -q '<canvas id="c"' "$scratch/index.html"

curl --fail --silent --show-error --max-time 30 --dump-header "$scratch/headers" \
  "${site}geometry.gz" -o "$scratch/geometry.gz"
gzip --test "$scratch/geometry.gz"
grep -Eiq '^cache-control: .*no-cache' "$scratch/headers"
etag=$(awk 'tolower($1) == "etag:" {sub(/\r$/, "", $2); print $2}' "$scratch/headers")
[[ -n "$etag" ]]
cache_status=$(curl --fail --silent --show-error --max-time 15 --output /dev/null \
  --write-out '%{http_code}' --header "If-None-Match: $etag" "${site}geometry.gz")
[[ $cache_status == 304 ]]
printf 'NeuroAtlas %s, geometry gzip OK, ETag returned HTTP %s\n' "$expected_revision" "$cache_status"

for health in https://api.projectdomain.ru/health https://projectdomain.ru/kitchen/health; do
  curl --fail --silent --show-error --retry 2 --max-time 15 "$health" |
    python3 -c 'import json, sys; assert json.load(sys.stdin)["status"] == "healthy"'
  printf '%s healthy\n' "$health"
done
