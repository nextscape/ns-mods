#!/bin/sh
# Plays a wav for voice-notify (macOS, Linux). The mod (hooks/speak.ts) calls it:
#   play.sh <lock file> <player> <wav>
# Clips of two sessions at once cannot be made out, so only the one that makes
# the lock file plays. The shell itself makes it (set -C: only when it is not
# there), not mkdir: Ubuntu 26.04's (uutils) lets two at once both succeed.
# When the lock is not free after 20 seconds, the clip plays over the other. The
# file holds its owner's process id: one whose owner is gone is removed at once,
# and an empty one after over a minute.
lock=$1
player=$2
wav=$3
held=0
child=
release() {
  if [ "$held" = 1 ] && [ "$(cat "$lock" 2>/dev/null)" = "$$" ]; then rm -f "$lock"; fi
  held=0
}
# Told to stop (the session closes): the clip stops, and the lock goes with it.
trap '[ -n "$child" ] && kill "$child" 2>/dev/null; release; exit 143' HUP INT TERM

# Removes the lock when its owner is gone. It is moved aside first: should
# another session have replaced it since it was read, it is put back.
clear_stale() {
  [ -f "$lock" ] || return 1
  owner=$(cat "$lock" 2>/dev/null)
  if [ -n "$owner" ]; then kill -0 "$owner" 2>/dev/null && return 1
  else [ -n "$(find "$lock" -maxdepth 0 -mmin +1 2>/dev/null)" ] || return 1; fi
  mv "$lock" "$lock.$$" 2>/dev/null || return 1
  if [ "$(cat "$lock.$$" 2>/dev/null)" != "$owner" ]; then ln "$lock.$$" "$lock" 2>/dev/null; fi
  rm -f "$lock.$$"
}

i=0
while [ "$i" -lt 200 ]; do
  if (set -C; echo "$$" > "$lock") 2>/dev/null; then held=1; break; fi
  # A stale lock is removed and taken again at once (checked once a second).
  # What cannot be removed (a folder, say) is simply waited on.
  if [ $((i % 10)) -eq 0 ] && clear_stale; then i=$((i + 1)); continue; fi
  sleep 0.1
  i=$((i + 1))
done
# In the background, as a trap waits for a command in the foreground to end.
"$player" "$wav" >/dev/null 2>&1 &
child=$!
wait "$child"
status=$?
release
exit "$status"
