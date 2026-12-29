#!/usr/bin/env bash
# Compõe MP4 H.264 v3: vídeo Playwright + narração edge-tts (já loudnorm) + 1 camada SRT.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RUNTIME="$ROOT/scripts/demo/.runtime/recording-v3"
TTS="$ROOT/scripts/demo/.runtime/tts-v3"
ART="/opt/cursor/artifacts"
mkdir -p "$ART"

RAW="$RUNTIME/walkthrough-raw.webm"
if [[ ! -f "$RAW" ]]; then
  # Playwright grava com nome aleatório — pega o .webm mais recente
  RAW="$(ls -t "$RUNTIME"/*.webm 2>/dev/null | head -1 || true)"
fi
SRT="${1:-$TTS/walkthrough.srt}"
NARRATION="$TTS/narration-loudnorm.wav"
MARKS="$RUNTIME/marks.json"
OUT_FULL="$ART/portalfiscal-demo-v3-walkthrough.mp4"
OUT_COMPRESSED="$ART/portalfiscal-demo-v3-walkthrough-15mb.mp4"

if [[ -z "${RAW:-}" || ! -f "$RAW" ]]; then
  echo "Vídeo bruto não encontrado em $RUNTIME" >&2
  exit 1
fi
if [[ ! -f "$NARRATION" ]]; then
  echo "Narração não encontrada: $NARRATION" >&2
  exit 1
fi
if [[ ! -f "$SRT" ]]; then
  echo "SRT não encontrado: $SRT" >&2
  exit 1
fi

# Normaliza caminho do raw
if [[ "$(basename "$RAW")" != "walkthrough-raw.webm" ]]; then
  cp -f "$RAW" "$RUNTIME/walkthrough-raw.webm"
  RAW="$RUNTIME/walkthrough-raw.webm"
fi

VID_DUR=$(ffprobe -v error -show_entries format=duration -of default=nk=1:nw=1 "$RAW")
AUD_DUR=$(ffprobe -v error -show_entries format=duration -of default=nk=1:nw=1 "$NARRATION")
echo "Vídeo: ${VID_DUR}s · Áudio: ${AUD_DUR}s"

# Se o vídeo for mais curto que o áudio, pad com o último frame; se mais longo, corta no áudio.
# Sync aproximado: seções do record já miram durationMs do TTS.
SRT_ESC="${SRT//:/\\:}"
SRT_ESC="${SRT_ESC//\'/\\\'}"

ffmpeg -y -i "$RAW" -i "$NARRATION" \
  -vf "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=30,subtitles=${SRT_ESC}:force_style='FontName=DejaVu Sans,FontSize=15,PrimaryColour=\&H00FFFFFF\&,OutlineColour=\&H80000000\&,BorderStyle=3,Outline=1,Shadow=0,MarginV=26'" \
  -c:v libx264 -preset medium -crf 22 -pix_fmt yuv420p \
  -c:a aac -b:a 128k -ar 48000 \
  -shortest \
  -movflags +faststart \
  "$OUT_FULL"

SIZE=$(stat -c%s "$OUT_FULL")
FINAL_DUR=$(ffprobe -v error -show_entries format=duration -of default=nk=1:nw=1 "$OUT_FULL")
echo "MP4 full: $OUT_FULL ($SIZE bytes, ${FINAL_DUR}s)"

# Copia SRT e marks para artefatos
cp -f "$SRT" "$ART/portalfiscal-demo-v3-walkthrough.srt"
[[ -f "$MARKS" ]] && cp -f "$MARKS" "$ART/portalfiscal-demo-v3-marks.json"

LIMIT=$((15 * 1024 * 1024))
if (( SIZE > LIMIT )); then
  DUR_INT=${FINAL_DUR%.*}
  DUR_INT=${DUR_INT:-420}
  # margem para áudio + container
  TARGET_BITRATE=$(( (LIMIT * 8 / DUR_INT) - 180000 ))
  if (( TARGET_BITRATE < 350000 )); then TARGET_BITRATE=350000; fi
  echo "Comprimindo para ≤15MB (vídeo ~${TARGET_BITRATE} bps)…"
  ffmpeg -y -i "$OUT_FULL" \
    -c:v libx264 -preset slow -b:v "$TARGET_BITRATE" -maxrate "$TARGET_BITRATE" -bufsize $((TARGET_BITRATE * 2)) \
    -pix_fmt yuv420p -c:a aac -b:a 96k -ar 48000 -movflags +faststart \
    "$OUT_COMPRESSED"
  echo "MP4 comprimido: $OUT_COMPRESSED ($(stat -c%s "$OUT_COMPRESSED") bytes)"
else
  cp -f "$OUT_FULL" "$OUT_COMPRESSED"
  echo "Já ≤15MB — cópia em $OUT_COMPRESSED"
fi

# Metadados
python3 - <<PY
import json, os
art = "$ART"
meta = {
  "voice": "pt-BR-AntonioNeural",
  "videoFull": "$OUT_FULL",
  "video15mb": "$OUT_COMPRESSED",
  "srt": "$ART/portalfiscal-demo-v3-walkthrough.srt",
  "durationSec": float("$FINAL_DUR"),
  "sizeFullBytes": int("$SIZE"),
  "size15mbBytes": os.path.getsize("$OUT_COMPRESSED"),
}
open(f"{art}/portalfiscal-demo-v3-meta.json", "w").write(json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
print(json.dumps(meta, indent=2, ensure_ascii=False))
PY
