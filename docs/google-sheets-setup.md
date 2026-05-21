# Google Sheets setup (Phase 3)

One-time setup so the tracker can append meal rows to a Google Sheet. Pick
**one** of two auth paths. The code supports both; resolution order is:

1. `GOOGLE_SHEETS_CREDENTIALS_JSON` env var or Keychain entry → service account
2. Application Default Credentials → user-OAuth via `gcloud auth application-default login`

If you set up both, the service account wins. If neither is set up, the first
API call errors with a pointer to both setup scripts.

| Path | Key on disk? | Browser flow? | Extra tooling | Notes |
|---|---|---|---|---|
| **A. User OAuth (gcloud ADC)** | No (refresh token in `~/.config/gcloud/`) | Yes, once | `gcloud` CLI (~700MB via Homebrew) | Cleanest "no service-account key" story. Sheet is shared with your personal Gmail. Best for a single-user setup like ours. |
| **B. Service account key** | Yes (in Keychain) | No | None beyond what's already set up | Portable across machines (just import the same JSON). No gcloud dependency. Long-lived key — rotate quarterly. |

---

## Path A — User OAuth (recommended)

### A1. Create (or pick) a Google Cloud project and enable the Sheets API

1. Open https://console.cloud.google.com and create a project (or pick an
   existing one). Note the **project ID**.
2. With that project selected, open
   https://console.cloud.google.com/apis/library/sheets.googleapis.com → **Enable**.

### A2. Create the log sheet

1. Open https://sheets.google.com and create a new blank sheet.
2. Name it "Healthy Cooking Log".
3. Copy the **sheet ID** from the URL — the part between `/d/` and `/edit`.
4. (Recommended) Create a second sheet for safe testing — its ID becomes `SHEETS_ID_TEST`.

> The sheet must be in (or shared into) the Google account you'll log in as
> next step. Since you're creating it from your own Google account, you're
> already covered.

### A3. Authenticate via gcloud

1. Install gcloud if you don't have it:
   ```sh
   brew install --cask google-cloud-sdk
   ```
2. Run the setup helper:
   ```sh
   bash scripts/setup-gcloud-adc.sh
   ```
   It walks you through `gcloud auth application-default login` with the
   right OAuth scopes, then sets the quota project. A browser will open.

### A4. Wire up `.env`

```sh
# in .env at repo root
SHEETS_ID=<id from step A2>
SHEETS_ID_TEST=<test sheet id, optional>
```

Leave `GOOGLE_SHEETS_CREDENTIALS_JSON` blank or omit it entirely — the
code will fall through to ADC.

### A5. First write

```sh
pnpm log --test --text "a banana"
```

---

## Path B — Service account key

Original Phase 3 design. Use this if:

- You don't want to install gcloud
- You want to use the tracker from a machine where you can't run a browser
- You want a credential that lives in Keychain rather than `~/.config/gcloud/`

### B1. Create the project + enable the Sheets API

Same as A1.

### B2. Create a service account

1. Go to https://console.cloud.google.com/iam-admin/serviceaccounts.
2. **+ Create service account**.
3. Name: `tracker-cli`. Click **Create and continue**.
4. **Skip** the "Grant this service account access to project" step —
   we'll grant access per-sheet instead.
5. Click **Done**.

### B3. Download a JSON key

1. Click the new service account → **Keys** tab → **Add key** → **Create new key** → **JSON** → **Create**.
2. A JSON file downloads. Note the service account email
   (`tracker-cli@<project-id>.iam.gserviceaccount.com`).

### B4. Create the log sheet + share with the service account

1. Create the sheet at https://sheets.google.com.
2. **Share** → paste the service account email → **Editor** access → uncheck "Notify people".

### B5. Import the JSON into Keychain, then delete the file

```sh
bash scripts/setup-secrets.sh
```

When it prompts for the Google Sheets JSON path, paste the path to the
file you downloaded in step B3. It will:

- Read the file's contents into Keychain (service: `healthy-cooking/google-sheets`)
- Print the service account email back so you can verify it matches the share in B4
- Remind you to delete the on-disk JSON

**Delete the JSON file** after this step. The secret is in Keychain;
keeping a copy on disk defeats the purpose.

### B6. Wire up `.env` and write

Same as A4 + A5.

---

## Verifying which path is active at runtime

The tracker prints which auth mode it's using on the first Sheets call. If
you set up both, the service account wins.

To force ADC even when a Keychain entry exists, temporarily unset:

```sh
security delete-generic-password -a "$USER" -s "healthy-cooking/google-sheets"
```

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Sheets API 403 (permission denied)` | Sheet not shared with the right identity. | Path A: share with your personal Gmail. Path B: share with service account email (Editor). |
| `Sheets API 404` | `SHEETS_ID` is wrong. | Re-copy the ID from the sheet URL (the part between `/d/` and `/edit`). |
| `No Google credentials available` | Neither path is set up. | Run `bash scripts/setup-gcloud-adc.sh` or `bash scripts/setup-secrets.sh`. |
| `GOOGLE_SHEETS_CREDENTIALS_JSON is missing client_email or private_key` | Imported the wrong JSON file (OAuth client, not service account key). | Re-download from the service account's **Keys** tab in IAM. |
| Rows land under "Sheet1" but you wanted "Log" | Tracker writes to first tab by default. | Rename the tab to "Log", or set `SHEETS_TAB=Log` in `.env`. |
| `requires a billing account` or quota warnings on Path A | ADC has no quota project set. | `gcloud auth application-default set-quota-project YOUR_PROJECT_ID` |

## Rotating credentials

- **Path A:** `gcloud auth application-default revoke && bash scripts/setup-gcloud-adc.sh`
- **Path B:** In Cloud Console → Service Accounts → your SA → Keys → delete the old key → create a new one → `bash scripts/setup-secrets.sh` to import → delete the JSON
