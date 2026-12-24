import { z } from 'zod';

export const tenantRoleSchema = z.enum([
  'TENANT_OWNER',
  'FISCAL_ADMIN',
  'FISCAL_ANALYST',
  'VIEWER',
]);

export const platformRoleSchema = z.enum([
  'PLATFORM_SUPER_ADMIN',
  'PLATFORM_SUPPORT',
  'PLATFORM_SALES_CS',
]);

/** READ_ONLY bloqueia escrita; DIAGNOSTIC_RETRY libera só reprocessamento de captura/lotes. */
export const impersonationModeSchema = z.enum([
  'READ_ONLY',
  'DIAGNOSTIC_RETRY',
]);

export const registerTenantRequestSchema = z.object({
  officeName: z.string().trim().min(2).max(200),
  cnpj: z.string().regex(/^\d{14}$/, 'CNPJ deve conter 14 dígitos numéricos'),
  ownerName: z.string().trim().min(2).max(200),
  crcNumber: z.string().trim().min(2).max(40).optional(),
  email: z.string().trim().email().max(320),
  password: z.string().min(10).max(200),
});

export const loginTenantRequestSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(200),
  tenantSlug: z.string().trim().min(1).max(100).optional(),
});

export const verify2faRequestSchema = z.object({
  challengeToken: z.string().min(10),
  code: z.string().regex(/^\d{6}$/, 'Código TOTP deve ter 6 dígitos'),
});

export const acceptInviteRequestSchema = z.object({
  token: z.string().min(20),
  name: z.string().trim().min(2).max(200).optional(),
  password: z.string().min(10).max(200),
});

export const loginPlatformRequestSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(200),
});

export const setupPlatformTotpRequestSchema = z.object({
  challengeToken: z.string().min(10),
});

export const verifyPlatformTotpRequestSchema = z.object({
  challengeToken: z.string().min(10),
  code: z.string().regex(/^\d{6}$/, 'Código TOTP deve ter 6 dígitos'),
});

export const startImpersonationRequestSchema = z.object({
  reason: z.string().trim().min(10).max(500),
  mode: impersonationModeSchema.optional().default('READ_ONLY'),
});

export type RegisterTenantRequest = z.infer<typeof registerTenantRequestSchema>;
export type LoginTenantRequest = z.infer<typeof loginTenantRequestSchema>;
export type Verify2faRequest = z.infer<typeof verify2faRequestSchema>;
export type AcceptInviteRequest = z.infer<typeof acceptInviteRequestSchema>;
export type LoginPlatformRequest = z.infer<typeof loginPlatformRequestSchema>;
export type StartImpersonationRequest = z.infer<
  typeof startImpersonationRequestSchema
>;
