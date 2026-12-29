#!/usr/bin/env bash
# Carrega .env do monorepo (seguro para source e execução direta).
set -euo pipefail
_DEMO_LOAD_ENV_SRC="${BASH_SOURCE[0]:-$0}"
ROOT="$(cd "$(dirname "$_DEMO_LOAD_ENV_SRC")/../.." && pwd)"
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
