#!/usr/bin/env bash
# Run every local check of the repository: validate and test each mod, then the shared-copy check.
# Usage: scripts/check-all.sh [--help]   (run from any folder)
# Needs the `claude` CLI with function-hook test support. No network and no model call.
# Example: scripts/check-all.sh && echo ready
# Exit codes: 0 all checks passed, 1 a check failed, 2 bad argument or `claude` missing.
set -u
cd "$(dirname "$0")/.." || exit 2

case "${1:-}" in
  -h|--help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  "") ;;
  *) echo "unknown argument: $1 (try --help)" >&2; exit 2 ;;
esac
command -v claude >/dev/null 2>&1 || { echo "claude CLI not found" >&2; exit 2; }

mods="close-gate waste-alarm verify-gate peer-radar deliverable-dock session-panel session-goal"
failed=0
checked=0
for mod in $mods; do
  checked=$((checked + 1))
  if ! claude plugin validate "$mod" >/dev/null 2>&1; then
    echo "FAIL validate: $mod" >&2
    failed=$((failed + 1))
    continue
  fi
  if ! out=$(claude plugin test "$mod" 2>&1); then
    echo "FAIL test: $mod" >&2
    echo "$out" | tail -5 >&2
    failed=$((failed + 1))
    continue
  fi
  echo "ok $mod: $(echo "$out" | grep -E '^ *[0-9]+ pass' | sed 's/^ *//')"
done
if ! scripts/check-shared-copies.sh; then
  echo "FAIL shared copies" >&2
  failed=$((failed + 1))
fi
echo "mods checked: $checked, failed checks: $failed"
[ "$failed" -eq 0 ]
