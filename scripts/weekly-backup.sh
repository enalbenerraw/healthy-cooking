#!/bin/bash
# Weekly Google Sheet -> CSV backup, run unattended by launchd every
# Sunday 23:00 local time. See scripts/com.thedigitalwell.sheet-backup.plist
# and docs/backup-schedule.md.
#
# Auth: file-based ADC (~/.config/gcloud/application_default_credentials.json)
# refreshes itself, so no Keychain unlock is needed when run headless.
# Behavior: commit-only — the snapshot is committed locally but NOT pushed
# (a deliberate setup choice to avoid unattended SSH surprises).
set -euo pipefail

# launchd starts jobs with a minimal PATH; Homebrew tools live here.
export PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
# Meal logs are personal health data: they go to a separate private repo.
export HC_BACKUP_DIR="${HC_BACKUP_DIR:-$(dirname "$REPO")/healthy-cooking-data/log-backup}"
cd "$REPO"

echo "=== $(date '+%Y-%m-%d %H:%M:%S %Z'): weekly Sheet backup starting ==="
pnpm log:backup

# Commit the snapshot only when it actually changed (new week's file, or this
# week's file updated since the last run). %G-W%V is the ISO week-year + week,
# matching the CSV filename stamp.
if [ -n "$(git -C "$HC_BACKUP_DIR" status --porcelain -- .)" ]; then
  git -C "$HC_BACKUP_DIR" add .
  # Unsigned on purpose: commits are SSH-signed globally, and a launchd job has
  # no ssh-agent, so a signed commit would hang on a passphrase prompt.
  git -C "$HC_BACKUP_DIR" -c commit.gpgsign=false commit -m "Back up food log Sheet ($(date '+%G-W%V'))"
  echo "Committed snapshot (not pushed)."
else
  echo "No change in $HC_BACKUP_DIR; nothing to commit."
fi
echo "=== $(date '+%Y-%m-%d %H:%M:%S %Z'): done ==="
