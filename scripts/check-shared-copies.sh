#!/usr/bin/env bash
# Check that the shared hook files are identical in every mod that carries them.
# Each mod installs alone, so each mod keeps its own copy of these files.
# Usage: scripts/check-shared-copies.sh   (run from any folder)
# Exit codes: 0 all copies match, 1 a copy differs or a source file is missing.
# close-gate holds the source copy. After you change it, copy it to the other mods:
#   for copy in */hooks/critter.mjs; do cp close-gate/hooks/critter.mjs "$copy" 2>/dev/null; done
set -u
cd "$(dirname "$0")/.." || exit 1

status=0
for name in critter.mjs look.tsx; do
  source="close-gate/hooks/$name"
  if [ ! -f "$source" ]; then
    echo "missing source: $source" >&2
    status=1
    continue
  fi
  count=0
  for copy in */hooks/"$name"; do
    [ -f "$copy" ] || continue
    count=$((count + 1))
    if ! cmp -s "$source" "$copy"; then
      echo "differs from $source: $copy" >&2
      status=1
    fi
  done
  echo "$name: $count copies checked"
done
exit "$status"
