# Roteiro — Demo PortalFiscal IBS/CBS

Vídeo: `/opt/cursor/artifacts/portalfiscal-demo-walkthrough.mp4` (H.264 1280×720, ~3m26s, ~6,8 MB).
Cópia ≤15 MB: `/opt/cursor/artifacts/portalfiscal-demo-walkthrough-15mb.mp4` (mesmo arquivo).

Ambiente: PostgreSQL + Redis locais (Docker Compose indisponível na VM), `RTC_ENGINE_MODE=mock`, `AI_GATEWAY_MODE=mock`, `STORAGE_MODE=local`, captura/notificações mock.

## Seções e tempos

| # | Início | Fim | Seção / fala |
|---|--------|-----|--------------|
| 1 | 00:01.76 | 00:05.77 | PortalFiscal IBS/CBS. Walkthrough ponta a ponta para o dono do produto — escritório Contábil Vista (dados fictícios) |
| 2 | 00:05.77 | 00:08.58 | 1. Login do escritório com 2FA. Autenticação do tenant com TOTP — sem misturar com o backoffice |
| 3 | 00:10.32 | 00:15.45 | Tela de login do escritório. E-mail e senha do dono fictício Contábil Vista. |
| 4 | 00:15.65 | 00:20.45 | 2FA ativado: o sistema pede o código TOTP de 6 dígitos do autenticador. |
| 5 | 00:23.19 | 00:25.80 | 2. Visão Gestão (Dono). Overview do escritório, clientes e fila operacional |
| 6 | 00:25.80 | 00:32.52 | Dashboard do dono: carteira, status do trial e atalhos para prioridades e clientes. |
| 7 | 00:34.22 | 00:37.02 | 3. Clientes, upload XML e captura. Ingestão assíncrona com progresso (BullMQ + SSE) e integrações mock |
| 8 | 00:39.33 | 00:45.10 | Lista de estabelecimentos fictícios: Padaria Aurora, Horizonte e TechNorte. |
| 9 | 00:46.29 | 00:52.05 | Área de upload de XML/ZIP: o processamento é assíncrono e responde 202. |
| 10 | 00:53.78 | 01:00.19 | Integrações de captura (SIEG/Qive/Focus/Nuvem): aqui em modo mock local. |
| 11 | 01:00.19 | 01:02.99 | 4. Prioridades (Pareto + semáforo). Achados fiscais ordenados por risco — revisão humana |
| 12 | 01:04.96 | 01:11.69 | Semáforo e Pareto: concentra os 80% do risco fiscal para o analista agir. |
| 13 | 01:13.81 | 01:16.81 | 5. Catálogo com IA e aprovação humana. RAG restrito + candidatos oficiais — nada altera o catálogo sem aprovação |
| 14 | 01:18.85 | 01:25.25 | Catálogo de produtos: sugestões de CST/cClassTrib com confiança e base legal. |
| 15 | 01:26.98 | 01:33.06 | Aprovação humana obrigatória: a IA só sugere; o usuário do escritório decide. |
| 16 | 01:33.12 | 01:38.88 | Diálogo de aprovação grava auditoria — sem auto-aplicação no catálogo. |
| 17 | 01:38.95 | 01:41.56 | 6. Precificação 2027. Simulação determinística de preço/margem sob IBS/CBS |
| 18 | 01:43.76 | 01:49.86 | Simulador 2027: presets de alíquota e cenários preservar margem ou preço. |
| 19 | 01:50.06 | 01:56.49 | Resultado mostra CBS/IBS, preço final e delta — sem a LLM calcular valores. |
| 20 | 01:56.49 | 01:59.09 | 7. Simples Nacional vs Regime Regular. Comparativo assistido com versões oficiais mockadas |
| 21 | 02:01.47 | 02:07.23 | Premissas de faturamento e alíquotas para comparar Simples e Regular. |
| 22 | 02:07.35 | 02:13.44 | O comparativo exibe versões dos motores e o fiscal_rule_version_id ativo. |
| 23 | 02:13.44 | 02:16.04 | 8. Apuração assistida CBS. Batimento entre apurado e sistema — PDF white-label |
| 24 | 02:17.88 | 02:23.96 | Apuração CBS: histórico de batimentos e geração de PDF assistido. |
| 25 | 02:23.97 | 02:26.57 | 9. Central de Relatórios. PDF white-label, preview e entrega com confirmação |
| 26 | 02:28.64 | 02:34.73 | Central de relatórios: apuração, precificação e Simples vs Regular. |
| 27 | 02:34.74 | 02:40.50 | Histórico de PDFs white-label gerados (apuração, precificação, Simples). |
| 28 | 02:42.84 | 02:45.85 | 10. Backoffice e impersonação. Login de plataforma com 2FA obrigatório + banner READ_ONLY |
| 29 | 02:47.41 | 02:52.53 | Login interno da plataforma — segregado do JWT do escritório. |
| 30 | 02:52.87 | 02:58.95 | Backoffice mínimo: sessão de suporte e início de impersonação auditada. |
| 31 | 02:58.97 | 03:05.06 | Impersonação READ_ONLY exige motivo (ticket) e fica registrada em audit_logs. |
| 32 | 03:10.02 | 03:16.75 | Banner de impersonação no topo com cronômetro e Encerrar Sessão. |
| 33 | 03:19.56 | 03:24.07 | Fim da demonstração. Mocks locais: RTC, IA, storage, captura e WhatsApp/e-mail. Placeholders fora do vídeo: Equipe, Plano, API Keys, Validador. |

