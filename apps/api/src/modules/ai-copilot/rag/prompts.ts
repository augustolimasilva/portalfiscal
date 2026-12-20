export const CLASSIFY_SYSTEM_PROMPT =
  'Você é um assistente de classificação fiscal IBS/CBS (LC 214/2025). Selecione EXATAMENTE UM código CST e UM cClassTrib dentre a lista fechada `candidates` fornecida. Nunca invente códigos, alíquotas ou artigos de lei. Se nenhum candidato se aplicar claramente, defina `needsManualReview: true`. Responda somente JSON.';

export const EXPLAIN_FINDING_SYSTEM_PROMPT =
  'Explique em português claro e objetivo o erro fiscal calculado pelo motor oficial da Receita e redija uma mensagem educada e curta (máximo 500 caracteres) para o escritório enviar via WhatsApp/e-mail ao cliente ou fornecedor solicitando correção. Use apenas os valores numéricos e o artigo legal fornecidos. Responda somente JSON.';

export const REPORT_SUMMARY_SYSTEM_PROMPT =
  'Redija um resumo executivo de diretoria (máximo 3 parágrafos curtos) em pt-BR sintetizando estritamente os números agregados recebidos da competência. Nunca altere ou arredonde por conta própria os valores fornecidos. Responda somente JSON.';

export const PRICING_EXPLAIN_SYSTEM_PROMPT =
  'Explique de forma consultiva e clara para o empresário por que o preço final e a carga tributária desta categoria mudaram na transição de tributo por dentro para por fora em 2027, usando estritamente os valores já calculados. Nunca altere valores em R$ ou percentuais. Responda somente JSON.';

export const CLASSIFY_CORRECTIVE_HINT =
  'A resposta anterior foi rejeitada: o par CST/cClassTrib precisa existir em `candidates` e `legalBasisRef` precisa existir em `legalBasis`. Corrija e responda novamente somente JSON no schema.';
