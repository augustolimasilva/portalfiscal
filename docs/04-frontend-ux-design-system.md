# 04 — Frontend Next.js 15, Design System (Dark Mode) e Especificação Tela a Tela

Este documento define a árvore exata de rotas do **Next.js 15 App Router**, os tokens de cores e tipografia extraídos diretamente dos protótipos aprovados em dark mode (com suporte a light mode), as regras obrigatórias de responsividade e o comportamento funcional de cada tela da **v1**.

---

## 1. Árvore de Rotas Next.js 15 App Router (`apps/web/src/app/`)

```text
apps/web/src/app/
├── layout.tsx                              # Fontes Inter + Geist Mono, data-theme="dark" default, QueryProvider
├── globals.css                             # Variáveis CSS :root (dark) e html[data-theme="light"]
├── (marketing)/
│   ├── layout.tsx                          # Header público + Footer + CTA fixo mobile
│   ├── page.tsx                            # Landing Page (/) — Hero, 3 passos, ganhos, carrosséis, FAQ, lead form
│   └── validador/
│       └── page.tsx                        # Validador Grátis de XML (/validador) sem login (até 20 XMLs)
├── (auth)/
│   ├── layout.tsx                          # Card centralizado limpo dark mode
│   ├── login/page.tsx                      # Login Escritório (Dono / Analista) + etapa 2FA opcional
│   ├── cadastro/page.tsx                   # Cadastro de escritório (trial 14 dias)
│   ├── convite/[token]/page.tsx            # Aceite de convite de Analista (token 48h)
│   └── admin-login/page.tsx                # Login separado de Backoffice (/admin-login) com 2FA obrigatório
├── (app)/
│   ├── layout.tsx                          # Shell autenticado: Sidebar + Topbar adaptativa + Drawer mobile + ImpersonationBanner
│   └── app/
│       ├── page.tsx                        # Redirect por role: TENANT_OWNER -> /app/gestao | FISCAL_ANALYST -> /app/pareto
│       ├── gestao/page.tsx                 # Visão Gerencial do Dono: KPIs da carteira, SLA por analista, atribuições
│       ├── pareto/page.tsx                 # Semáforo Pareto + Painel lateral de embasamento legal + WhatsApp 1 clique
│       ├── clientes/page.tsx               # Carteira de estabelecimentos (CNPJs), upload ZIP e integrações de captura
│       ├── catalogo/page.tsx               # Catálogo automático de produtos + Copiloto IA cClassTrib/CST
│       ├── precificacao/page.tsx           # Simulador de Precificação & Margem 2027 (por dentro -> por fora)
│       ├── simples/page.tsx                # Comparativo Simples Puro vs. Regime Regular (2 sidecars RTC)
│       ├── apuracao/page.tsx               # Cruzamento Apuração Assistida CBS (upload JSON + divergências)
│       ├── relatorios/page.tsx             # Central de Relatórios + Prévia interativa do PDF white-label
│       ├── equipe/page.tsx                 # Exclusivo TENANT_OWNER: convites, perfis RBAC, fila aberta
│       ├── plano/page.tsx                  # Exclusivo TENANT_OWNER: assinatura Asaas, cotas CNPJs/XMLs/IA
│       └── api-webhooks/page.tsx           # Exclusivo TENANT_OWNER: API Keys, Webhooks HMAC e logs de entrega
└── (admin)/
    ├── layout.tsx                          # Shell Backoffice (/admin/*) com badge "PLATAFORMA INTERNA"
    └── admin/
        ├── page.tsx                        # Dashboard global: MRR, trials, inadimplentes, filas BullMQ, IA
        ├── estabelecimentos/page.tsx       # RF-24: Processamento por Estabelecimento (CNPJ matriz/filial) + reprocessar
        ├── escritorios/page.tsx            # Gestão de tenants, planos, overrides e botão Impersonar
        ├── crm/page.tsx                    # Mini-CRM Kanban/Tabela de leads (Landing + Validador) + notas
        └── auditoria/page.tsx              # Consulta à trilha imutável audit_logs
```

---

