# Security

Please report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/enalbenerraw/healthy-cooking/security/advisories/new)
rather than a public issue. I'll acknowledge within a week.

No secrets live in this repository. API keys and tokens are stored in the
macOS Keychain locally and in Google Secret Manager for the deployed API
(see `scripts/setup-secrets.sh`). CI runs a gitleaks scan on every push and
pull request.
