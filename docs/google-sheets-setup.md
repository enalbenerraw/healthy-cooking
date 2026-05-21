# Google Sheets setup (Phase 3)

One-time setup so the tracker can append meal rows to a Google Sheet. Takes
about 10 minutes the first time. You only do this once.

## What we're building

```
Tracker CLI ──(service-account auth)──► Google Sheets API ──► your meal log
```

A **service account** is a non-human Google identity. We give it permission to
edit one specific sheet (not your whole Drive), and the tracker authenticates
as it. No browser OAuth flow, no token refresh — just a JSON key file.

## Steps

### 1. Create (or pick) a Google Cloud project

1. Open https://console.cloud.google.com.
2. Top bar → project picker → **New Project**.
3. Name it something like `healthy-cooking-tracker`. No organization needed
   for personal use.
4. Wait ~10 seconds for the project to provision.

### 2. Enable the Sheets API on that project

1. With your new project selected, go to
   https://console.cloud.google.com/apis/library/sheets.googleapis.com
2. Click **Enable**.

### 3. Create a service account

1. Go to https://console.cloud.google.com/iam-admin/serviceaccounts.
2. **+ Create service account**.
3. Name: `tracker-cli`. Click **Create and continue**.
4. Skip the "Grant this service account access to project" step (we don't
   need project-level roles — we'll share individual sheets instead).
5. Click **Done**.

### 4. Download a JSON key for that service account

1. In the service accounts list, click the one you just created.
2. **Keys** tab → **Add key** → **Create new key** → **JSON** → **Create**.
3. A JSON file downloads to your Mac (`tracker-cli-xxxxxxxx.json` or similar).
4. Note the **service account email** — it looks like
   `tracker-cli@your-project-id.iam.gserviceaccount.com`. You'll need it in
   step 6.

### 5. Create the log sheet

1. Open https://sheets.google.com and create a new blank sheet.
2. Name it something like **Healthy Cooking Log**.
3. Copy the **sheet ID** from the URL — it's the part between `/d/` and
   `/edit`. Example:
   ```
   https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit
                                          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
                                          this is your SHEETS_ID
   ```
4. (Optional but recommended) Create a second sheet for testing — same
   process. Its ID becomes `SHEETS_ID_TEST`.

### 6. Share the sheet with the service account

1. In the sheet, click **Share** (top right).
2. Paste the service account email from step 4.
3. Give it **Editor** access. Uncheck "Notify people" (it's a robot).
4. Click **Share**.

Do this for the test sheet too if you made one.

### 7. Tell the tracker where the sheet is

Add the sheet ID(s) to `.env` at the repo root (not secrets — these are
fine in `.env`):

```sh
SHEETS_ID=1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789
SHEETS_ID_TEST=1ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210
```

### 8. Store the service account key in Keychain

```sh
bash scripts/setup-secrets.sh
```

When it prompts for the Google Sheets JSON file, paste the path to the
file you downloaded in step 4 (the script handles `~` expansion). It will:

- Read the file's contents
- Store them in Keychain (service name: `healthy-cooking/google-sheets`)
- Print the service account email back to you (handy if you didn't note it
  in step 4)
- Tell you it's now safe to delete the JSON file from your Mac

**Delete the JSON file after this step.** The secret is in Keychain;
keeping a copy on disk defeats the purpose.

### 9. First write

Smoke test against the test sheet first if you made one:

```sh
pnpm log --test --text "a banana"
```

It will:
- Parse, look up the banana in USDA FDC
- Show you the row it's about to write
- Ask `Log to TEST sheet? [y/n/edit]`
- Type `y` → row appears in your test sheet
- The first write will also create the header row at the top

If that works, drop `--test` and log a real meal:

```sh
pnpm log --text "two scrambled eggs and a slice of sourdough toast for breakfast"
```

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Sheets API 403 (permission denied)` | You didn't share the sheet with the service account email, or you shared it as Viewer. | Re-share with **Editor** access. |
| `Sheets API 404` | `SHEETS_ID` is wrong or the sheet was deleted. | Re-copy the ID from the sheet URL. |
| `GOOGLE_SHEETS_CREDENTIALS_JSON is not set` | Keychain entry missing. | Re-run `bash scripts/setup-secrets.sh`. |
| `... is missing client_email or private_key` | You imported the wrong JSON file (e.g. an OAuth client, not a service account key). | Re-download the JSON from the service account's **Keys** tab. |
| Rows appear under a tab named "Sheet1" but you wanted "Log" | The tracker writes to the first tab by default. | Rename the tab to "Log", or set `SHEETS_TAB=Log` in `.env`. |
