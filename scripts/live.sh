#!/bin/bash
# Runs a script on the live site's database: scripts/live.sh invite someone@example.com
# or: scripts/live.sh requests. Needs gcloud, signed in as the owner. The address of the database is never shown.
set -euo pipefail
P=portfolio-demos-517703
case "${1:-}" in invite | requests) ;; *) echo "Use: scripts/live.sh invite <email>, or scripts/live.sh requests [...]" >&2; exit 1 ;; esac
script=$1; shift
cd "$(dirname "$0")/.."
DATABASE_URL="$(gcloud secrets versions access latest --secret multipaas-site-database-url --project "$P")"
APP_URL="https://multipaas-site-358109219573.us-central1.run.app"
# So that the scripts know that Control decides about requests
CONTROL_URL="https://multipaas-control-intake-358109219573.us-central1.run.app"
export DATABASE_URL APP_URL CONTROL_URL
exec npx tsx "scripts/$script.ts" "$@"
