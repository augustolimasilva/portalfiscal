# Roteiro Demo PortalFiscal v3.1

Público: **contador fiscal / dono de escritório**. Narração em linguagem contábil (IBS/CBS, LC 214/2025, CRC). Sem jargão de software. **Sem legendas.**

Voz: **pt-BR-AntonioNeural** (edge-tts) · loudnorm I=-16 · alvo 6–9 min · MP4 ≤15 MB.

## Fluxo

| # | Seção | Tela | Foco da fala |
|---|-------|------|--------------|
| 1 | Abertura | title card | O que é o PortalFiscal e para quem |
| 2 | Acesso | login + 2FA | Proteção da carteira |
| 3 | Visão do dono | Gestão | Onde está o risco na competência |
| 4 | Entrada das notas | Clientes + pacote ZIP | XML lido → IBS/CBS recalculados → achado |
| 5 | Progresso do lote | painel de lote | Feedback ao analista |
| 6 | Integração | captura | Notas também chegam da integração |
| 7 | Quem atacar primeiro | Prioridades | Risco em R$ (Horizonte ~R$ 1.500) |
| 8 | Achado | declarado vs recalculado | Fundamentação + CRC |
| 9 | Classificação | Catálogo | Sistema sugere; contador aprova |
| 10 | Aprovação | dialog | Decisão registrada |
| 11 | Precificação 2027 | simulador | Preço/margem sob a reforma |
| 12 | Simples vs regular | comparativo | Tese de regime |
| 13 | Apuração CBS | batimento | Fechamento da competência |
| 14 | Relatório | PDF white-label | Evidência para o cliente |
| 15 | Alerta | modal WhatsApp/e-mail | Prévia + confirmação + enviado |
| 16 | Suporte | banner visualização | Acesso autorizado e limitado |
| 17 | Fecho | title card | Ciclo completo |

## Regenerar

```bash
source scripts/demo/load-env.sh
python3 scripts/demo/generate-tts-v3.py
node scripts/demo/seed-demo-v3.mjs
node scripts/demo/record-walkthrough-v3.mjs
python3 scripts/demo/sync-narration-to-marks.py
bash scripts/demo/compose-demo-video-v3.sh
```
