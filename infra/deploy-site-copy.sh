#!/usr/bin/env bash
# Builds the web app with one Amplify app's own settings and uploads it to a second app that
# has no backend (amplify.site.jsonc), so both addresses serve the same site on the same
# backend and API. The settings come from the first app on every run, as they do in its own
# build: its plain variables, its backend's URL and its publishable key. All of them end up in
# the page, so they are public, and secrets are never read. A switch is set in one place.
#
# Usage: infra/deploy-site-copy.sh <from app> <from env> <to app> <to env>
# CI runs it after each production deploy: shadowbox production pro-se production
# The first upload to a new app is run by hand, from a clean checkout: it creates the app and
# its IAM roles, and CI's role can't.
set -euo pipefail
from="$1" from_env="$2" to="$3" to_env="$4"
cd "$(dirname "$0")/.."

# Vite reads local .env files too, so one left here could put the mock API on a live site.
leftover=$(find web -maxdepth 1 -name '.env*' ! -name .env.example)
if [ -n "$leftover" ]; then
  echo "::error::$leftover would change the build. Run this from a clean checkout."
  exit 1
fi

settings=$(aws amplifygen3 var list --app "$from" --env "$from_env" --output text \
  --query "Variables[?Type == 'PLAINTEXT'].[Key, Value]")
while IFS=$'\t' read -r name value; do
  if [ -n "$name" ]; then export "$name=$value"; fi
done <<< "$settings"
backend=$(aws amplifygen3 backend info --app "$from" --env "$from_env" --output text \
  --query "[BackendUrl, PublishableKey]")
read -r AMPLIFY_BACKEND_URL AMPLIFY_BACKEND_PUBLISHABLE_KEY <<< "$backend"
export AMPLIFY_BACKEND_URL AMPLIFY_BACKEND_PUBLISHABLE_KEY

npm ci --prefix web
npm run build --prefix web

# Without one of these the site would load, then fail at sign-in, a round or an upload (the
# page's security policy allows only the addresses it was built with). So check them first.
for name in AMPLIFY_BACKEND_URL AMPLIFY_BACKEND_PUBLISHABLE_KEY VITE_API_BASE_URL EVIDENCE_BUCKET; do
  value="${!name:-}"
  if [ "${#value}" -lt 10 ] || ! grep -rqF -- "$value" web/dist/index.html web/dist/assets; then
    echo "::error::The built site doesn't have $from's $name. Nothing was uploaded."
    exit 1
  fi
done

aws amplifygen3 deploy --app "$to" --env "$to_env" --config amplify.site.jsonc --prebuilt web/dist
