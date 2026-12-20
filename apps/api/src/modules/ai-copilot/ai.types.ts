import type { AiClassifyOutput } from '@saas-fiscal/shared';
import type { ZodType } from 'zod';

export type AiProviderName = 'openai' | 'anthropic' | 'xai';

export type AiFeatureName =
  | 'CLASSIFY_CCLASSTRIB'
  | 'EXPLAIN_FINDING'
  | 'REPORT_EXECUTIVE_SUMMARY'
  | 'PRICING_EXPLANATION';

export const AI_FEATURE_CREDITS: Record<AiFeatureName, number> = {
  CLASSIFY_CCLASSTRIB: 1,
  EXPLAIN_FINDING: 1,
  REPORT_EXECUTIVE_SUMMARY: 2,
  PRICING_EXPLANATION: 2,
};

export type PiiContext = {
  companyNames?: string[];
  personNames?: string[];
  addresses?: string[];
};

export type StructuredLlmRequest = {
  feature: AiFeatureName;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
};

export type StructuredLlmResult = {
  rawText: string;
  tokensIn: number;
  tokensOut: number;
  model: string;
  provider: AiProviderName;
};

export type AiProviderPort = {
  readonly name: AiProviderName;
  complete(request: StructuredLlmRequest): Promise<StructuredLlmResult>;
};

export type GatewayCallInput<T> = {
  tenantId: string;
  clientId?: string | null;
  userId?: string | null;
  feature: AiFeatureName;
  schema: ZodType<T>;
  systemPrompt: string;
  userPayload: unknown;
  piiContext?: PiiContext;
  cacheKeyParts?: {
    ncm: string;
    xProd: string;
    cfop: string;
    fiscalRuleVersionId: string;
  };
  /** Quando true, não chama LLM e não debita (ex.: 0 candidatos). */
  skipLlm?: boolean;
  skipReason?: string;
};

export type GatewayCallResult<T> = {
  data: T | null;
  cacheHit: boolean;
  llmCalls: number;
  provider: AiProviderName;
  model: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  credits: number;
  rawText: string | null;
};

export type ClassificationCandidate = {
  cst: string;
  cclasstrib: string;
  description: string;
  legalBasisRef: string | null;
};

export type ClassifyCachePayload = AiClassifyOutput;

export type TenantActor = {
  tenantId: string;
  userId: string;
  role: 'TENANT_OWNER' | 'FISCAL_ADMIN' | 'FISCAL_ANALYST' | 'VIEWER';
};
