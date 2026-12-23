# Coding standards

This repo keeps its coding rules in other files. Read these before you change code.

- [CONTRIBUTING.md](CONTRIBUTING.md): "Source and documentation" and "Local checks". Match the existing TypeScript style. Add a regression test before a bug fix. Raise the manifest version when installed behavior changes. Update the reference page when behavior changes.
- [docs/architecture.md](docs/architecture.md): the layout of a mod, the data boundaries and the limits.
- [README.md](README.md), section "Status": the check script `scripts/check-all.sh` to run before and after a change. GitHub runs it on each pull request (`.github/workflows/check.yml`).
- [SECURITY.md](SECURITY.md): the security policy.
