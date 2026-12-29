# Demo walkthrough — PortalFiscal

Scripts auxiliares para gravar a demonstração local (não fazem parte do produto).

## Pré-requisitos

- PostgreSQL 16 + Redis 7 (ou `docker compose -f infra/docker-compose.yml up -d postgres redis minio`)
- `.env` a partir de `.env.example` com mocks:
  - `RTC_ENGINE_MODE=mock`
  - `AI_GATEWAY_MODE=mock`
  - `STORAGE_MODE=local`
  - `CAPTURE_ADAPTER_MODE=mock`
  - `NOTIFICATION_ADAPTER_MODE=mock`
- `pnpm install`, `pnpm --filter @saas-fiscal/database build`, migrate deploy
- API `:3001` e web `:3000`
- `ffmpeg`, `edge-tts` (`pip install edge-tts`), Playwright Chromium

## Pipeline v3.1 (recomendado)

Narração neural PT-BR (`pt-BR-AntonioNeural`) para contador fiscal — sem jargão de software, sem legendas (só áudio + imagem), loudnorm, MP4 ≤15 MB.

```bash
source scripts/demo/load-env.sh
python3 scripts/demo/generate-tts-v3.py
node scripts/demo/seed-demo-v3.mjs
node scripts/demo/record-walkthrough-v3.mjs
python3 scripts/demo/sync-narration-to-marks.py
bash scripts/demo/compose-demo-video-v3.sh
```

Artefatos: `/opt/cursor/artifacts/portalfiscal-demo-v3.1-*`

## Pipeline v1 (legado espeak)

```bash
node scripts/demo/seed-demo.mjs
node scripts/demo/record-walkthrough.mjs
bash scripts/demo/compose-demo-video.sh
```

Credenciais geradas: `scripts/demo/.runtime/` (gitignored).
Roteiro: [ROTEIRO-DEMO.md](./ROTEIRO-DEMO.md).
