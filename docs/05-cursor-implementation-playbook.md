# 05 — Playbook de Implementação no Cursor (Sprint 0 → Sprint 6)

Roteiro prático de execução para um desenvolvedor sênior conduzindo o **Cursor Agent** (Composer) na implementação da **v1** do **SaaS Fiscal IBS/CBS**. Execute uma sprint por vez e valide o checklist automatizado antes de avançar.

> **Dica de ouro no Cursor:** Como os arquivos `.cursor/rules/*.mdc` possuem `alwaysApply: true`, você não precisa repetir regras de segurança ou arquitetura nos prompts — apenas referencie os docs específicos com `@docs/...`.

---

## Sprint 0 — Fundação do Monorepo, Docker, Prisma e PostgreSQL RLS

- **Objetivo:** Subir o esqueleto Turborepo (`apps/web`, `apps/api`, `packages/shared`, `packages/database`, `infra/`), infraestrutura Docker local, schema Prisma completo + RLS e provar o isolamento entre tenants com teste automatizado.
- **Arquivos criados/alterados:** `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `infra/docker-compose.yml`, `packages/database/prisma/schema.prisma`, `packages/database/prisma/migrations/*_enable_rls/migration.sql`, `packages/database/src/rls-client.ts`, `packages/shared/src/constants.ts`.
- **Prompt pronto para o Cursor Agent:**
  > Leia `@README.md`, `@docs/01-database-schema-rls.md` e `@docs/03-engines-ai-integrations.md` (seção 1). Crie a estrutura do monorepo com pnpm workspaces e Turborepo contendo `apps/web` (Next.js 15 App Router + Tailwind + TypeScript strict), `apps/api` (NestJS + Pino + BullMQ), `packages/shared` (Zod + constante oficial do disclaimer CRC) e `packages/database` (Prisma). Crie `infra/docker-compose.yml`, copie integralmente o schema Prisma e a migration SQL de RLS (incluindo criação do `app_user` sem BYPASSRLS e revogação de UPDATE/DELETE em `audit_logs`), implemente `createRlsPrismaClient` e `withTenantTransaction` de forma que `set_config` e a query rodem na mesma conexão dentro de `$transaction(async (tx) => ...)`, ative RLS em `audit_logs`, crie `auth_lookup_tenant_user_by_email` e escreva um teste de integração Jest/Vitest comprovando que `Tenant A` nunca lê registros de `Tenant B` mesmo sem filtro `where`, inclusive em `audit_logs`.
- **Checklist de verificação:**
  - [ ] `docker compose -f infra/docker-compose.yml up -d postgres redis minio` saudável.
  - [ ] `pnpm --filter database prisma migrate deploy` executa sem erros.
  - [ ] Teste de isolamento RLS (`rls-isolation.spec.ts`) passa 100% (incluindo bloqueio de `UPDATE/DELETE` em `audit_logs` e leitura cross-tenant dessa tabela).

---

## Sprint 1 — Autenticação Dupla, RBAC, Equipe e Impersonação Auditada

- **Objetivo:** Implementar autenticação separada (`tenant_users` vs. `platform_users`), Argon2id, cookies HttpOnly com rotação de refresh token, 2FA TOTP, convites 48h, `client_assignments` e fluxo de impersonação auditada (30 min `READ_ONLY`).
- **Arquivos criados/alterados:** `apps/api/src/modules/auth/*`, `apps/api/src/modules/tenants/*`, `apps/api/src/modules/clients/*`, `apps/api/src/modules/audit-log/*`, `apps/api/src/common/crypto.service.ts` (AES-256-GCM), `apps/web/src/app/(auth)/*`.
- **Prompt pronto para o Cursor Agent:**
  > Leia `@docs/02-api-contracts.md` (seções 1, 2.1, 2.2, 2.3 e 3 — auth/impersonate). Implemente no NestJS os módulos `auth`, `tenants`, `clients` (incluindo `client_assignments`), `audit-log` e `CryptoService` (AES-256-GCM). Garanta separação total de segredos JWT entre `tenant_users` e `platform_users`, 2FA TOTP obrigatório para `/api/admin/*`, `ClientScopeGuard` restringindo `FISCAL_ANALYST` aos seus CNPJs atribuídos (salvo `openQueueEnabled`), e impersonação de 30 minutos `READ_ONLY` por padrão com bloqueio de escrita. Crie também as telas `/login`, `/cadastro`, `/convite/[token]` e `/admin-login` no Next.js 15 usando os tokens dark mode de `@docs/04-frontend-ux-design-system.md`.
- **Checklist de verificação:**
  - [ ] Teste E2E: `FISCAL_ANALYST` recebe `403 CLIENT_NOT_ASSIGNED` ao tentar acessar CNPJ não atribuído e `403` em rotas de billing/equipe/API Keys.
  - [ ] Teste E2E: token de `tenant_users` falha em `/api/admin/*`; `platform_users` sem 2FA falha em `/api/admin/*`.
  - [ ] Teste E2E: impersonação `READ_ONLY` bloqueia `POST/PATCH/DELETE` e grava início/fim em `audit_logs`.

---

## Sprint 2 — Ingestão Assíncrona de XML, Sidecars RTC, Sync de Tabelas e Semáforo Pareto

- **Objetivo:** Implementar upload ZIP/XML (até 5.000 XMLs) para MinIO/R2, filas BullMQ `xml-ingest` e `rtc-audit`, cliente HTTP dos sidecars RTC, sync em 3 camadas de NCM/CST/`cClassTrib`, progresso SSE e telas de Carteira + Semáforo Pareto + Painel Legal.
- **Arquivos criados/alterados:** `apps/api/src/modules/ingestion/*`, `apps/api/src/modules/fiscal-engine/*`, `apps/api/src/modules/audit/*`, `apps/web/src/app/(app)/app/gestao/page.tsx`, `apps/web/src/app/(app)/app/pareto/page.tsx`, `apps/web/src/app/(app)/app/clientes/page.tsx`.
- **Prompt pronto para o Cursor Agent:**
  > Leia `@docs/02-api-contracts.md` (seções 2.4 e 2.5), `@docs/03-engines-ai-integrations.md` (seções 1, 2 e 3) e `@docs/04-frontend-ux-design-system.md`. Implemente `FiscalEngineService` (com adaptador mockável para testes quando o JAR do sidecar não estiver rodando localmente), sync de `fiscal_rule_versions` e `fiscal_catalog_tables`, upload multipart assíncrono em `POST /api/batches/upload` com workers BullMQ `xml-ingest` e `rtc-audit`, stream SSE em `GET /api/batches/:id/events` e endpoints `/api/pareto/*`. No Next.js, construa o shell responsivo `(app)` (sidebar + drawer mobile + banner de impersonação) e as telas `/app/gestao` (Dono), `/app/clientes` e `/app/pareto` com painel lateral de base legal.
- **Checklist de verificação:**
  - [ ] Upload de ZIP com XMLs retorna `202 Accepted`, deduplica por `(tenant_id, access_key_44)` e atualiza progresso via SSE.
  - [ ] Todo `fiscal_findings` persiste `fiscal_rule_version_id` e ordena corretamente por `riskBrl DESC`.
  - [ ] Layout do shell `/app` validado sem overflow horizontal em `360px`, `768px` e `1440px`.

---

## Sprint 3 — Camada de IA/LLM (RAG Fiscal Restrito), Catálogo e Simuladores (2027 + Simples)

- **Objetivo:** Implementar `AiGatewayService` (OpenAI/Anthropic/xAI + fallback + circuit breaker + ZDR + cache por item + créditos), os 4 casos de uso de IA, Catálogo + Copiloto `cClassTrib`, Simulador de Precificação 2027 e Simulador Simples vs. Regular.
- **Arquivos criados/alterados:** `apps/api/src/modules/ai-copilot/*`, `apps/api/src/modules/pricing/*`, `apps/api/src/modules/simples-sim/*`, `apps/web/src/app/(app)/app/catalogo/page.tsx`, `apps/web/src/app/(app)/app/precificacao/page.tsx`, `apps/web/src/app/(app)/app/simples/page.tsx`.
- **Prompt pronto para o Cursor Agent:**
  > Leia `@docs/03-engines-ai-integrations.md` (seções 4 e 5) e `@docs/02-api-contracts.md` (seções 2.6 e 2.7). Implemente `AiGatewayService` com pipeline RAG restrito em 5 etapas, validação Zod pós-resposta rejeitando códigos fora dos candidatos, PII stripping, cache `ai_classification_cache` por hash determinístico, medição em `ai_usage_logs` e fallback com circuit breaker no Redis. Implemente a fórmula exata de Precificação 2027 usando `decimal.js` (validada pelo exemplo numérico R$ 100,00 -> R$ 95,19 preservando R$ 20,00 de margem) + exportação CSV/XLSX para ERP, e o comparativo Simples vs. Regular. Construa as telas `/app/catalogo`, `/app/precificacao` e `/app/simples` responsivas.
- **Checklist de verificação:**
  - [ ] Teste unitário de Precificação 2027 reproduz exatamente `P_base = 88,72`, `CBS = 6,40`, `IBS = 0,07`, `P_final = 95,19`, `Margem = 20,00`.
  - [ ] Teste unitário do RAG rejeita resposta da LLM com `cClassTrib` inventado e marca `MANUAL_REVIEW` após 1 retry.
  - [ ] Cache hit de classificação grava `cacheHit: true` e `credits: 0` em `ai_usage_logs`.

---

## Sprint 5 — Download de Relatórios (#50 + #66)

- **Objetivo:** Corrigir `GET /api/reports/:id/download` para respeitar status de entrega e impersonação.
- **Regras:** `QUEUED`/arquivo ausente → 409 `REPORT_NOT_READY`; `GENERATED` → `DOWNLOADED` só para usuário do escritório ≠ `VIEWER` (update condicional); `SENT_*` preservados; `VIEWER` e impersonação (`READ_ONLY`/`DIAGNOSTIC_RETRY`) entregam sem alterar status; auditoria de impersonação como `PLATFORM_USER` + `impersonationId`.
- **Fora de escopo neste PR:** varredura de outras rotas GET com escrita (gate #73); envio WhatsApp/e-mail; status `FAILED`.

## Sprint 4 — Apuração Assistida, Central de Relatórios White-Label, Captura Externa e WhatsApp

- **Objetivo:** Implementar cruzamento da Apuração Assistida CBS, Central de Relatórios com prévia interativa + geração de PDF white-label via BullMQ (`report-pdf`), adaptadores de captura (SIEG/Qive/Focus/Nuvem Fiscal) e alertas WhatsApp Cloud API com confirmação manual obrigatória.
- **Arquivos criados/alterados:** `apps/api/src/modules/reports/*`, `apps/api/src/modules/notifications/*`, `apps/api/src/modules/ingestion/adapters/*`, `apps/web/src/app/(app)/app/apuracao/page.tsx`, `apps/web/src/app/(app)/app/relatorios/page.tsx`.
- **Prompt pronto para o Cursor Agent:**
  > Leia `@docs/02-api-contracts.md` (seções 2.8, 2.9 e 2.10) e `@docs/03-engines-ai-integrations.md` (seção 6). Implemente `POST /api/reconciliations/cbs`, o módulo `reports` com worker BullMQ `report-pdf` gerando PDFs white-label (logo/cor do escritório + resumo executivo + disclaimer CRC obrigatório) no R2, os adaptadores `XmlCaptureAdapter` com credenciais criptografadas via `CryptoService` e worker `capture-sync`, e o módulo `notifications` (WhatsApp Cloud API + e-mail) exigindo `confirm-send` antes de enfileirar. Crie as telas `/app/apuracao` e `/app/relatorios` com prévia interativa do PDF.
- **Checklist de verificação:**
  - [ ] Worker `whatsapp-send` recusa envio se `confirmedBy` for nulo.
  - [ ] Credenciais salvas em `integration_credentials` estão cifradas (AES-256-GCM) e nunca aparecem em respostas HTTP.
  - [ ] PDF white-label contém logo do tenant, `fiscal_rule_version_id` e disclaimer CRC.

---

## Sprint 5 — API Pública v1, Webhooks HMAC, Billing Asaas e Backoffice Admin + RF-24

- **Objetivo:** Implementar `/api/v1/*` (`X-API-Key`, rate limit, idempotência), Webhooks HMAC-SHA256 com retry/DLQ, integração Asaas (assinaturas + webhook de pagamento + controle de cotas), Backoffice `/admin` completo incluindo **Processamento por Estabelecimento (RF-24)** e Mini-CRM.
- **Arquivos criados/alterados:** `apps/api/src/modules/public-api/*`, `apps/api/src/modules/billing/*`, `apps/api/src/modules/admin-crm/*`, `apps/web/src/app/(app)/app/plano/page.tsx`, `apps/web/src/app/(app)/app/api-webhooks/page.tsx`, `apps/web/src/app/(admin)/admin/*`.
- **Prompt pronto para o Cursor Agent:**
  > Leia `@docs/02-api-contracts.md` (seções 2.11, 3 e 4) e `@docs/04-frontend-ux-design-system.md`. Implemente `/api/v1/*` com `ApiKeyGuard`, `Idempotency-Key` no Redis e OpenAPI/Swagger, worker `webhook-deliver` com assinatura `X-FiscoPulse-Signature` (HMAC-SHA256), módulo `billing` (Asaas) e módulo `admin-crm` com `GET /api/admin/establishments/processing` (RF-24) e `POST /api/admin/batches/:id/reprocess`. Construa as telas `/app/plano`, `/app/api-webhooks` e todo o shell `/admin/*` (Dashboard, Estabelecimentos, Escritórios, Mini-CRM e Auditoria) 100% responsivo.
- **Checklist de verificação:**
  - [ ] Teste unitário valida assinatura HMAC-SHA256 e rejeita timestamp > 300s.
  - [ ] Tela `/admin/estabelecimentos` filtra por tenant, CNPJ, origem e status, exibe latência RTC e créditos de IA por CNPJ e reprocessa lote gravando em `audit_logs`.

---

## Sprint 6 — Landing Page de Conversão, Validador Grátis, Hardening e Go-Live Checklist

- **Objetivo:** Implementar a Landing Page pública (`/`), Validador Grátis (`/validador` rate-limited ligado ao Mini-CRM), flag `NEXT_PUBLIC_SHOW_PLACEHOLDER_SOCIAL_PROOF`, testes E2E Playwright (desktop + mobile 360px), headers Helmet/CSP e observabilidade Sentry.
- **Arquivos criados/alterados:** `apps/api/src/modules/public-validator/*`, `apps/web/src/app/(marketing)/*`, `apps/web/e2e/*`.
- **Prompt pronto para o Cursor Agent:**
  > Leia `@docs/02-api-contracts.md` (seção 5) e `@docs/04-frontend-ux-design-system.md` (Landing Page e Responsividade). Implemente `POST /api/public/validator/xml` (máx. 20 XMLs, rate limit por IP) e `POST /api/public/leads` gravando em `crm_leads`. Construa a Landing Page SSR/SSG em `/` com carrosséis touch/desktop, toggle dark/light e flag `NEXT_PUBLIC_SHOW_PLACEHOLDER_SOCIAL_PROOF`, além de `/validador`. Crie uma suíte Playwright E2E cobrindo: fluxo Dono vs. Analista, upload de XML + Pareto, Precificação 2027, Backoffice Estabelecimentos e verificação de zero overflow horizontal em viewport `360x800` em todas as rotas.
- **Checklist de verificação final (Go-Live):**
  - [ ] Suíte Playwright E2E verde em Desktop (`1440x900`) e Mobile (`360x800`).
  - [ ] Rate limit testado em `/api/public/validator/xml` (6ª chamada em 15 min retorna `429`).
  - [ ] Checklist de produção: `NEXT_PUBLIC_SHOW_PLACEHOLDER_SOCIAL_PROOF=false` (ou depoimentos reais), `ENCRYPTION_MASTER_KEY` rotacionável, HTTPS/Secure cookies ativos e backup automático do PostgreSQL configurado.
