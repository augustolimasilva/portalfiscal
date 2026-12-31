# 03 — Motores Fiscais (Sidecars RTC), Filas BullMQ, Precificação 2027, IA/RAG e Integrações

Este documento detalha toda a infraestrutura de execução pesada da **v1**: o `docker-compose.yml` completo com os dois sidecars oficiais da Receita Federal, o pipeline de sincronização de tabelas fiscais em 3 camadas, a arquitetura de filas BullMQ, a fórmula matemática exata da Precificação 2027, a camada de IA/LLM com RAG restrito e as interfaces de todos os conectores externos.

---

## 1. Infraestrutura Local e Sidecars Oficiais (`infra/docker-compose.yml`)

```yaml
services:
  postgres:
    image: postgres:16-alpine
    container_name: fp_postgres
    restart: unless-stopped
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: saas_fiscal
    ports:
      - "5432:5432"
    volumes:
      - pg_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres -d saas_fiscal"]
      interval: 5s
      timeout: 5s
      retries: 10

  redis:
    image: redis:7-alpine
    container_name: fp_redis
    restart: unless-stopped
    command: ["redis-server", "--appendonly", "yes"]
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 3s
      retries: 10

  minio:
    image: minio/minio:latest
    container_name: fp_minio
    restart: unless-stopped
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: minioadmin
      MINIO_ROOT_PASSWORD: minioadmin
    ports:
      - "9000:9000"
      - "9001:9001"
    volumes:
      - minio_data:/data

  minio-init:
    image: minio/mc:latest
    depends_on:
      - minio
    entrypoint: >
      /bin/sh -c "
      sleep 3;
      mc alias set local http://minio:9000 minioadmin minioadmin;
      mc mb --ignore-existing local/fiscal-xmls;
      mc mb --ignore-existing local/fiscal-reports;
      exit 0;
      "

  # Sidecar 1: Calculadora RTC Oficial da Receita Federal — Regime Regular (Java 25 + SQLite, licença MIT)
  # Não expor em produção para a internet pública (rede interna Docker apenas)
  rtc-regular:
    build:
      context: ./docker/rtc-regular
      dockerfile: Dockerfile
    container_name: fp_rtc_regular
    restart: unless-stopped
    environment:
      SPRING_PROFILES_ACTIVE: prod
      SERVER_PORT: 8081
      JAVA_OPTS: "-Xms256m -Xmx1024m"
    ports:
      - "127.0.0.1:8081:8081"
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://localhost:8081/actuator/health || exit 1"]
      interval: 15s
      timeout: 5s
      retries: 8

  # Sidecar 2: Calculadora RTC Oficial da Receita Federal — Simples Nacional (Java 25 + SQLite)
  rtc-simples:
    build:
      context: ./docker/rtc-simples
      dockerfile: Dockerfile
    container_name: fp_rtc_simples
    restart: unless-stopped
    environment:
      SPRING_PROFILES_ACTIVE: prod
      SERVER_PORT: 8082
      JAVA_OPTS: "-Xms256m -Xmx768m"
    ports:
      - "127.0.0.1:8082:8082"
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://localhost:8082/actuator/health || exit 1"]
      interval: 15s
      timeout: 5s
      retries: 8

volumes:
  pg_data:
  redis_data:
  minio_data:
```

### Endpoints Consumidos pelo `FiscalEngineService` (NestJS)

| Sidecar | Endpoint | Finalidade |
| --- | --- | --- |
| `rtc-regular` | `POST /api/calculadora/regime-geral` | Recálculo determinístico item a item de IBS/CBS (alíquotas, base de cálculo, reduções, diferimento). |
| `rtc-regular` | `POST /xml/validate` | Validação estrutural XSD de NF-e/NFC-e/NFS-e com grupos IBS/CBS. |
| `rtc-regular` | `GET /dados-abertos/versao` | Versão exata da Calculadora RTC e data da base SQLite oficial. |
| `rtc-regular` | `GET /dados-abertos/cst` / `/cclasstrib` / `/ncm` | Sincronização automática das tabelas oficiais para `fiscal_catalog_tables`. |
| `rtc-simples` | `POST /api/calculadora/simples-nacional` | Cálculo oficial no Simples Puro para comparativo lado a lado com o Regime Regular (RF-20). |

