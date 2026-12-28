# Roteiro — Demo PortalFiscal IBS/CBS (revisão banner)

Vídeo: `/opt/cursor/artifacts/portalfiscal-demo-walkthrough.mp4` (H.264 1280×720, ~3m35s, ~7 MB).
Cópia ≤15 MB: `/opt/cursor/artifacts/portalfiscal-demo-walkthrough-15mb.mp4`.
Frame de prova do banner: `/opt/cursor/artifacts/portalfiscal-demo-banner-frame.png`.

## Diagnóstico da revisão

**Não é bug da main.** O `ImpersonationBanner` renderiza em `/app/*` quando `GET /api/auth/me` devolve `impersonation` — o que ocorre com cookies **somente** de plataforma (`fp_platform_access`) + registro ativo em `support_impersonations`.

**Causa da gravação anterior:** o `TenantAuthGuard` prioriza `fp_access` (tenant). Se o logout do escritório não limpar esse cookie antes do fluxo admin, `/app/gestao` abre como dono **sem** banner, enquanto a legenda já afirmava o contrário.

**Correção no script de demo:** aguardar `/login` no logout, `clearCookies()`, esperar «Sessão ativa» + navegação ao portal + banner `role=status` «Impersonando:» / «Encerrar Sessão» antes da narração; SRT alinhado ao instante visual do banner.

## Seções e tempos

| # | Início | Fim | Seção / fala |
|---|--------|-----|--------------|
| 1 | 00:02.10 | 00:06.11 | PortalFiscal IBS/CBS. Walkthrough ponta a ponta para o dono do produto — escritório Contábil Vista (dados fictícios) |
| 2 | 00:06.11 | 00:08.91 | 1. Login do escritório com 2FA. Autenticação do tenant com TOTP — sem misturar com o backoffice |
| 3 | 00:09.89 | 00:15.02 | Tela de login do escritório. E-mail e senha do dono fictício Contábil Vista. |
| 4 | 00:15.24 | 00:20.05 | 2FA ativado: o sistema pede o código TOTP de 6 dígitos do autenticador. |
| 5 | 00:22.73 | 00:25.34 | 2. Visão Gestão (Dono). Overview do escritório, clientes e fila operacional |
| 6 | 00:25.34 | 00:32.06 | Dashboard do dono: carteira, status do trial e atalhos para prioridades e clientes. |
| 7 | 00:33.75 | 00:36.56 | 3. Clientes, upload XML e captura. Ingestão assíncrona com progresso (BullMQ + SSE) e integrações mock |
| 8 | 00:39.55 | 00:45.32 | Lista de estabelecimentos fictícios: Padaria Aurora, Horizonte e TechNorte. |
| 9 | 00:46.48 | 00:52.24 | Área de upload de XML/ZIP: o processamento é assíncrono e responde 202. |
| 10 | 00:53.97 | 01:00.37 | Integrações de captura (SIEG/Qive/Focus/Nuvem): aqui em modo mock local. |
| 11 | 01:00.37 | 01:03.18 | 4. Prioridades (Pareto + semáforo). Achados fiscais ordenados por risco — revisão humana |
| 12 | 01:04.92 | 01:11.65 | Semáforo e Pareto: concentra os 80% do risco fiscal para o analista agir. |
| 13 | 01:13.77 | 01:16.77 | 5. Catálogo com IA e aprovação humana. RAG restrito + candidatos oficiais — nada altera o catálogo sem aprovação |
| 14 | 01:18.42 | 01:24.82 | Catálogo de produtos: sugestões de CST/cClassTrib com confiança e base legal. |
| 15 | 01:26.55 | 01:32.63 | Aprovação humana obrigatória: a IA só sugere; o usuário do escritório decide. |
| 16 | 01:32.69 | 01:38.45 | Diálogo de aprovação grava auditoria — sem auto-aplicação no catálogo. |
| 17 | 01:38.53 | 01:41.13 | 6. Precificação 2027. Simulação determinística de preço/margem sob IBS/CBS |
| 18 | 01:43.42 | 01:49.51 | Simulador 2027: presets de alíquota e cenários preservar margem ou preço. |
| 19 | 01:49.71 | 01:56.13 | Resultado mostra CBS/IBS, preço final e delta — sem a LLM calcular valores. |
| 20 | 01:56.13 | 01:58.73 | 7. Simples Nacional vs Regime Regular. Comparativo assistido com versões oficiais mockadas |
| 21 | 02:01.55 | 02:07.32 | Premissas de faturamento e alíquotas para comparar Simples e Regular. |
| 22 | 02:07.40 | 02:13.48 | O comparativo exibe versões dos motores e o fiscal_rule_version_id ativo. |
| 23 | 02:13.48 | 02:16.09 | 8. Apuração assistida CBS. Batimento entre apurado e sistema — PDF white-label |
| 24 | 02:17.98 | 02:24.06 | Apuração CBS: histórico de batimentos e geração de PDF assistido. |
| 25 | 02:24.07 | 02:26.68 | 9. Central de Relatórios. PDF white-label, preview e entrega com confirmação |
| 26 | 02:28.43 | 02:34.51 | Central de relatórios: apuração, precificação e Simples vs Regular. |
| 27 | 02:34.53 | 02:40.29 | Histórico de PDFs white-label gerados (apuração, precificação, Simples). |
| 28 | 02:45.54 | 02:48.54 | 10. Backoffice e impersonação. Login de plataforma com 2FA obrigatório + banner READ_ONLY |
| 29 | 02:51.01 | 02:56.14 | Login interno da plataforma — segregado do JWT do escritório. |
| 30 | 02:57.57 | 03:03.65 | Backoffice mínimo: sessão de suporte e início de impersonação auditada. |
| 31 | 03:03.67 | 03:09.75 | Impersonação READ_ONLY exige motivo (ticket) e fica registrada em audit_logs. |
| 32 | 03:17.20 | 03:21.94 | Banner de impersonação no topo com cronômetro e Encerrar Sessão. |
| 33 | 03:21.97 | 03:27.73 | Modo READ_ONLY bloqueia mutações operacionais no portal do escritório. |
| 34 | 03:27.73 | 03:32.23 | Fim da demonstração. Mocks locais: RTC, IA, storage, captura e WhatsApp/e-mail. Placeholders fora do vídeo: Equipe, Plano, API Keys, Validador. |

