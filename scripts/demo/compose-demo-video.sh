#!/usr/bin/env bash
# Compõe MP4 H.264 com legendas queimadas + narração espeak-ng (quando disponível).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RUNTIME="$ROOT/scripts/demo/.runtime/recording"
ART="/opt/cursor/artifacts"
mkdir -p "$ART" "$RUNTIME/audio"

RAW="$RUNTIME/walkthrough-raw.webm"
SRT="$RUNTIME/walkthrough.srt"
CUES="$RUNTIME/cues.json"
OUT_FULL="$ART/portalfiscal-demo-walkthrough.mp4"
OUT_COMPRESSED="$ART/portalfiscal-demo-walkthrough-15mb.mp4"
NARRATION_WAV="$RUNTIME/audio/narration.wav"
NARRATION_LIST="$RUNTIME/audio/concat.txt"

if [[ ! -f "$RAW" ]]; then
  echo "Vídeo bruto não encontrado: $RAW" >&2
  exit 1
fi

# Duração do vídeo
DUR=$(ffprobe -v error -show_entries format=duration -of default=nk=1:nw=1 "$RAW")
echo "Duração bruta: ${DUR}s"

# Gera narração concatenando falas do cues.json (espeak-ng)
python3 - <<'PY' "$CUES" "$RUNTIME/audio" "$NARRATION_LIST"
import json, subprocess, sys, os
cues_path, audio_dir, list_path = sys.argv[1:4]
data = json.load(open(cues_path))
cues = data["cues"]
os.makedirs(audio_dir, exist_ok=True)
parts = []
cursor = 0.0
for i, c in enumerate(cues):
    start = c["startMs"] / 1000.0
    end = c["endMs"] / 1000.0
    gap = max(0.0, start - cursor)
    if gap > 0.05:
        silence = os.path.join(audio_dir, f"silence_{i:03d}.wav")
        subprocess.check_call([
            "ffmpeg", "-y", "-f", "lavfi", "-i", f"anullsrc=r=22050:cl=mono",
            "-t", f"{gap:.3f}", "-q:a", "9", silence
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        parts.append(silence)
    wav = os.path.join(audio_dir, f"cue_{i:03d}.wav")
    # espeak-ng PT-BR
    subprocess.check_call([
        "espeak-ng", "-v", "pt-br", "-s", "155", "-w", wav, c["text"]
    ])
    # stretch/pad to cue window if shorter; if longer keep natural
    cue_len = max(0.4, end - start)
    probed = float(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=nk=1:nw=1", wav
    ]).decode().strip() or "0")
    if probed < cue_len - 0.05:
        padded = os.path.join(audio_dir, f"cue_{i:03d}_pad.wav")
        pad = cue_len - probed
        subprocess.check_call([
            "ffmpeg", "-y", "-i", wav, "-af", f"apad=pad_dur={pad:.3f}", padded
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        parts.append(padded)
    else:
        parts.append(wav)
    cursor = end

# pad to full duration if needed
full = float(data.get("durationMs", cues[-1]["endMs"] if cues else 0)) / 1000.0
if cursor < full - 0.05:
    silence = os.path.join(audio_dir, "silence_tail.wav")
    subprocess.check_call([
        "ffmpeg", "-y", "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono",
        "-t", f"{full - cursor:.3f}", silence
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    parts.append(silence)

with open(list_path, "w") as f:
    for p in parts:
        f.write(f"file '{p}'\n")
print(f"partes de áudio: {len(parts)}")
PY

ffmpeg -y -f concat -safe 0 -i "$NARRATION_LIST" -c:a pcm_s16le "$NARRATION_WAV"

# Queima legendas + muxa áudio
# Caminho do SRT precisa escapar para o filtro subtitles
SRT_ESC="${SRT//:/\\:}"
ffmpeg -y -i "$RAW" -i "$NARRATION_WAV" \
  -vf "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,subtitles=${SRT_ESC}:force_style='FontName=DejaVu Sans,FontSize=16,PrimaryColour=&H00FFFFFF&,OutlineColour=&H80000000&,BorderStyle=3,Outline=1,Shadow=0,MarginV=28'" \
  -c:v libx264 -preset medium -crf 23 -pix_fmt yuv420p \
  -c:a aac -b:a 128k -shortest \
  -movflags +faststart \
  "$OUT_FULL"

SIZE=$(stat -c%s "$OUT_FULL")
echo "MP4 full: $OUT_FULL ($SIZE bytes)"

# Versão comprimida ≤ 15 MB se necessário
LIMIT=$((15 * 1024 * 1024))
if (( SIZE > LIMIT )); then
  # estima bitrate alvo com margem
  DUR_INT=${DUR%.*}
  DUR_INT=${DUR_INT:-300}
  TARGET_BITRATE=$(( (LIMIT * 8 / DUR_INT) - 160000 ))
  if (( TARGET_BITRATE < 400000 )); then TARGET_BITRATE=400000; fi
  echo "Comprimindo para ~15MB (vídeo ~${TARGET_BITRATE} bps)…"
  ffmpeg -y -i "$OUT_FULL" \
    -c:v libx264 -preset slow -b:v "$TARGET_BITRATE" -maxrate "$TARGET_BITRATE" -bufsize $((TARGET_BITRATE * 2)) \
    -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart \
    "$OUT_COMPRESSED"
  echo "MP4 comprimido: $OUT_COMPRESSED ($(stat -c%s "$OUT_COMPRESSED") bytes)"
else
  cp -f "$OUT_FULL" "$OUT_COMPRESSED"
  echo "Já abaixo de 15MB — cópia em $OUT_COMPRESSED"
fi
