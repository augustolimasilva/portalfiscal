# Roteiro — Demo PortalFiscal IBS/CBS (revisão banner)

Vídeo: `/opt/cursor/artifacts/portalfiscal-demo-walkthrough.mp4` (H.264 1280×720).
Cópia ≤15 MB: `/opt/cursor/artifacts/portalfiscal-demo-walkthrough-15mb.mp4`.

## Correção nesta revisão

A legenda do banner (~3:10 no vídeo anterior) afirmava o banner sem ele estar na tela.
**Causa:** falha da gravação — cookie `fp_access` residual do login do escritório fazia o `TenantAuthGuard` preferir a sessão tenant (sem `impersonationId`), então `/app/gestao` abria como dono normal. O produto na main **renderiza** o banner quando só há cookies de plataforma + sessão `support_impersonations` ativa.

Script corrigido: logout aguardando `/login`, `clearCookies()`, espera por «Sessão ativa», link «Abrir portal…» e wait explícito do banner/Encerrar Sessão antes da legenda.

## Seções e tempos

| # | Início | Fim | Seção / fala |
|---|--------|-----|--------------|
| 1 | 00:00.81 | 00:04.82 | PortalFiscal IBS/CBS. Walkthrough ponta a ponta para o dono do produto — escritório Contábil Vista (dados fictícios) |
| 2 | 00:04.82 | 00:07.63 | 1. Login do escritório com 2FA. Autenticação do tenant com TOTP — sem misturar com o backoffice |
| 3 | 00:08.55 | 00:13.68 | Tela de login do escritório. E-mail e senha do dono fictício Contábil Vista. |
| 4 | 00:13.88 | 00:18.69 | 2FA ativado: o sistema pede o código TOTP de 6 dígitos do autenticador. |
| 5 | 00:21.93 | 00:24.54 | 2. Visão Gestão (Dono). Overview do escritório, clientes e fila operacional |
| 6 | 00:24.54 | 00:31.26 | Dashboard do dono: carteira, status do trial e atalhos para prioridades e clientes. |
| 7 | 00:32.96 | 00:35.76 | 3. Clientes, upload XML e captura. Ingestão assíncrona com progresso (BullMQ + SSE) e integrações mock |
| 8 | 00:38.48 | 00:44.25 | Lista de estabelecimentos fictícios: Padaria Aurora, Horizonte e TechNorte. |
| 9 | 00:45.41 | 00:51.17 | Área de upload de XML/ZIP: o processamento é assíncrono e responde 202. |
| 10 | 00:52.91 | 00:59.31 | Integrações de captura (SIEG/Qive/Focus/Nuvem): aqui em modo mock local. |
| 11 | 00:59.31 | 01:02.11 | 4. Prioridades (Pareto + semáforo). Achados fiscais ordenados por risco — revisão humana |
| 12 | 01:04.09 | 01:10.82 | Semáforo e Pareto: concentra os 80% do risco fiscal para o analista agir. |
| 13 | 01:12.94 | 01:15.94 | 5. Catálogo com IA e aprovação humana. RAG restrito + candidatos oficiais — nada altera o catálogo sem aprovação |
| 14 | 01:17.76 | 01:24.17 | Catálogo de produtos: sugestões de CST/cClassTrib com confiança e base legal. |
| 15 | 01:25.90 | 01:31.99 | Aprovação humana obrigatória: a IA só sugere; o usuário do escritório decide. |
| 16 | 01:32.03 | 01:37.80 | Diálogo de aprovação grava auditoria — sem auto-aplicação no catálogo. |
| 17 | 01:37.85 | 01:40.45 | 6. Precificação 2027. Simulação determinística de preço/margem sob IBS/CBS |
| 18 | 01:42.65 | 01:48.74 | Simulador 2027: presets de alíquota e cenários preservar margem ou preço. |
| 19 | 01:48.92 | 01:55.32 | Resultado mostra CBS/IBS, preço final e delta — sem a LLM calcular valores. |
| 20 | 01:55.32 | 01:57.92 | 7. Simples Nacional vs Regime Regular. Comparativo assistido com versões oficiais mockadas |
| 21 | 02:00.29 | 02:06.06 | Premissas de faturamento e alíquotas para comparar Simples e Regular. |
| 22 | 02:06.15 | 02:12.24 | O comparativo exibe versões dos motores e o fiscal_rule_version_id ativo. |
| 23 | 02:12.24 | 02:14.84 | 8. Apuração assistida CBS. Batimento entre apurado e sistema — PDF white-label |
| 24 | 02:16.93 | 02:23.01 | Apuração CBS: histórico de batimentos e geração de PDF assistido. |
| 25 | 02:23.03 | 02:25.63 | 9. Central de Relatórios. PDF white-label, preview e entrega com confirmação |
| 26 | 02:27.41 | 02:33.49 | Central de relatórios: apuração, precificação e Simples vs Regular. |
| 27 | 02:33.50 | 02:39.27 | Histórico de PDFs white-label gerados (apuração, precificação, Simples). |
| 28 | 02:42.66 | 02:45.66 | 10. Backoffice e impersonação. Login de plataforma com 2FA obrigatório + banner READ_ONLY |
| 29 | 02:47.39 | 02:52.52 | Login interno da plataforma — segregado do JWT do escritório. |
| 30 | 02:53.88 | 02:59.96 | Backoffice mínimo: sessão de suporte e início de impersonação auditada. |
| 31 | 02:60.00 | 03:06.08 | Impersonação READ_ONLY exige motivo (ticket) e fica registrada em audit_logs. |
| 32 | 03:09.30 | 03:16.02 | Banner de impersonação no topo com cronômetro e Encerrar Sessão. |
| 33 | 03:18.82 | 03:24.59 | Modo READ_ONLY bloqueia mutações operacionais no portal do escritório. |
| 34 | 03:24.59 | 03:29.09 | Fim da demonstração. Mocks locais: RTC, IA, storage, captura e WhatsApp/e-mail. Placeholders fora do vídeo: Equipe, Plano, API Keys, Validador. |

