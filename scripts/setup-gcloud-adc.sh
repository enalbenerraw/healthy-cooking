#!/usr/bin/env bash
#
# Configure Application Default Credentials with service-account impersonation.
# Result: no JSON key on disk; gcloud holds your user refresh token and mints
# short-lived SA tokens on demand. The tracker picks this up automatically.
#
# Why impersonation: the default ADC OAuth client is registered for Google
# Cloud APIs only, not Workspace APIs like Sheets. Requesting the spreadsheets
# scope via plain `gcloud auth application-default login` gets blocked.
# `--impersonate-service-account` is Google's documented workaround.

set -euo pipefail

if ! command -v gcloud >/dev/null 2>&1; then
  echo "✘ gcloud CLI not found."
  echo "  Install on macOS:  brew install --cask google-cloud-sdk"
  exit 1
fi

# Ensure gcloud has a human-user auth (not an ADC or SA). Needed both to
# grant the IAM binding below and to be the principal that impersonates.
echo "→ Checking gcloud auth..."
USER_EMAIL=$(gcloud auth list --filter=status:ACTIVE --format="value(account)" 2>/dev/null | head -1 || true)
if [ -z "$USER_EMAIL" ] || [[ "$USER_EMAIL" == *gserviceaccount.com ]]; then
  echo "  No active human user. Running: gcloud auth login"
  gcloud auth login
  USER_EMAIL=$(gcloud auth list --filter=status:ACTIVE --format="value(account)" | head -1)
fi
echo "  Active gcloud user: $USER_EMAIL"
echo

read -r -p "Service account email to impersonate (e.g. tracker-cli@PROJECT.iam.gserviceaccount.com): " SA_EMAIL
[ -z "$SA_EMAIL" ] && { echo "✘ Service account email required"; exit 1; }

read -r -p "GCP project ID (the one you enabled the Sheets API on): " PROJECT_ID
[ -z "$PROJECT_ID" ] && { echo "✘ Project ID required"; exit 1; }

echo
echo "→ Granting roles/iam.serviceAccountTokenCreator on $SA_EMAIL to $USER_EMAIL"
if gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" \
  --member="user:$USER_EMAIL" \
  --role="roles/iam.serviceAccountTokenCreator" \
  --project="$PROJECT_ID" >/dev/null 2>&1; then
  echo "  ✓ granted"
else
  echo "  ⚠️  Could not grant automatically (need IAM admin on the project)."
  echo "      Grant via Cloud Console, then re-run this script:"
  echo "        https://console.cloud.google.com/iam-admin/serviceaccounts?project=$PROJECT_ID"
  echo "        → click $SA_EMAIL → Permissions tab → Grant Access"
  echo "        → New principals: $USER_EMAIL"
  echo "        → Role: 'Service Account Token Creator'"
  read -r -p "  Press Enter once granted (or Ctrl-C to abort) ..." _
fi

echo
echo "→ Setting up ADC with SA impersonation. A browser will open."
echo "  Sign in as $USER_EMAIL."
echo
gcloud auth application-default login \
  --impersonate-service-account="$SA_EMAIL" \
  --scopes=openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/spreadsheets

# Note: `gcloud auth application-default set-quota-project` rejects ADC
# configured with impersonation ("not user credentials"). That's fine —
# quota for impersonated SA calls is billed to the SA's home project
# automatically. Skip the call to avoid the noisy error.
echo "ℹ︎  Skipping set-quota-project (impersonation-shaped ADC doesn't accept it;"
echo "   quota is billed to the SA's home project automatically)."

echo
echo "✓ ADC + service-account impersonation configured."
echo
echo "  • Local refresh token (yours):  ~/.config/gcloud/application_default_credentials.json"
echo "  • Impersonated identity:        $SA_EMAIL"
echo "  • No JSON key on disk."
echo
echo "Next:"
echo "  1. Share your target sheet with: $SA_EMAIL  (Editor access)"
echo "  2. Put the sheet ID in .env as: SHEETS_ID=..."
echo "  3. Run: pnpm log --test --text \"a banana\""