## Narração completa (PT-BR)

1. **[00:02.10–00:06.11]** PortalFiscal IBS/CBS. Walkthrough ponta a ponta para o dono do produto — escritório Contábil Vista (dados fictícios)
2. **[00:06.11–00:08.91]** 1. Login do escritório com 2FA. Autenticação do tenant com TOTP — sem misturar com o backoffice
3. **[00:09.89–00:15.02]** Tela de login do escritório. E-mail e senha do dono fictício Contábil Vista.
4. **[00:15.24–00:20.05]** 2FA ativado: o sistema pede o código TOTP de 6 dígitos do autenticador.
5. **[00:22.73–00:25.34]** 2. Visão Gestão (Dono). Overview do escritório, clientes e fila operacional
6. **[00:25.34–00:32.06]** Dashboard do dono: carteira, status do trial e atalhos para prioridades e clientes.
7. **[00:33.75–00:36.56]** 3. Clientes, upload XML e captura. Ingestão assíncrona com progresso (BullMQ + SSE) e integrações mock
8. **[00:39.55–00:45.32]** Lista de estabelecimentos fictícios: Padaria Aurora, Horizonte e TechNorte.
9. **[00:46.48–00:52.24]** Área de upload de XML/ZIP: o processamento é assíncrono e responde 202.
10. **[00:53.97–01:00.37]** Integrações de captura (SIEG/Qive/Focus/Nuvem): aqui em modo mock local.
11. **[01:00.37–01:03.18]** 4. Prioridades (Pareto + semáforo). Achados fiscais ordenados por risco — revisão humana
12. **[01:04.92–01:11.65]** Semáforo e Pareto: concentra os 80% do risco fiscal para o analista agir.
13. **[01:13.77–01:16.77]** 5. Catálogo com IA e aprovação humana. RAG restrito + candidatos oficiais — nada altera o catálogo sem aprovação
14. **[01:18.42–01:24.82]** Catálogo de produtos: sugestões de CST/cClassTrib com confiança e base legal.
15. **[01:26.55–01:32.63]** Aprovação humana obrigatória: a IA só sugere; o usuário do escritório decide.
16. **[01:32.69–01:38.45]** Diálogo de aprovação grava auditoria — sem auto-aplicação no catálogo.
17. **[01:38.53–01:41.13]** 6. Precificação 2027. Simulação determinística de preço/margem sob IBS/CBS
18. **[01:43.42–01:49.51]** Simulador 2027: presets de alíquota e cenários preservar margem ou preço.
19. **[01:49.71–01:56.13]** Resultado mostra CBS/IBS, preço final e delta — sem a LLM calcular valores.
20. **[01:56.13–01:58.73]** 7. Simples Nacional vs Regime Regular. Comparativo assistido com versões oficiais mockadas
21. **[02:01.55–02:07.32]** Premissas de faturamento e alíquotas para comparar Simples e Regular.
22. **[02:07.40–02:13.48]** O comparativo exibe versões dos motores e o fiscal_rule_version_id ativo.
23. **[02:13.48–02:16.09]** 8. Apuração assistida CBS. Batimento entre apurado e sistema — PDF white-label
24. **[02:17.98–02:24.06]** Apuração CBS: histórico de batimentos e geração de PDF assistido.
25. **[02:24.07–02:26.68]** 9. Central de Relatórios. PDF white-label, preview e entrega com confirmação
26. **[02:28.43–02:34.51]** Central de relatórios: apuração, precificação e Simples vs Regular.
27. **[02:34.53–02:40.29]** Histórico de PDFs white-label gerados (apuração, precificação, Simples).
28. **[02:45.54–02:48.54]** 10. Backoffice e impersonação. Login de plataforma com 2FA obrigatório + banner READ_ONLY
29. **[02:51.01–02:56.14]** Login interno da plataforma — segregado do JWT do escritório.
30. **[02:57.57–03:03.65]** Backoffice mínimo: sessão de suporte e início de impersonação auditada.
31. **[03:03.67–03:09.75]** Impersonação READ_ONLY exige motivo (ticket) e fica registrada em audit_logs.
32. **[03:17.20–03:21.94]** Banner de impersonação no topo com cronômetro e Encerrar Sessão.
33. **[03:21.97–03:27.73]** Modo READ_ONLY bloqueia mutações operacionais no portal do escritório.
34. **[03:27.73–03:32.23]** Fim da demonstração. Mocks locais: RTC, IA, storage, captura e WhatsApp/e-mail. Placeholders fora do vídeo: Equipe, Plano, API Keys, Validador.