## Narração completa (PT-BR)

1. **[00:00.81–00:04.82]** PortalFiscal IBS/CBS. Walkthrough ponta a ponta para o dono do produto — escritório Contábil Vista (dados fictícios)
2. **[00:04.82–00:07.63]** 1. Login do escritório com 2FA. Autenticação do tenant com TOTP — sem misturar com o backoffice
3. **[00:08.55–00:13.68]** Tela de login do escritório. E-mail e senha do dono fictício Contábil Vista.
4. **[00:13.88–00:18.69]** 2FA ativado: o sistema pede o código TOTP de 6 dígitos do autenticador.
5. **[00:21.93–00:24.54]** 2. Visão Gestão (Dono). Overview do escritório, clientes e fila operacional
6. **[00:24.54–00:31.26]** Dashboard do dono: carteira, status do trial e atalhos para prioridades e clientes.
7. **[00:32.96–00:35.76]** 3. Clientes, upload XML e captura. Ingestão assíncrona com progresso (BullMQ + SSE) e integrações mock
8. **[00:38.48–00:44.25]** Lista de estabelecimentos fictícios: Padaria Aurora, Horizonte e TechNorte.
9. **[00:45.41–00:51.17]** Área de upload de XML/ZIP: o processamento é assíncrono e responde 202.
10. **[00:52.91–00:59.31]** Integrações de captura (SIEG/Qive/Focus/Nuvem): aqui em modo mock local.
11. **[00:59.31–01:02.11]** 4. Prioridades (Pareto + semáforo). Achados fiscais ordenados por risco — revisão humana
12. **[01:04.09–01:10.82]** Semáforo e Pareto: concentra os 80% do risco fiscal para o analista agir.
13. **[01:12.94–01:15.94]** 5. Catálogo com IA e aprovação humana. RAG restrito + candidatos oficiais — nada altera o catálogo sem aprovação
14. **[01:17.76–01:24.17]** Catálogo de produtos: sugestões de CST/cClassTrib com confiança e base legal.
15. **[01:25.90–01:31.99]** Aprovação humana obrigatória: a IA só sugere; o usuário do escritório decide.
16. **[01:32.03–01:37.80]** Diálogo de aprovação grava auditoria — sem auto-aplicação no catálogo.
17. **[01:37.85–01:40.45]** 6. Precificação 2027. Simulação determinística de preço/margem sob IBS/CBS
18. **[01:42.65–01:48.74]** Simulador 2027: presets de alíquota e cenários preservar margem ou preço.
19. **[01:48.92–01:55.32]** Resultado mostra CBS/IBS, preço final e delta — sem a LLM calcular valores.
20. **[01:55.32–01:57.92]** 7. Simples Nacional vs Regime Regular. Comparativo assistido com versões oficiais mockadas
21. **[02:00.29–02:06.06]** Premissas de faturamento e alíquotas para comparar Simples e Regular.
22. **[02:06.15–02:12.24]** O comparativo exibe versões dos motores e o fiscal_rule_version_id ativo.
23. **[02:12.24–02:14.84]** 8. Apuração assistida CBS. Batimento entre apurado e sistema — PDF white-label
24. **[02:16.93–02:23.01]** Apuração CBS: histórico de batimentos e geração de PDF assistido.
25. **[02:23.03–02:25.63]** 9. Central de Relatórios. PDF white-label, preview e entrega com confirmação
26. **[02:27.41–02:33.49]** Central de relatórios: apuração, precificação e Simples vs Regular.
27. **[02:33.50–02:39.27]** Histórico de PDFs white-label gerados (apuração, precificação, Simples).
28. **[02:42.66–02:45.66]** 10. Backoffice e impersonação. Login de plataforma com 2FA obrigatório + banner READ_ONLY
29. **[02:47.39–02:52.52]** Login interno da plataforma — segregado do JWT do escritório.
30. **[02:53.88–02:59.96]** Backoffice mínimo: sessão de suporte e início de impersonação auditada.
31. **[02:60.00–03:06.08]** Impersonação READ_ONLY exige motivo (ticket) e fica registrada em audit_logs.
32. **[03:09.30–03:16.02]** Banner de impersonação no topo com cronômetro e Encerrar Sessão.
33. **[03:18.82–03:24.59]** Modo READ_ONLY bloqueia mutações operacionais no portal do escritório.
34. **[03:24.59–03:29.09]** Fim da demonstração. Mocks locais: RTC, IA, storage, captura e WhatsApp/e-mail. Placeholders fora do vídeo: Equipe, Plano, API Keys, Validador.
