#!/usr/bin/env bash
# Check that the shared hook files are identical in every mod that carries them.
# Each mod installs alone, so each mod keeps its own copy of these files.
# Usage: scripts/check-shared-copies.sh [--fix | --help]   (run from any folder)
#   --fix copies each source file over the copies that differ. close-gate holds the source of each file
#   except files.ts, which deliverable-dock holds.
# Exit codes: 0 all copies match, 1 a copy differs or a source file is missing, 2 bad argument.
set -u
cd "$(dirname "$0")/.." || exit 1

fix=0
case "${1:-}" in
  --fix) fix=1 ;;
  -h|--help) sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  "") ;;
  *) echo "unknown argument: $1 (try --help)" >&2; exit 2 ;;
esac

status=0
for source in close-gate/hooks/{critter.mjs,look.tsx,band.tsx,chat.ts,live.ts} deliverable-dock/hooks/files.ts; do
  name="${source##*/}"
  if [ ! -f "$source" ]; then
    echo "missing source: $source" >&2
    status=1
    continue
  fi
  count=0
  for copy in */hooks/"$name"; do
    [ -f "$copy" ] || continue
    count=$((count + 1))
    cmp -s "$source" "$copy" && continue
    if [ "$fix" -eq 1 ] && cp "$source" "$copy"; then
      echo "updated $copy"
    else
      echo "differs from $source: $copy" >&2
      status=1
    fi
  done
  echo "$name: $count copies checked"
done
exit "$status"