## 2. Design System — Tokens CSS Exatos (`globals.css`)

Estes tokens são a referência canônica do design system da v1. **Dark mode é o padrão** (`<html lang="pt-BR" data-theme="dark">`).

```css
:root {
  --bg: #09090B;
  --bg2: #0C0C0F;
  --surface: #111114;
  --surface2: #17171B;
  --surface3: #1D1D22;
  --border: rgba(255, 255, 255, 0.08);
  --border2: rgba(255, 255, 255, 0.14);
  --text: #F4F4F5;
  --text2: #A1A1AA;
  --text3: #71717A;
  --emerald: #10B981;
  --emerald-soft: rgba(16, 185, 129, 0.12);
  --indigo: #6366F1;
  --indigo-soft: rgba(99, 102, 241, 0.14);
  --amber: #F59E0B;
  --amber-soft: rgba(245, 158, 11, 0.13);
  --amber-banner: #2A2110; /* sólido opaco — banner sticky de impersonação */
  --red: #F43F5E;
  --red-soft: rgba(244, 63, 94, 0.13);
  --shadow: 0 30px 80px -30px rgba(0, 0, 0, 0.8);
}

html[data-theme="light"] {
  --bg: #FAFAFA;
  --bg2: #F4F4F5;
  --surface: #FFFFFF;
  --surface2: #F6F6F8;
  --surface3: #EEEEF1;
  --border: rgba(9, 9, 11, 0.09);
  --border2: rgba(9, 9, 11, 0.16);
  --text: #09090B;
  --text2: #52525B;
  --text3: #8A8A93;
  --emerald: #059669;
  --emerald-soft: rgba(5, 150, 105, 0.1);
  --indigo: #4F46E5;
  --indigo-soft: rgba(79, 70, 229, 0.09);
  --amber: #B45309;
  --amber-soft: rgba(217, 119, 6, 0.12);
  --amber-banner: #FEF3C7; /* sólido opaco — banner sticky de impersonação */
  --red: #E11D48;
  --red-soft: rgba(225, 29, 72, 0.09);
  --shadow: 0 30px 80px -40px rgba(9, 9, 11, 0.35);
}
```

### Tipografia e Semântica Visual
- **UI Sans:** `Inter` (`next/font/google`), tamanho base `13.5px` em telas operacionais e `16px` na Landing Page, `-webkit-font-smoothing: antialiased`.
- **Mono / Fiscais:** `Geist Mono` (`font-variant-numeric: tabular-nums`) obrigatório para **CNPJs, NCMs, CFOPs, CSTs, `cClassTrib`, chaves de acesso (44 dígitos), valores em R$ e porcentagens**.
- **Semântica de cores:**
  - `--emerald`: conformidade, créditos protegidos, lotes concluídos, ação primária de confirmação.
  - `--indigo`: recursos de IA/Copiloto, badges de sugestão assistida e links de base legal.
  - `--amber`: alertas médios, revisão pendente, modo de impersonação auditada.
  - `--red`: risco alto/crítico no Pareto, falhas de fila/lote, ações destrutivas.

---

## 3. Especificação Completa de Responsividade (RNF Obrigatório)

| Breakpoint | Comportamento do Layout |
| --- | --- |
| **Desktop (`>= 1280px`)** | Sidebar fixa à esquerda (`240px`), conteúdo principal fluido, grids KPI de 4 colunas, painéis laterais (Base Legal / Prévia PDF) abertos lado a lado (`split view`). |
| **Tablet (`768px – 1279px`)** | Sidebar recolhível via botão hambúrguer na topbar (abaixo de `1024px`), grids KPI de 2 colunas, tabelas com container `overflow-x-auto`, painéis laterais em drawer `420px`. |
| **Mobile (`360px – 767px`)** | Sidebar vira **slide-over drawer** com backdrop; topbar compacta (menu + logo + switcher de tema + avatar); grids em 1 coluna; tabelas fiscais densas alternam para **cards empilhados** ou `overflow-x-auto` com indicador visual de rolagem; botões e controles com altura mínima `40px`; **zero overflow horizontal no `body`**. |

