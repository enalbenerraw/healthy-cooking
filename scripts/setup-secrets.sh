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

prompt_and_store() {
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
  fi

  local value
  read -r -s -p "  ${label}: " value
  echo
  if [ -z "$value" ]; then
    echo "  (empty — skipped)"
    return
  fi
  # -U updates the entry if it exists, creates it otherwise.
  security add-generic-password -U -a "$USER" -s "$service" -w "$value"
  echo "  ✓ stored in Keychain (service: $service)"
}

echo "Storing tracker secrets in your macOS login Keychain."
echo "Values are not echoed as you type."
echo

prompt_and_store "Anthropic API key (sk-ant-...)"          "healthy-cooking/anthropic"
prompt_and_store "USDA FoodData Central API key"           "healthy-cooking/fdc"

echo
echo "Done. The tracker will read these automatically — nothing to add to .env."
echo "Verify with:"
echo "  security find-generic-password -a \"\$USER\" -s healthy-cooking/anthropic -w"
