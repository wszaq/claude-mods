# Changelog

## Core kit skill names: close-gate 0.1.12, session-goal 0.4.5, verify-gate 0.1.14

- close-gate and session-goal react to `aurora-core-kit:session-handoff` as they do to `session-handoff`.
- verify-gate finds `plain-check.py` in the `aurora-core-kit` clone. The copy in `~/.claude/skills` is the last choice.

## deliverable-dock 0.1.11, session-panel 0.3.12

- deliverable-dock finds a file that a command names in an option (`--out=report.pdf`) or a redirect (`>report.html`). Before, only session-panel did.
- Both mods find a quoted name with spaces in an option, such as `--out="My Deck.pdf"`.
- The rule sits in the shared file `hooks/files.ts`.

## Shared live session module: close-gate 0.1.11, deliverable-dock 0.1.10, peer-radar 0.1.9, session-goal 0.4.4, verify-gate 0.1.13, waste-alarm 0.1.9

`hooks/live.ts` decides if a person can see the session and runs the start-up work once. Five mods had their own version of this rule. It also fixes these cases:

- waste-alarm scans for tips and cleans old counts when Claude Code refuses its `/waste` command. Before, a refusal skipped both.
- In close-gate and peer-radar, one refused registration no longer stops the other one.
- If the start-up work of peer-radar fails, it runs again when the desktop app connects.

session-goal now guards its `/sg` registration like the other mods.

## Shared band module: close-gate 0.1.10, deliverable-dock 0.1.9, peer-radar 0.1.8, session-goal 0.4.3, session-panel 0.3.11, verify-gate 0.1.12, waste-alarm 0.1.8

The bands, footer notes and chat colors look the same as before. Their code now sits in two shared files.

- `hooks/band.tsx` draws the band above the prompt and adds the footer note. It holds the survey rule, the card with the critter, and the stacking over other mods' bands.
- `hooks/chat.ts` finds a chat's color. Seven mods had their own version of this rule.
- An error while a mod draws its band no longer makes the plugins beneath it draw a second time.
- `scripts/check-shared-copies.sh --fix` copies each shared file from `close-gate/hooks/` to the mods that carry it.

## session-goal 0.4.2

The done-template and the code comments say "the user" in place of a personal name. The goal text that `/sg` sends to `/goal` now reads the same for every user.

## verify-gate 0.1.11

Changed default: verify-gate no longer runs a repository's check on its own in a repository that you have not trusted.
This closes a hole where opening a hostile repository and editing one file could run its `.claude/verify.json` command as your user.

- Run `/verify-gate trust` in a repository to trust it. The plugin store keeps the Git root and a SHA-256 hash of `.claude/verify.json`.
- A change to `.claude/verify.json` ends the trust. Run the command again after you review the file.
- The rule covers the `npm test` and `pytest` fallbacks too.
- A repository that is not trusted shows `untrusted: /verify-gate trust` in the band. A manual `/verify-gate` still runs the check.