---

## 4. Especificação Funcional Tela a Tela

1. **Landing Page (`/`) + Validador Grátis (`/validador`):**
   - Hero com proposta de valor + 2 CTAs (`Testar Validador Grátis` e `Criar Conta de Teste`), bloco "Como funciona em 3 passos", cards de ganhos, carrossel interativo touch/setas das telas do produto, carrossel de depoimentos, FAQ e formulário de contato ligado a `POST /api/public/leads`.
   - **Flag obrigatória:** controlar blocos ilustrativos via `process.env.NEXT_PUBLIC_SHOW_PLACEHOLDER_SOCIAL_PROOF === 'true'`. Quando `true`, exibir badge discreto `Dados ilustrativos de protótipo`; quando `false`, renderizar apenas depoimentos reais validados.
   - Em `/validador`: dropzone para até 20 XMLs, barra de progresso, resumo de R$ em risco, top 3 achados com base legal e CTA de captura para o Mini-CRM.
2. **Login (`/login` e `/admin-login`):**
   - `/login`: e-mail + senha, etapa 2FA se habilitada no usuário; redireciona `TENANT_OWNER` para `/app/gestao` e `FISCAL_ANALYST` para `/app/pareto`.
   - `/admin-login`: visual diferenciado com selo "Acesso Interno da Plataforma" e etapa TOTP obrigatória.
3. **Visão Gerencial do Dono (`/app/gestao`) e Equipe (`/app/equipe`):**
   - Exclusiva de `TENANT_OWNER`. Exibe KPIs globais (R$ em risco total, CNPJs ativos vs. cota, créditos de IA consumidos), tabela de **SLA e risco por analista**, modal rápido para atribuir/desatribuir CNPJs (`client_assignments`) e toggle de **Fila Aberta** (`openQueueEnabled`).
4. **Semáforo Pareto + Painel de Base Legal (`/app/pareto`):**
   - Seletor de competência (`YYYY-MM`) e busca por CNPJ.
   - Lista priorizada dos estabelecimentos/achados que concentram 80% do risco financeiro com semáforo (`RED`, `AMBER`, `GREEN`).
   - Clique em qualquer achado abre o **Painel Lateral de Embasamento Legal** exibindo: artigo exato da LC 214/2025, `fiscal_rule_version_id`, cálculo declarado vs. recalculado pelo Sidecar RTC, botão **Explicar com IA** e botão **Enviar Alerta WhatsApp/E-mail** (abre modal de confirmação humana obrigatória).
5. **Catálogo Automático + Copiloto IA (`/app/catalogo`):**
   - Agrupamento por NCM + descrição normalizada; exibe `CST`/`cClassTrib` sugerido pela IA, barra de confiança `0–100%`, explicação curta, artigo legal e botões **Aprovar**, **Corrigir** e **Aprovar selecionados** (tudo gravado em `audit_logs`).
6. **Simulador de Precificação 2027 (`/app/precificacao`):**
   - Sliders e inputs numéricos editáveis por produto/categoria (preço atual, custo de compra, custos fixos, regime/alíquotas de transição).
   - Comparativo instantâneo lado a lado: **Preço Atual (por dentro)** vs. **Novo Preço 2027 (por fora)** com variação % e margem preservada em R$.
   - Botões **Gerar explicação IA**, **Exportar PDF Consultivo** e **Baixar Planilha ERP (CSV/XLSX)**.
7. **Simulador Simples Puro vs. Regime Regular (`/app/simples`):**
   - Premissas editáveis (faturamento, compras com crédito, alíquota efetiva do Simples, `%` de clientes PJ que aproveitam crédito de IBS/CBS).
   - Cards comparativos gerados pelos 2 sidecars oficiais da Receita + indicação das versões das duas calculadoras + exportação PDF.
8. **Apuração Assistida (`/app/apuracao`):**
   - Upload do JSON da Apuração Assistida CBS, tabela de batimento por `access_key_44` (Conciliadas, Divergentes, Ausentes no Sistema) e botão **Gerar PDF Executivo de 1 Página**.
