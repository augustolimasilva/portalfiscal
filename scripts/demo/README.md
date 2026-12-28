# Demo walkthrough — PortalFiscal

Scripts auxiliares para gravar a demonstração local (não fazem parte do produto).

## Pré-requisitos

- PostgreSQL 16 + Redis 7 (ou `docker compose -f infra/docker-compose.yml up -d postgres redis minio`)
- `.env` a partir de `.env.example` com mocks:
  - `RTC_ENGINE_MODE=mock`
  - `AI_GATEWAY_MODE=mock`
  - `STORAGE_MODE=local`
  - `CAPTURE_ADAPTER_MODE=mock`
- `pnpm install`, `pnpm --filter @saas-fiscal/database build`, migrate deploy
- API `:3001` e web `:3000`
- `ffmpeg`, `espeak-ng`, Playwright Chromium

## Uso

```bash
# sobe API/web com as variáveis do .env
pnpm --filter @saas-fiscal/api dev
pnpm --filter @saas-fiscal/web dev

# popula tenant/clientes/XMLs/relatórios fictícios
node scripts/demo/seed-demo.mjs

# grava walkthrough (legendas on-screen + cues)
node scripts/demo/record-walkthrough.mjs

# queima legendas + narração TTS e gera MP4 em /opt/cursor/artifacts
bash scripts/demo/compose-demo-video.sh
```

Credenciais geradas: `scripts/demo/.runtime/` (gitignored).
Roteiro: [ROTEIRO-DEMO.md](./ROTEIRO-DEMO.md).
