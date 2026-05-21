#!/usr/bin/env bash
#
# Interactive helper that stores the tracker's secrets in macOS Keychain.
# Idempotent — re-running updates the stored values.
#
# Keychain service names must match the KEYCHAIN_SERVICE map in
# tracker/src/config.ts. Update both together if you add a new secret.

set -euo pipefail

if [ "$(uname -s)" != "Darwin" ]; then
  echo "✘ This script uses macOS Keychain (security command). On other"
  echo "  systems, put secrets in .env at the repo root."
  exit 1
fi

prompt_and_store_secret() {
  local label="$1"
  local service="$2"
  local current

  if current=$(security find-generic-password -a "$USER" -s "$service" -w 2>/dev/null); then
    echo "→ ${label}: already set (last 4: ...${current: -4})"
    read -r -p "  Replace it? [y/N] " reply
    if [[ ! "$reply" =~ ^[Yy]$ ]]; then
      echo "  Skipped."
      return
    fi
  else
    echo "→ ${label}"
  fi

  local value
  read -r -s -p "  Enter value: " value
  echo
  if [ -z "$value" ]; then
    echo "  (empty — skipped)"
    return
  fi
  security add-generic-password -U -a "$USER" -s "$service" -w "$value"
  echo "  ✓ stored in Keychain (service: $service)"
}

prompt_and_store_file() {
  local label="$1"
  local service="$2"

  if security find-generic-password -a "$USER" -s "$service" -w >/dev/null 2>&1; then
    echo "→ ${label}: already set"
    read -r -p "  Replace it? [y/N] " reply
    if [[ ! "$reply" =~ ^[Yy]$ ]]; then
      echo "  Skipped."
      return
    fi
  else
    echo "→ ${label}"
  fi

  local path
  read -r -p "  Path to JSON file: " path
  # Expand leading ~ if present.
  path="${path/#\~/$HOME}"
  if [ -z "$path" ]; then
    echo "  (empty — skipped)"
    return
  fi
  if [ ! -f "$path" ]; then
    echo "  ✘ File not found: $path"
    return
  fi

  local contents
  contents=$(cat "$path")
  security add-generic-password -U -a "$USER" -s "$service" -w "$contents"
  echo "  ✓ stored in Keychain (service: $service)"

  # If this looks like a Google service account JSON, extract and print
  # the client_email so the user knows what to share the sheet with.
  local email
  email=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1])).get('client_email',''))" "$path" 2>/dev/null || true)
  if [ -n "$email" ]; then
    echo "  📧 Service account email: $email"
    echo "     → Share your target Google Sheet with this email (Editor access)."
  fi
  echo "  ✓ You can now safely delete $path"
}

echo "Storing tracker secrets in your macOS login Keychain."
echo "Values are not echoed as you type."
echo

prompt_and_store_secret "Anthropic API key (sk-ant-...)"     "healthy-cooking/anthropic"
prompt_and_store_secret "USDA FoodData Central API key"      "healthy-cooking/fdc"
prompt_and_store_file   "Google Sheets service account JSON" "healthy-cooking/google-sheets"

echo
echo "Done. The tracker will read these automatically — nothing to add to .env."
echo "Non-secret config (SHEETS_ID, SHEETS_ID_TEST) still belongs in .env."
