# Roteiro Demo PortalFiscal v3 (Augusto)

Narração explicativa (porquê + encadeamento), voz **pt-BR-AntonioNeural** (edge-tts), uma camada de legenda queimada, loudnorm I=-16.

Duração alvo: **6–9 min**. Áudio TTS ~**5:53**; vídeo acompanha as seções com padding de UI.

## Fluxo narrado

| # | Seção | O que o usuário vê | O que a fala explica |
|---|-------|--------------------|----------------------|
| 1 | Abertura (20–30s) | Title card + landing | O que é o PortalFiscal e para quem (dono + analista) |
| 2 | Login 2FA | `/login` → TOTP | Isolamento tenant vs plataforma |
| 3 | Gestão | `/app/gestao` semáforo | Onde está o risco da carteira (AMBER Padaria, GREEN TechNorte, Horizonte a carregar) |
| 4 | Importação ZIP | `/app/clientes` + dropzone | Problema da entrada; por trás: parse XML → recalcula IBS/CBS → achado |
| 5 | Progresso SSE | painel de lote | Feedback em tempo real; alimenta Prioridades |
| 6 | Captura | integrações (mock) | Mesma esteira, provedor mock local |
| 7 | Prioridades | `/app/prioridades` | Pareto: Horizonte vermelho (~R$ 1.500), Padaria âmbar, TechNorte verde |
| 8 | Achado | declarado vs recalculado + CRC | Diferença em R$; decisão do analista |
| 9 | Catálogo + IA | `/app/catalogo` | Candidatos oficiais; IA não grava sozinha |
| 10 | Aprovação | dialog approve | Auditoria humana obrigatória |
| 11 | Precificação 2027 | simulador | Motor determinístico; números reais |
| 12 | Simples vs Regular | comparativo | Tese de regime versionada |
| 13 | Apuração CBS | batimento | Ponte auditoria → fechamento |
| 14 | Relatório PDF | white-label + download | Evidência para o cliente |
| 15 | Alerta | WhatsApp/e-mail confirm (mock) | Nada dispara sozinho |
| 16 | Admin + impersonação | banner READ_ONLY | Suporte com cronômetro |
| 17 | Fecho | title card | Ciclo completo recapitulado |

## Dados da demo (fictícios)

- Escritório: Contábil Vista IBS/CBS
- Clientes: Padaria Aurora (AMBER), Distribuidora Horizonte (RED após ZIP), TechNorte (GREEN)
- Competência: 2026-11 · CBS mock 0,9% · IBS mock 0,1%
- Risco estimado do lote Horizonte: **~R$ 1.526,60**
- Captura / WhatsApp / e-mail: **mock local** (dito na narração)

## Como regenerar

```bash
source scripts/demo/load-env.sh
python3 scripts/demo/generate-tts-v3.py
node scripts/demo/seed-demo-v3.mjs
node scripts/demo/record-walkthrough-v3.mjs
bash scripts/demo/compose-demo-video-v3.sh
```

Artefatos: `/opt/cursor/artifacts/portalfiscal-demo-v3-walkthrough*.mp4` + `.srt`
