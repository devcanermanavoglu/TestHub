#!/bin/sh
set -eu

# The sandbox runs this shell as PID 1. Use Xvfb's readiness file descriptor.
mkdir -p -m 1777 /tmp/.X11-unix
ready=$(mktemp)
log=$(mktemp)
Xvfb -displayfd 3 -screen 0 1920x1080x24 -nolisten tcp 3>"$ready" 2>"$log" &
server=$!
trap 'kill "$server" 2>/dev/null || true; rm -f "$ready" "$log"' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

for attempt in $(seq 1 100); do
  if read -r display < "$ready"; then
    DISPLAY=":$display" "$@"
    exit $?
  fi
  if ! kill -0 "$server" 2>/dev/null; then
    echo 'Xvfb exited before the virtual display was ready' >&2
    cat "$log" >&2
    exit 1
  fi
  sleep 0.1
done

echo 'Timed out waiting for the Xvfb virtual display' >&2
cat "$log" >&2
exit 1
