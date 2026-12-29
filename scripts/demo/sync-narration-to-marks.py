#!/usr/bin/env python3
"""Alinha wavs TTS às marcas do Playwright e regenera SRT sincronizado."""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = ROOT / "scripts/demo/.runtime"
TTS = RUNTIME / "tts-v3"
REC = RUNTIME / "recording-v3"
ART = Path("/opt/cursor/artifacts")


def ffprobe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=nk=1:nw=1",
            str(path),
        ],
        text=True,
    ).strip()
    return float(out or "0")


def ms_to_srt(ms: int) -> str:
    h = ms // 3_600_000
    m = (ms % 3_600_000) // 60_000
    s = (ms % 60_000) // 1000
    milli = ms % 1000
    return f"{h:02d}:{m:02d}:{s:02d},{milli:03d}"


def make_silence(path: Path, ms: int) -> None:
    if ms <= 0:
        return
    subprocess.check_call(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=mono",
            "-t",
            f"{ms / 1000:.3f}",
            str(path),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def main() -> None:
    timeline = json.loads((TTS / "timeline.json").read_text(encoding="utf-8"))
    marks_data = json.loads((REC / "marks.json").read_text(encoding="utf-8"))
    marks = {m["id"]: m for m in marks_data["marks"]}
    out = REC / "synced-audio"
    out.mkdir(parents=True, exist_ok=True)

    parts: list[Path] = []
    srt_blocks: list[str] = []
    cursor_ms = 0
    idx = 0

    for section in timeline["sections"]:
        sid = section["id"]
        mark = marks.get(sid)
        if not mark:
            raise SystemExit(f"marca ausente: {sid}")
        start_ms = int(mark["startMs"])
        end_ms = int(mark["endMs"])
        wav = Path(section["audioWav"])
        audio_ms = int(round(ffprobe_duration(wav) * 1000))
        window_ms = max(0, end_ms - start_ms)

        # Silêncio até o início da seção
        gap = start_ms - cursor_ms
        if gap > 20:
            sil = out / f"{idx:02d}_gap.wav"
            make_silence(sil, gap)
            parts.append(sil)
            cursor_ms += gap

        # Áudio da seção: se maior que a janela, corta; se menor, pad no fim
        clipped = out / f"{idx:02d}_{sid}.wav"
        if audio_ms > window_ms + 50:
            subprocess.check_call(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(wav),
                    "-t",
                    f"{window_ms / 1000:.3f}",
                    "-ar",
                    "48000",
                    "-ac",
                    "1",
                    str(clipped),
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            spoken_ms = window_ms
        elif audio_ms < window_ms - 50:
            pad = window_ms - audio_ms
            subprocess.check_call(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(wav),
                    "-af",
                    f"apad=pad_dur={pad / 1000:.3f}",
                    "-ar",
                    "48000",
                    "-ac",
                    "1",
                    str(clipped),
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            spoken_ms = audio_ms
        else:
            subprocess.check_call(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(wav),
                    "-ar",
                    "48000",
                    "-ac",
                    "1",
                    str(clipped),
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            spoken_ms = audio_ms

        parts.append(clipped)
        srt_start = cursor_ms
        srt_end = cursor_ms + min(spoken_ms, window_ms)
        srt_blocks.append(
            f"{idx + 1}\n{ms_to_srt(srt_start)} --> {ms_to_srt(srt_end)}\n{section['text']}\n"
        )
        cursor_ms = start_ms + window_ms
        # Se clipou/padou, cursor deve estar em end_ms
        cursor_ms = end_ms
        idx += 1

    # Tail silence até duração do vídeo se necessário
    video = REC / "walkthrough-raw.webm"
    vid_ms = int(round(ffprobe_duration(video) * 1000))
    if vid_ms > cursor_ms + 50:
        sil = out / "zz_tail.wav"
        make_silence(sil, vid_ms - cursor_ms)
        parts.append(sil)
        cursor_ms = vid_ms

    concat = out / "concat.txt"
    concat.write_text(
        "\n".join(f"file '{p.resolve()}'" for p in parts) + "\n", encoding="utf-8"
    )
    raw = out / "narration-synced.wav"
    subprocess.check_call(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat),
            "-c:a",
            "pcm_s16le",
            str(raw),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    norm = out / "narration-synced-loudnorm.wav"
    subprocess.check_call(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(raw),
            "-af",
            "loudnorm=I=-16:TP=-1.5:LRA=11",
            "-ar",
            "48000",
            str(norm),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    srt_path = REC / "walkthrough-synced.srt"
    srt_path.write_text("\n".join(srt_blocks) + "\n", encoding="utf-8")
    ART.mkdir(parents=True, exist_ok=True)
    (ART / "portalfiscal-demo-v3-walkthrough.srt").write_text(
        srt_path.read_text(encoding="utf-8"), encoding="utf-8"
    )

    # Copia para o caminho esperado pelo compose
    dest = TTS / "narration-loudnorm.wav"
    subprocess.check_call(["cp", "-f", str(norm), str(dest)])
    (TTS / "walkthrough.srt").write_text(
        srt_path.read_text(encoding="utf-8"), encoding="utf-8"
    )

    print(
        json.dumps(
            {
                "videoMs": vid_ms,
                "audioMs": int(round(ffprobe_duration(norm) * 1000)),
                "sections": idx,
                "narration": str(dest),
                "srt": str(srt_path),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