---

## 2. Pipeline de Sincronização de Tabelas NCM / CST / `cClassTrib` em 3 Camadas

1. **Camada 1 — Sync Automático dos Dados Abertos do Sidecar (`cron` diário + boot):**
   - Consulta `GET /dados-abertos/versao` no `rtc-regular`.
   - Compara `checksumSha256` com a `FiscalRuleVersion` ativa no PostgreSQL.
   - Se houver nova versão, baixa `NCM`, `CST`, `cClassTrib` e `LEGAL_BASIS`.
2. **Camada 2 — Snapshot Versionado e Promoção Atômica:**
   - Cria nova linha em `fiscal_rule_versions` (`isActive = false`), insere em lote em `fiscal_catalog_tables`, valida integridade mínima (> 0 registros em cada tabela) e promove `isActive = true` dentro de uma transação.
   - **Efeito automático no cache de IA:** como `ai_classification_cache.cache_hash` inclui `fiscal_rule_version_id`, nenhuma classificação antiga com regra defasada é reutilizada.
3. **Camada 3 — Hotfix Manual Auditado (`PLATFORM_SUPER_ADMIN`):**
   - Permite cadastrar override pontual (`isManualOverride = true`) caso uma Nota Técnica emergencial da Receita seja publicada antes da release do JAR oficial, com registro obrigatório em `audit_logs`.

---

## 3. Arquitetura de Filas BullMQ (Redis)

| Fila | Concorrência | Retries & Backoff | Timeout | DLQ / Comportamento |
| --- | --- | --- | --- | --- |
| `xml-ingest` | 4 workers | 3x exponencial (5s, 15s, 45s) | 120s | Extrai ZIP do R2, parseia XML, deduplica por `(tenant_id, access_key_44)`, persiste `invoices`/`invoice_items`, atualiza catálogo e dispara `rtc-audit`. |
| `rtc-audit` | 8 workers | 4x exponencial (3s, 9s, 27s, 60s) | 45s | Chama `rtc-regular` por nota, mede `rtc_latency_ms`, grava `fiscal_findings` com `fiscal_rule_version_id`, emite progresso SSE e dispara webhook `batch.completed`. |
| `capture-sync` | 3 workers | 3x exponencial (30s, 2m, 10m) | 180s | Consulta SIEG/Qive/Focus/Nuvem Fiscal a partir de `last_nsu`, salva XMLs novos no R2 e enfileira `xml-ingest`. |
| `ai-classify` | 4 workers | 3x exponencial (2s, 8s, 20s) | 30s | Executa RAG restrito com cache por item e debita `ai_usage_logs`. |
| `report-pdf` | 2 workers | 3x exponencial (5s, 15s, 45s) | 60s | Renderiza PDF white-label (Playwright/HTML-to-PDF) com logo/cor do tenant + disclaimer CRC e sobe para R2. |
| `whatsapp-send` | 5 workers | 3x exponencial (10s, 30s, 90s) | 20s | Só executa se `confirmedBy != null`; chama Meta Cloud API e atualiza `notification_messages`. |
| `webhook-deliver` | 6 workers | 5x exponencial (10s, 30s, 2m, 10m, 1h) | 15s | Assina payload com HMAC-SHA256; após 5 falhas marca `DEAD_LETTER` em `webhook_deliveries`. |

### Progresso em Tempo Real (SSE + Polling)

- Cada worker publica eventos no Redis Pub/Sub no canal `batch:progress:{batchId}` contendo `{ batchId, status, processedFiles, totalFiles, failedFiles, percent }`.
- `GET /api/batches/:id/events` assina o canal e transmite via Server-Sent Events; se o cliente desconectar, faz fallback automático via TanStack Query polling em `GET /api/batches/:id`.

---

## 4. Especificação Matemática Exata — Simulador de Precificação 2027 ("Por Dentro → Por Fora")

### 4.1 Variáveis de Entrada por Produto/Categoria

