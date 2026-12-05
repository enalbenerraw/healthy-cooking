# Weekly Sheet backup schedule

The food-log Google Sheet is exported to a versioned CSV snapshot every
**Sunday 23:00 local time** by a macOS `launchd` LaunchAgent. This is a
*local* job (not a remote/cloud agent) because the export needs this Mac's
Google credentials (file-based ADC) and local git repo — neither of which a
cloud agent has.

## Pieces

- **`scripts/weekly-backup.sh`** — runs `pnpm log:backup`, then commits the
  snapshot in `$HC_BACKUP_DIR` **if it changed**. Meal logs are personal
  health data, so they live in a separate private repo
  (default `../healthy-cooking-data/log-backup/`), never in this one. Commit-only: it does
  *not* push (deliberate, to avoid unattended SSH/auth surprises). Push when
  you next work in the repo.
- **`scripts/com.thedigitalwell.sheet-backup.plist`** — the LaunchAgent
  definition (a copy lives in this repo for reproducibility; the live one is
  installed under `~/Library/LaunchAgents/`). Paths are specific to this Mac.
- **Log:** `~/Library/Logs/healthy-cooking-sheet-backup.log` (stdout+stderr
  of each run).

## Install / reinstall

```sh
cp scripts/com.thedigitalwell.sheet-backup.plist ~/Library/LaunchAgents/
launchctl bootout   gui/$(id -u)/com.thedigitalwell.sheet-backup 2>/dev/null || true
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.thedigitalwell.sheet-backup.plist
```

## Operate

```sh
# Confirm it's registered and see the schedule
launchctl print gui/$(id -u)/com.thedigitalwell.sheet-backup | grep -iE 'hour|minute|weekday|state'

# Run it now (test), then read the log
launchctl kickstart -k gui/$(id -u)/com.thedigitalwell.sheet-backup
cat ~/Library/Logs/healthy-cooking-sheet-backup.log

# Disable / remove
launchctl bootout gui/$(id -u)/com.thedigitalwell.sheet-backup
```

## Notes

- launchd uses the **system timezone** for `StartCalendarInterval`, so the
  schedule is local time — no UTC conversion (unlike remote cron).
- If the Mac is asleep at 23:00 Sunday, launchd runs the job at the next
  wake. A missed week just means that week's snapshot is taken slightly late.
- Auth is file-based ADC (`~/.config/gcloud/application_default_credentials.json`),
  which refreshes itself; no Keychain unlock needed when run headless. If the
  ADC token is ever fully revoked, re-run `gcloud auth application-default
  login` (see `docs/google-sheets-setup.md`).
