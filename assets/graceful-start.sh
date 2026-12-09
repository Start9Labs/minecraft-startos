#!/bin/bash
set -uo pipefail

grace=${GRACEFUL_STOP_GRACE:-100}

# The installer has applied the pack before invoking SERVER_RUNNER.
if [[ -n ${START9_PACK_CACHE_KEY:-} ]]; then
  printf '%s\n' "$START9_PACK_CACHE_KEY" > "$START9_PACK_CACHE_KEY_FILE"
fi

stop_server() {
  echo "graceful-start: stop requested" >&2
  local deadline=$((SECONDS + grace)) reply
  while ((SECONDS < deadline)) && kill -0 "$child" 2>/dev/null; do
    # rcon-cli can exit zero without receiving a reply.
    if reply=$(timeout --foreground --signal=KILL 3s rcon-cli stop 2>/dev/null) && [[ -n $reply ]]; then
      echo "graceful-start: stop accepted over RCON" >&2
      return
    fi
    ((SECONDS < deadline)) && sleep 2
  done
  if kill -TERM "$child" 2>/dev/null; then
    echo "graceful-start: no RCON stop reply; signalled mc-server-runner" >&2
  fi
}

# The runner must not receive the daemon's process-group SIGTERM.
setsid mc-server-runner "$@" &
child=$!
trap stop_server TERM INT

# `wait` returns early when a trapped signal arrives; keep waiting until the child exits.
while true; do
  wait "$child"
  status=$?
  kill -0 "$child" 2>/dev/null || exit "$status"
done