- `P_atual`: Preço de venda unitário atual (R$), extraído da média ponderada dos XMLs de saída (editável).
- `t_pc`: Alíquota atual de PIS/COFINS embutida por dentro (ex.: `0.0925` Lucro Real ou `0.0365` Lucro Presumido).
- `t_icms`: Alíquota atual de ICMS ou ISS embutida por dentro (ex.: `0.18`).
- `C_compra_bruto`: Custo unitário de compra atual (R$), extraído dos XMLs de entrada (editável).
- `cred_atual_pct`: Percentual atual de créditos recuperáveis sobre a compra (ex.: `0.2725` no Lucro Real = 9,25% PIS/COFINS + 18% ICMS; ou apenas ICMS no Presumido).
- `CF`: Custos e despesas fixas alocadas ao produto em R$ (ou `cf_pct * P_atual`, editável).
- `t_icms_2027`: Alíquota de ICMS/ISS vigente no ano simulado (em 2027 permanece 100% de `t_icms`; reduz gradualmente 2029–2032).
- `t_cbs_2027`: Alíquota de CBS por fora no ano simulado (obtida do `rtc-regular` conforme `cClassTrib` do produto; ex.: `0.088` padrão em 2027).
- `t_ibs_2027`: Alíquota de IBS por fora no ano simulado (ex.: `0.001` em 2027).
- `C_liq_2027`: Custo líquido estimado de compra em 2027 descontando créditos integrais de CBS/IBS e ICMS (padrão = `C_liq_atual`, ajustável caso o fornecedor seja Simples Nacional com crédito reduzido).

### 4.2 Fórmulas Passo a Passo (com `decimal.js`, arredondamento `ROUND_HALF_EVEN` em 2 casas na exibição)

1. **Receita Líquida Atual:**
   $$RL_{atual} = P_{atual} \times (1 - t_{pc} - t_{icms})$$
2. **Custo Líquido Atual:**
   $$C_{liq,atual} = C_{compra,bruto} \times (1 - cred_{atual,pct})$$
3. **Margem Líquida Alvo em R$ (a preservar):**
   $$M_{alvo} = RL_{atual} - C_{liq,atual} - CF$$
4. **Receita Líquida Necessária em 2027:**
   $$RL_{nec} = C_{liq,2027} + CF + M_{alvo}$$
5. **Novo Preço Base (antes de CBS/IBS por fora, mantendo ICMS/ISS por dentro):**
   $$P_{base,2027} = \frac{RL_{nec}}{1 - t_{icms,2027}}$$
6. **Base de Cálculo de CBS/IBS (conforme LC 214/2025, excluindo ICMS/ISS):**
   $$Base_{IVA} = P_{base,2027} \times (1 - t_{icms,2027}) = RL_{nec}$$
7. **Tributos Por Fora (CBS + IBS) e Novo Preço Final ao Cliente:**
   $$CBS_{2027} = Base_{IVA} \times t_{cbs,2027}, \qquad IBS_{2027} = Base_{IVA} \times t_{ibs,2027}$$
   $$P_{final,2027} = P_{base,2027} + CBS_{2027} + IBS_{2027}$$
8. **Variação Percentual do Preço de Vitrine:**
   $$\Delta\% = \left(\frac{P_{final,2027} - P_{atual}}{P_{atual}}\right) \times 100$$

### 4.3 Exemplo Numérico Validado

- **Entradas:** `P_atual = R$ 100,00`, `t_pc = 9,25%`, `t_icms = 18,00%`, `C_compra_bruto = R$ 50,00` (Lucro Real, `cred_atual_pct = 27,25%`), `CF = R$ 16,375`, `t_icms_2027 = 18,00%`, `t_cbs_2027 = 8,80%`, `t_ibs_2027 = 0,10%`.
- **Passo 1:** `RL_atual = 100,00 × (1 - 0,0925 - 0,18) = R$ 72,75`
- **Passo 2:** `C_liq_atual = 50,00 × (1 - 0,2725) = R$ 36,375`
- **Passo 3:** `M_alvo = 72,75 - 36,375 - 16,375 = R$ 20,00`
- **Passo 4:** `RL_nec = 36,375 + 16,375 + 20,00 = R$ 72,75`
- **Passo 5:** `P_base_2027 = 72,75 / (1 - 0,18) = R$ 88,72` (ICMS = `R$ 15,97`)
- **Passo 6–7:** `CBS_2027 = 72,75 × 0,088 = R$ 6,40`; `IBS_2027 = 72,75 × 0,001 = R$ 0,07`
- **Resultado:** `P_final_2027 = 88,72 + 6,40 + 0,07 = R$ 95,19` (**-4,81%** no preço final, mantendo exatamente **R$ 20,00** de margem líquida).