9. **Central de Relatórios + Prévia do PDF White-Label (`/app/relatorios`):**
   - Filtros por estabelecimento (CNPJ), competência e tipo de relatório.
   - Painel de **Pré-visualização Interativa** renderizando o cabeçalho white-label (logo + cor primária do escritório), KPIs, resumo executivo editável e o **disclaimer legal CRC obrigatório** no rodapé.
   - Histórico de versões com trilha de quem gerou e status de envio (`Download`, `WhatsApp`, `E-mail`).
10. **API Keys (`/app/api-webhooks`) e Plano e assinatura (`/app/plano`):**
    - Exclusivo do Dono (`TENANT_OWNER`). `/app/plano` exibe plano atual, status do escritório/assinatura, 3 barras de cota (destaque ≥80% e 100%), faturas com link de pagamento e NFS-e (`nfseUrl`), checkout Asaas (Pix/Boleto/Cartão) e avisos `PAST_DUE` / período de teste encerrado / `SUSPENDED` / `CANCELED`. Dono com tenant `BLOCKED` é redirecionado para `/app/plano`. Alertas mostram só a mensagem em português; o `correlationId` fica em detalhe recolhível “Código de suporte”.
    - `/app/api-webhooks` gerencia API Keys (criar com modal de exibição única + copiar, listar prefixo/escopos/`lastUsedAt`, revogar). Webhooks, rotação de segredo e entregas ficam na Sprint 6.
    - Em impersonação, as duas telas mostram estado bloqueado sem carregar billing/chaves. Banner global de acesso (`TenantAccessBanner`) antecipa a ação bloqueada em `PAST_DUE`/período de teste encerrado/`SUSPENDED`.
    - "Lotes recentes" em `/app/clientes` mostra origem legível (sem UUID) e status em português; histórico de capturas usa rótulos PT (ex.: Concluído), sem enums crus.
11. **Backoffice Interno (`/admin/*`):**
    - Shell com badge **PLATAFORMA INTERNA**, drawer abaixo de 1024px e menu por papel (`PLATFORM_SUPER_ADMIN` / `PLATFORM_SUPPORT` / `PLATFORM_SALES_CS`). Mini-CRM fora da Sprint 5.
    - **Dashboard (`/admin`):** MRR = soma de `plans.price_cents` das assinaturas `ACTIVE` (status do tenant não entra — `SUSPENDED` com assinatura `ACTIVE` conta; no máximo uma assinatura por tenant), com tooltip acessível (teclado/toque) explicando o cálculo; escritórios ativos/períodos de teste/inadimplentes, volume mensal de XMLs, consumo global de IA e status das filas. `PLATFORM_SALES_CS` vê o dashboard com MRR.
    - **Escritórios (`/admin/escritorios`):** lista com plano, status e uso vs. limites; override/suspensão/reativação (incl. `CANCELED` via o mesmo `PATCH /api/admin/tenants/:id/plan`, só `PLATFORM_SUPER_ADMIN`, com motivo ≥ 10 caracteres e confirmação do status resultante) e catálogo de planos; impersonar com motivo ≥ 10 caracteres.
    - **Processamento por Estabelecimento (`/admin/estabelecimentos` — RF-24):** Filtros por escritório, CNPJ/razão social, origem e status (incl. `PARTIAL_ERROR`, `UPLOAD_XML`, `PUBLIC_API`); tabela/cards com Escritório, CNPJ (matriz/filial), origem, XMLs/mês, último lote, latência média RTC, créditos IA por CNPJ e erros de fila; ações **Inspecionar erros**, **Reprocessar lote** e **Impersonar escritório**.
    - **Auditoria (`/admin/auditoria`):** consulta `audit_logs` com filtros, sem segredos e sem editar/excluir.
    - **Banner de Impersonação (Global no `/app`):** Faixa âmbar sticky no topo com fundo sólido opaco (`--amber-banner`, contraste AA nos temas dark/light), nome do escritório, modo (`SOMENTE LEITURA`), cronômetro regressivo de 30 min e botão **Encerrar Sessão**.
