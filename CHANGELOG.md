# Changelog

## session-goal 0.4.2

The done-template and the code comments say "the user" in place of a personal name. The goal text that `/sg` sends to `/goal` now reads the same for every user.

## verify-gate 0.1.11

Changed default: verify-gate no longer runs a repository's check on its own in a repository that you have not trusted.
This closes a hole where opening a hostile repository and editing one file could run its `.claude/verify.json` command as your user.

- Run `/verify-gate trust` in a repository to trust it. The plugin store keeps the Git root and a SHA-256 hash of `.claude/verify.json`.
- A change to `.claude/verify.json` ends the trust. Run the command again after you review the file.
- The rule covers the `npm test` and `pytest` fallbacks too.
- A repository that is not trusted shows `untrusted: /verify-gate trust` in the band. A manual `/verify-gate` still runs the check.