### 4.4 Colunas da Planilha de Exportação para ERP (CSV / XLSX)

`cnpj;codigo_produto;descricao;ncm;cclasstrib;preco_atual_brl;tributos_atuais_por_dentro_pct;custo_liquido_brl;despesa_fixa_brl;margem_alvo_brl;preco_base_2027_brl;cbs_2027_brl;ibs_2027_brl;preco_final_2027_brl;variacao_preco_pct;versao_regra_fiscal;status_aprovacao_crc`

---

## 5. Arquitetura de IA/LLM + RAG Fiscal (4 Casos de Uso)

### 5.1 System Prompts e Schemas Zod Estritos

#### Caso 1 — Copiloto de Classificação `cClassTrib` / `CST`
- **System Prompt:** *"Você é um assistente de classificação fiscal IBS/CBS (LC 214/2025). Selecione EXATAMENTE UM código CST e UM cClassTrib dentre a lista fechada `candidates` fornecida. Nunca invente códigos, alíquotas ou artigos de lei. Se nenhum candidato se aplicar claramente, defina `needsManualReview: true`."*
- **Schema Zod:**
```typescript
export const AiClassifyOutputSchema = z.object({
  chosenCst: z.string(),
  chosenCclasstrib: z.string(),
  confidence: z.number().int().min(0).max(100),
  legalBasisRef: z.string(),
  explanationPtBr: z.string().max(400),
  needsManualReview: z.boolean(),
});
```
- **Validação pós-resposta:** verificar se `candidates.some(c => c.cst === out.chosenCst && c.cclasstrib === out.chosenCclasstrib)`. Se falso → 1 retry; se falhar novamente → `status = MANUAL_REVIEW`.

#### Caso 2 — Tradutor de Erro + Mensagem em 1 Clique
- **System Prompt:** *"Explique em português claro e objetivo o erro fiscal calculado pelo motor oficial da Receita e redija uma mensagem educada e curta (máximo 500 caracteres) para o escritório enviar via WhatsApp/e-mail ao cliente ou fornecedor solicitando correção. Use apenas os valores numéricos e o artigo legal fornecidos."*
- **Schema Zod:**
```typescript
export const AiExplainFindingOutputSchema = z.object({
  plainExplanationPtBr: z.string().max(600),
  actionChecklist: z.array(z.string()).min(1).max(4),
  whatsappDraftPtBr: z.string().max(500),
  emailSubjectPtBr: z.string().max(120),
});
```

#### Caso 3 — Resumo Executivo Automático (PDF White-Label)
- **System Prompt:** *"Redija um resumo executivo de diretoria (máximo 3 parágrafos curtos) em pt-BR sintetizando estritamente os números agregados recebidos da competência. Nunca altere ou arredonde por conta própria os valores fornecidos."*
- **Schema Zod:** `z.object({ headline: z.string().max(140), paragraphs: z.array(z.string()).min(2).max(3), keyHighlights: z.array(z.string()).max(4) })`.

#### Caso 4 — Apoio à Explicação de Precificação 2027
- **System Prompt:** *"Explique de forma consultiva e clara para o empresário por que o preço final e a carga tributária desta categoria mudaram na transição de tributo por dentro para por fora em 2027, usando estritamente os valores já calculados."*
- **Schema Zod:** `z.object({ categorySummaryPtBr: z.string().max(500), bulletPoints: z.array(z.string()).min(2).max(4) })`.

### 5.2 Cache, Créditos, Fallback e Circuit Breaker

- **Chave de Cache (`ai_classification_cache`):**
  `cacheHash = sha256(`${ncm}|${normalizeText(xProd)}|${cfop}|${fiscalRuleVersionId}`)`
  onde `normalizeText` remove acentos, pontuação, lotes/números de série e espaços duplicados em lowercase.
