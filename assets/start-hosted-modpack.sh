#!/bin/bash
set -eu

if [[ ! -f $START9_PACK_CACHE_KEY_FILE ]] ||
  [[ $(<"$START9_PACK_CACHE_KEY_FILE") != "$START9_PACK_CACHE_KEY" ]]; then
  rm -f "$START9_PACK_CACHE_KEY_FILE"
  export MODRINTH_FORCE_SYNCHRONIZE=TRUE
fi

exec /image/scripts/start "$@"