## Narração completa (PT-BR)

1. **[00:01.76–00:05.77]** PortalFiscal IBS/CBS. Walkthrough ponta a ponta para o dono do produto — escritório Contábil Vista (dados fictícios)
2. **[00:05.77–00:08.58]** 1. Login do escritório com 2FA. Autenticação do tenant com TOTP — sem misturar com o backoffice
3. **[00:10.32–00:15.45]** Tela de login do escritório. E-mail e senha do dono fictício Contábil Vista.
4. **[00:15.65–00:20.45]** 2FA ativado: o sistema pede o código TOTP de 6 dígitos do autenticador.
5. **[00:23.19–00:25.80]** 2. Visão Gestão (Dono). Overview do escritório, clientes e fila operacional
6. **[00:25.80–00:32.52]** Dashboard do dono: carteira, status do trial e atalhos para prioridades e clientes.
7. **[00:34.22–00:37.02]** 3. Clientes, upload XML e captura. Ingestão assíncrona com progresso (BullMQ + SSE) e integrações mock
8. **[00:39.33–00:45.10]** Lista de estabelecimentos fictícios: Padaria Aurora, Horizonte e TechNorte.
9. **[00:46.29–00:52.05]** Área de upload de XML/ZIP: o processamento é assíncrono e responde 202.
10. **[00:53.78–01:00.19]** Integrações de captura (SIEG/Qive/Focus/Nuvem): aqui em modo mock local.
11. **[01:00.19–01:02.99]** 4. Prioridades (Pareto + semáforo). Achados fiscais ordenados por risco — revisão humana
12. **[01:04.96–01:11.69]** Semáforo e Pareto: concentra os 80% do risco fiscal para o analista agir.
13. **[01:13.81–01:16.81]** 5. Catálogo com IA e aprovação humana. RAG restrito + candidatos oficiais — nada altera o catálogo sem aprovação
14. **[01:18.85–01:25.25]** Catálogo de produtos: sugestões de CST/cClassTrib com confiança e base legal.
15. **[01:26.98–01:33.06]** Aprovação humana obrigatória: a IA só sugere; o usuário do escritório decide.
16. **[01:33.12–01:38.88]** Diálogo de aprovação grava auditoria — sem auto-aplicação no catálogo.
17. **[01:38.95–01:41.56]** 6. Precificação 2027. Simulação determinística de preço/margem sob IBS/CBS
18. **[01:43.76–01:49.86]** Simulador 2027: presets de alíquota e cenários preservar margem ou preço.
19. **[01:50.06–01:56.49]** Resultado mostra CBS/IBS, preço final e delta — sem a LLM calcular valores.
20. **[01:56.49–01:59.09]** 7. Simples Nacional vs Regime Regular. Comparativo assistido com versões oficiais mockadas
21. **[02:01.47–02:07.23]** Premissas de faturamento e alíquotas para comparar Simples e Regular.
22. **[02:07.35–02:13.44]** O comparativo exibe versões dos motores e o fiscal_rule_version_id ativo.
23. **[02:13.44–02:16.04]** 8. Apuração assistida CBS. Batimento entre apurado e sistema — PDF white-label
24. **[02:17.88–02:23.96]** Apuração CBS: histórico de batimentos e geração de PDF assistido.
25. **[02:23.97–02:26.57]** 9. Central de Relatórios. PDF white-label, preview e entrega com confirmação
26. **[02:28.64–02:34.73]** Central de relatórios: apuração, precificação e Simples vs Regular.
27. **[02:34.74–02:40.50]** Histórico de PDFs white-label gerados (apuração, precificação, Simples).
28. **[02:42.84–02:45.85]** 10. Backoffice e impersonação. Login de plataforma com 2FA obrigatório + banner READ_ONLY
29. **[02:47.41–02:52.53]** Login interno da plataforma — segregado do JWT do escritório.
30. **[02:52.87–02:58.95]** Backoffice mínimo: sessão de suporte e início de impersonação auditada.
31. **[02:58.97–03:05.06]** Impersonação READ_ONLY exige motivo (ticket) e fica registrada em audit_logs.
32. **[03:10.02–03:16.75]** Banner de impersonação no topo com cronômetro e Encerrar Sessão.
33. **[03:19.56–03:24.07]** Fim da demonstração. Mocks locais: RTC, IA, storage, captura e WhatsApp/e-mail. Placeholders fora do vídeo: Equipe, Plano, API Keys, Validador.

## Credenciais demo (fictícias, só local)

- Escritório: Contábil Vista IBS/CBS
- Dono: `dono.demo@contabilvista.local` / `DemoSenhaForte10!` (+ TOTP)
- Suporte: `suporte.demo@fiscospulse.internal` / `DemoSenhaForte10!` (+ TOTP)

Segredos TOTP ficam em `scripts/demo/.runtime/demo-credentials.json` (gitignored).

## Fora do vídeo (placeholders / Sprint 5–6)

- `/app/equipe`, `/app/plano`, `/app/api-webhooks`
- `/validador` público
- Backoffice CRM completo
- Sidecars RTC Java oficiais (profile `rtc`)