- **Medição de Créditos (`ai_usage_logs`):**
  - `cache_hit = true` → `credits = 0` (não desconta da cota do escritório, apenas registra para métrica de economia).
  - `CLASSIFY_CCLASSTRIB` (miss) → `1 crédito`; `EXPLAIN_FINDING` → `1 crédito`; `PRICING_EXPLANATION` → `2 créditos`; `REPORT_EXECUTIVE_SUMMARY` → `2 créditos`.
- **Fallback & Circuit Breaker (`AiGatewayService`):**
  - Estado no Redis por provedor (`ai:cb:{provider}`): 5 falhas consecutivas em 60s abre o circuito por 120s e roteia imediatamente para `AI_FALLBACK_PROVIDER` (`openai -> anthropic -> xai`).

---

## 6. Interfaces dos Adaptadores de Integração Externa

```typescript
// 1. Captura Automática de XMLs (SIEG, Qive, Focus NFe, Nuvem Fiscal)
export interface XmlCaptureAdapter {
  readonly provider: 'SIEG' | 'QIVE' | 'FOCUS_NFE' | 'NUVEM_FISCAL';
  testConnection(decryptedCredentials: Record<string, string>): Promise<{ ok: boolean; message?: string }>;
  fetchSinceCursor(input: {
    cnpj: string;
    credentials: Record<string, string>;
    lastNsu: string | null;
    limit: number;
  }): Promise<{
    documents: Array<{ accessKey44: string; docType: 'NFE' | 'NFCE' | 'NFSE'; xmlUtf8: string; issuedAt: string }>;
    nextNsu: string | null;
    hasMore: boolean;
  }>;
}

// 2. Billing Asaas (Pix, Boleto, Cartão + NFS-e emitida pelo Asaas)
export interface AsaasBillingAdapter {
  ensureCustomer(tenant: { id: string; name: string; cnpj: string; email: string }): Promise<string>;
  createOrUpdateSubscription(input: {
    asaasCustomerId: string;
    asaasSubId?: string | null; // upgrade/downgrade na assinatura existente
    planCode: string;
    priceCents: number;
    billingType: 'PIX' | 'BOLETO' | 'CREDIT_CARD';
  }): Promise<{ asaasSubId: string; invoiceUrl: string }>;
  verifyWebhookToken(headerToken: string | undefined): boolean; // timingSafeEqual(sha256)
  getSubscription(asaasSubId: string): Promise<{ id: string; status: string; nextDueDate: string | null } | null>;
  getPayment(asaasPaymentId: string): Promise<{ id: string; status: string } | null>;
  listInvoices(asaasCustomerId: string): Promise<Array<{ id: string; status: string; valueCents: number; dueDate: string; invoiceUrl: string | null; nfseUrl: string | null }>>;
  // Eventos tratados: PAYMENT_CONFIRMED, PAYMENT_RECEIVED, PAYMENT_OVERDUE, SUBSCRIPTION_DELETED
  // Webhook: grava billing_webhook_events (UNIQUE asaas_event_id), enfileira BullMQ, reconsulta Asaas sob lock.
}

/** Janela mensal de cotas (IA/XML): America/Sao_Paulo via `currentMonthWindowUtc` em `@saas-fiscal/shared`. */
**Catálogo `starter`:** a migration de dados `20261231000001_seed_starter_plan` insere o plano com `ON CONFLICT (code) DO NOTHING`. O seed continua para os demais planos. Billing, cotas e cadastro leem nomes, preços e limites só de `plans`.

// 3. WhatsApp Cloud API Oficial (Meta) — Envio somente após confirmação manual
export interface WhatsAppMetaAdapter {
  sendApprovedTemplate(input: {
    phoneNumberE164: string;
    templateName: string; // Ex.: "alerta_divergencia_ibs_cbs_v1"
    languageCode: 'pt_BR';
    bodyVariables: string[];
  }): Promise<{ providerMessageId: string }>;
  verifyWebhookSignature(rawBody: Buffer, xHubSignature256: string): boolean;
}
```
