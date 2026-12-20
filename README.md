# SaaS Fiscal IBS/CBS — Pacote de Documentação Técnica para Cursor

Este pacote contém a especificação executável completa da **versão 1 (v1)** do **SaaS Fiscal IBS/CBS** (nome provisório **FiscoPulse**), estruturada para ser colocada diretamente na raiz de um monorepo `Next.js 15 App Router + NestJS + Prisma + PostgreSQL (RLS) + Redis/BullMQ + Docker` para desenvolvimento guiado pelo **Cursor Agent** com o mínimo de ambiguidade ou retrabalho.

Todo o conteúdo está alinhado 100% aos requisitos funcionais **RF-01 a RF-24**, matriz de perfis (**Dono do Escritório**, **Analista Fiscal**, **Admin/Suporte**), arquitetura de **IA/LLM com RAG Fiscal determinístico** e design system dark-mode responsivo.

---

## 1. Estrutura deste pacote

```text
.
├── README.md                                  # Este guia de início rápido + checklist .env
├── .cursor/
│   └── rules/
│       ├── 01-architecture.mdc                # Arquitetura monorepo, NestJS, Next.js 15, BullMQ, responsividade
│       ├── 02-security-multitenant.mdc        # Isolamento multi-tenant, RLS, RBAC, AES-256-GCM, 2FA, impersonação
│       └── 03-fiscal-ai-guardrails.mdc        # Motor determinístico RTC primeiro, RAG restrito, blindagem CRC, ZDR
└── docs/
    ├── 01-database-schema-rls.md              # Schema Prisma completo + Migration SQL de RLS + índices + helper $extends
    ├── 02-api-contracts.md                    # Contratos REST completos (App, Admin, API Pública v1, Validador)
    ├── 03-engines-ai-integrations.md          # Docker Compose (2 sidecars RTC), BullMQ, Precificação 2027, IA/RAG, conectores
    ├── 04-frontend-ux-design-system.md        # Rotas Next.js 15, tokens CSS dark/light, responsividade, spec tela a tela
    └── 05-cursor-implementation-playbook.md   # Roteiro Sprint 0 → Sprint 6 com prompts prontos para o Cursor Agent
```

---

## 2. Como esta documentação entra no fluxo do Cursor

A especificação v1 já está na raiz deste repositório (`.cursor/rules/`, `docs/` e este `README.md`).

> **Como o Cursor usa esses arquivos:** Os 3 arquivos em `.cursor/rules/*.mdc` possuem `alwaysApply: true`, portanto o Cursor Agent carrega automaticamente as regras de arquitetura, segurança multi-tenant e guardrails fiscais/IA em toda conversa. Os arquivos em `docs/` são referenciados via `@docs/01-database-schema-rls.md`, `@docs/02-api-contracts.md`, etc., em cada sprint.

---

## 3. Checklist de variáveis de ambiente

A Sprint 0 cria `.env.example` na raiz a partir do checklist abaixo. Copie esse arquivo para `.env` localmente; `.env` e demais `.env.*` não devem ser commitados.

