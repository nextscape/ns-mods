#!/bin/sh
# Plays a wav for voice-notify (macOS, Linux). The mod (hooks/speak.ts) calls it:
#   play.sh <lock directory> <player> <wav>
# Clips of two sessions at once cannot be made out, so only the one that makes
# the lock directory plays (of mkdir calls made together, one succeeds).
# When the lock is not free after 20 seconds, the clip plays over the other. The
# holder's process id is in <lock directory>.pid: a lock whose holder is gone is
# removed at once, and one with no such file after over a minute.
lock=$1
player=$2
wav=$3
held=0
child=
release() {
  if [ "$held" = 1 ]; then rm -f "$lock.pid"; rmdir "$lock" 2>/dev/null; held=0; fi
}
# Told to stop (the session closes): the clip stops, and the lock goes with it.
trap '[ -n "$child" ] && kill "$child" 2>/dev/null; release; exit 143' HUP INT TERM

stale() {
  owner=$(cat "$lock.pid" 2>/dev/null)
  if [ -n "$owner" ]; then ! kill -0 "$owner" 2>/dev/null
  else [ -n "$(find "$lock" -maxdepth 0 -mmin +1 2>/dev/null)" ]; fi
}

i=0
while [ "$i" -lt 200 ]; do
  if mkdir "$lock" 2>/dev/null; then held=1; echo "$$" > "$lock.pid"; break; fi
  # A stale lock is removed and taken again at once (checked once a second).
  # One that cannot be removed (a file inside, say) is simply waited on.
  if [ $((i % 10)) -eq 0 ] && stale; then
    rm -f "$lock.pid"
    if rmdir "$lock" 2>/dev/null; then continue; fi
  fi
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
