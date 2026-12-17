# Source this file from the repository root. Never evaluate the settings as shell code.
if [ -z "${DT_IP:-}" ] && [ -f .dt-ip ]; then
  DT_IP=$(cat .dt-ip)
fi
export DT_IP="${DT_IP:-127.0.0.1}"
export DT_PORT="${DT_PORT:-8443}"
case "$DT_IP" in *[!0-9.]*) echo 'Invalid DT_IP' >&2; exit 1;; esac
case "$DT_PORT" in *[!0-9]*) echo 'Invalid DT_PORT' >&2; exit 1;; esac