```dotenv
# ==============================================================================
# APLICAÇÃO E URLS
# ==============================================================================
NODE_ENV=development
APP_URL=http://localhost:3000
API_URL=http://localhost:3001
ADMIN_URL=http://localhost:3000/admin
CORS_ORIGINS=http://localhost:3000

# ==============================================================================
# BANCO DE DADOS (PostgreSQL 16 com RLS)
# ==============================================================================
# Usuário com permissão de migration / DDL (owner do schema)
DATABASE_MIGRATION_URL=postgresql://postgres:postgres@localhost:5432/saas_fiscal?schema=public
# Usuário da aplicação do escritório (NÃO superuser e SEM BYPASSRLS — RLS obrigatório)
DATABASE_URL=postgresql://app_user:app_password@localhost:5432/saas_fiscal?schema=public
# Usuário do Backoffice / plataforma (NÃO superuser, COM BYPASSRLS — sem app.is_platform_admin)
DATABASE_PLATFORM_URL=postgresql://platform_user:platform_password@localhost:5432/saas_fiscal?schema=public

# ==============================================================================
# REDIS & FILAS (BullMQ)
# ==============================================================================
REDIS_URL=redis://localhost:6379

# ==============================================================================
# STORAGE S3 / CLOUDFLARE R2 (MinIO local em dev)
# ==============================================================================
S3_ENDPOINT=http://localhost:9000
S3_REGION=us-east-1
S3_BUCKET_XMLS=fiscal-xmls
S3_BUCKET_REPORTS=fiscal-reports
S3_ACCESS_KEY_ID=minioadmin
S3_SECRET_ACCESS_KEY=minioadmin
S3_FORCE_PATH_STYLE=true

# ==============================================================================
# AUTENTICAÇÃO, CRIPTOGRAFIA E SEGURANÇA
# ==============================================================================
# Gere cada segredo com: openssl rand -hex 32
JWT_TENANT_ACCESS_SECRET=replace_with_64_hex_chars
JWT_TENANT_REFRESH_SECRET=replace_with_64_hex_chars
JWT_PLATFORM_ACCESS_SECRET=replace_with_64_hex_chars
JWT_PLATFORM_REFRESH_SECRET=replace_with_64_hex_chars
# Chave mestre 32 bytes (64 hex chars) para AES-256-GCM (credenciais SIEG/Qive/Focus/WhatsApp/TOTP)
ENCRYPTION_MASTER_KEY=replace_with_64_hex_chars
TOTP_ISSUER=FiscoPulse

# ==============================================================================
# MOTORES FISCAIS OFICIAIS DA RECEITA FEDERAL (Sidecars privados em Docker)
# ==============================================================================
RTC_REGULAR_BASE_URL=http://localhost:8081
RTC_SIMPLES_BASE_URL=http://localhost:8082
RTC_TIMEOUT_MS=15000

# ==============================================================================
# IA / LLM GATEWAY (Zero Data Retention / Zero Training obrigatório)
# ==============================================================================
AI_PRIMARY_PROVIDER=openai
AI_FALLBACK_PROVIDER=anthropic
# mock | live — mock é bloqueado quando NODE_ENV=production
AI_GATEWAY_MODE=mock
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4.1-mini
ANTHROPIC_API_KEY=sk-ant-...
ANTHROPIC_MODEL=claude-3-5-sonnet-latest
XAI_API_KEY=xai-...
XAI_MODEL=grok-3-mini
AI_REQUEST_TIMEOUT_MS=20000

# ==============================================================================
# BILLING (Asaas — Pix, Boleto, Cartão, NFS-e)
# ==============================================================================
ASAAS_API_URL=https://sandbox.asaas.com/api/v3
ASAAS_API_KEY=replace_with_asaas_key
ASAAS_WEBHOOK_TOKEN=replace_with_webhook_token

# ==============================================================================
# MENSAGERIA (WhatsApp Cloud API oficial Meta + E-mail transacional)
# ==============================================================================
WHATSAPP_API_URL=https://graph.facebook.com/v21.0
WHATSAPP_PHONE_NUMBER_ID=replace_with_phone_id
WHATSAPP_ACCESS_TOKEN=replace_with_meta_token
WHATSAPP_VERIFY_TOKEN=replace_with_verify_token
WHATSAPP_APP_SECRET=replace_with_app_secret

RESEND_API_KEY=re_...
EMAIL_FROM=FiscoPulse <alertas@seudominio.com.br>

# ==============================================================================
# FRONTEND & FEATURE FLAGS
# ==============================================================================
NEXT_PUBLIC_API_URL=http://localhost:3001
# Mantenha true apenas em dev/staging; OBRIGATÓRIO false em produção até substituir por depoimentos reais
NEXT_PUBLIC_SHOW_PLACEHOLDER_SOCIAL_PROOF=true
SENTRY_DSN=
```

---

## 4. Como dar o pontapé inicial na Sprint 0 no Cursor

1. Abra a pasta do repositório no **Cursor**.
2. Confirme que os arquivos `.cursor/rules/01-architecture.mdc`, `02-security-multitenant.mdc` e `03-fiscal-ai-guardrails.mdc` aparecem ativos em **Cursor Settings → Rules**.
3. Abra o **Cursor Agent** (Composer) e execute o prompt da **Sprint 0** disponível em `docs/05-cursor-implementation-playbook.md`:
   - Ele inicializará o monorepo Turborepo + pnpm, subirá `infra/docker-compose.yml` (Postgres 16, Redis 7, MinIO e os 2 sidecars RTC), aplicará o schema Prisma + migration de RLS de `docs/01-database-schema-rls.md` e criará o teste automatizado de isolamento entre dois tenants.
4. Avance sequencialmente da **Sprint 0 até a Sprint 6**, validando o checklist automatizado de cada sprint antes de passar para a próxima.

---

## 5. Princípios inegociáveis da v1

- **Isolamento físico e lógico:** `tenant_users` e `platform_users` nunca se misturam; toda tabela operacional usa `tenant_id` + PostgreSQL **RLS** + filtro de `client_assignments` para analistas.
- **Motor determinístico primeiro:** 100% dos cálculos de IBS/CBS e Simples vs. Regular rodam nos sidecars oficiais da Receita Federal; a LLM **nunca** calcula alíquotas ou valores em reais.
- **Blindagem jurídica (CRC):** todo achado, simulação, relatório e resposta JSON persiste `fiscal_rule_version_id` e exibe o aviso de ferramenta auxiliar sujeita à validação do contador (CRC).
- **Responsividade total e Dark Mode padrão:** todas as 4 superfícies (`/`, `/auth`, `/app`, `/admin`) funcionam em desktop, tablet e mobile (`>= 360px`).
