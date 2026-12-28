#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="${ROOT}/.env"
while IFS= read -r line || [[ -n "$line" ]]; do
  [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
  key="${line%%=*}"
  val="${line#*=}"
  # strip surrounding quotes
  if [[ "$val" =~ ^\".*\"$ ]]; then val="${val:1:${#val}-2}"; fi
  if [[ "$val" =~ ^\'.*\'$ ]]; then val="${val:1:${#val}-2}"; fi
  export "$key=$val"
done < "$ENV_FILE"
export CAPTURE_ADAPTER_MODE="${CAPTURE_ADAPTER_MODE:-mock}"
export NOTIFICATION_ADAPTER_MODE="${NOTIFICATION_ADAPTER_MODE:-mock}"
