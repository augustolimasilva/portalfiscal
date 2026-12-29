#!/usr/bin/env python3
"""Gera áudio neural PT-BR (edge-tts) + SRT a partir de narration-v3.json."""
from __future__ import annotations

import asyncio
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NARRATION = Path(__file__).resolve().parent / "narration-v3.json"
OUT = Path(__file__).resolve().parent / ".runtime" / "tts-v3"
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


async def synth_one(voice: str, rate: str, pitch: str, text: str, dest: Path) -> None:
    import edge_tts

    last_err: Exception | None = None
    for attempt in range(1, 6):
        try:
            communicate = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
            await communicate.save(str(dest))
            if dest.exists() and dest.stat().st_size > 200:
                return
            raise RuntimeError(f"áudio vazio: {dest}")
        except Exception as exc:  # noqa: BLE001 — retry de rede TTS
            last_err = exc
            wait = min(30, 2 ** attempt)
            print(f"  retry {attempt}/5 em {wait}s: {exc}", flush=True)
            await asyncio.sleep(wait)
    assert last_err is not None
    raise last_err


async def main() -> None:
    data = json.loads(NARRATION.read_text(encoding="utf-8"))
    voice = data["voice"]
    rate = data.get("rate", "-8%")
    pitch = data.get("pitch", "-2Hz")
    OUT.mkdir(parents=True, exist_ok=True)
    ART.mkdir(parents=True, exist_ok=True)

    timeline = []
    cursor_ms = 0
    # Pausa curta entre seções (ms)
    gap_ms = 450

    concat_lines: list[str] = []
    srt_blocks: list[str] = []

    for idx, section in enumerate(data["sections"]):
        raw = OUT / f"{idx:02d}_{section['id']}.mp3"
        print(f"TTS [{section['id']}]…", flush=True)
        await synth_one(voice, rate, pitch, section["text"], raw)

        # Normaliza para wav 48k mono
        wav = OUT / f"{idx:02d}_{section['id']}.wav"
        subprocess.check_call(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(raw),
                "-ac",
                "1",
                "-ar",
                "48000",
                str(wav),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        dur_ms = int(round(ffprobe_duration(wav) * 1000))

        if idx > 0 and gap_ms > 0:
            silence = OUT / f"{idx:02d}_gap.wav"
            subprocess.check_call(
                [
                    "ffmpeg",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    "anullsrc=r=48000:cl=mono",
                    "-t",
                    f"{gap_ms / 1000:.3f}",
                    str(silence),
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            concat_lines.append(f"file '{silence.resolve()}'")
            cursor_ms += gap_ms

        start_ms = cursor_ms
        end_ms = cursor_ms + dur_ms
        concat_lines.append(f"file '{wav.resolve()}'")
        srt_blocks.append(
            f"{idx + 1}\n{ms_to_srt(start_ms)} --> {ms_to_srt(end_ms)}\n{section['text']}\n"
        )
        timeline.append(
            {
                "id": section["id"],
                "title": section.get("title"),
                "text": section["text"],
                "startMs": start_ms,
                "endMs": end_ms,
                "durationMs": dur_ms,
                "audioWav": str(wav),
            }
        )
        cursor_ms = end_ms

    concat_txt = OUT / "concat.txt"
    concat_txt.write_text("\n".join(concat_lines) + "\n", encoding="utf-8")
    narration_wav = OUT / "narration.wav"
    subprocess.check_call(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_txt),
            "-c:a",
            "pcm_s16le",
            str(narration_wav),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    # loudnorm → wav final + aac
    narration_norm = OUT / "narration-loudnorm.wav"
    subprocess.check_call(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(narration_wav),
            "-af",
            "loudnorm=I=-16:TP=-1.5:LRA=11",
            "-ar",
            "48000",
            str(narration_norm),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    srt_path = OUT / "walkthrough.srt"
    srt_path.write_text("\n".join(srt_blocks) + "\n", encoding="utf-8")
    timeline_path = OUT / "timeline.json"
    timeline_path.write_text(
        json.dumps(
            {
                "voice": voice,
                "rate": rate,
                "pitch": pitch,
                "durationMs": cursor_ms,
                "sections": timeline,
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )

    # Cópia para artefatos
    (ART / "portalfiscal-demo-v3-walkthrough.srt").write_text(
        srt_path.read_text(encoding="utf-8"), encoding="utf-8"
    )
    print(
        json.dumps(
            {
                "voice": voice,
                "durationSec": round(cursor_ms / 1000, 2),
                "sections": len(timeline),
                "narration": str(narration_norm),
                "srt": str(srt_path),
            },
            indent=2,
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    asyncio.run(main())
