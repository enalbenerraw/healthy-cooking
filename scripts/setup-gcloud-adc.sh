#!/usr/bin/env bash
#
# Alternative to setup-secrets.sh's service-account-JSON step. Authenticates
# you to Google as YOUR personal identity (user OAuth) and stores a refresh
# token in ~/.config/gcloud/. The tracker picks this up automatically via
# Application Default Credentials when GOOGLE_SHEETS_CREDENTIALS_JSON is
# not set in env or Keychain.
#
# This path avoids long-lived service-account keys entirely. The trade-off
# is a one-time `gcloud` CLI install and a browser-based OAuth flow.

set -euo pipefail

if [ "$(uname -s)" != "Darwin" ]; then
  echo "ℹ︎  This script targets macOS gcloud install via Homebrew."
  echo "    On other systems, install gcloud per https://cloud.google.com/sdk/docs/install"
  echo "    then run the gcloud commands below manually."
fi

if ! command -v gcloud >/dev/null 2>&1; then
  echo "✘ gcloud CLI not found."
  echo
  echo "Install on macOS:"
  echo "  brew install --cask google-cloud-sdk"
  echo
  echo "Then re-run this script."
  exit 1
fi

echo "→ Logging in to Google with the scopes the tracker needs."
echo "  This opens a browser. Sign in with the Google account that owns"
echo "  (or has Editor access to) your target sheet."
echo

gcloud auth application-default login \
  --scopes=openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/spreadsheets

echo
read -r -p "GCP project ID to set as the quota project (from Cloud Console; the one you enabled the Sheets API on): " project
if [ -n "$project" ]; then
  gcloud auth application-default set-quota-project "$project"
  echo "✓ Quota project set to: $project"
else
  echo "⚠️  Skipped setting quota project — you may see warnings on API calls."
  echo "    Set later with: gcloud auth application-default set-quota-project YOUR_PROJECT_ID"
fi

echo
echo "✓ Application Default Credentials ready."
echo "  Stored in ~/.config/gcloud/application_default_credentials.json"
echo
echo "Next:"
echo "  1. Share your sheet with the Google account you just signed in as"
echo "     (NOT a service account email). Editor access."
echo "  2. Put the sheet ID in .env as SHEETS_ID=..."
echo "  3. Run: pnpm log --test --text \"a banana\""
