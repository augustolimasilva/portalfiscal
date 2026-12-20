import { z } from 'zod';

import { tenantRoleSchema } from './auth';

export const inviteTenantUserRequestSchema = z.object({
  email: z.string().trim().email().max(320),
  name: z.string().trim().min(2).max(200),
  role: tenantRoleSchema.refine(
    (role) => role !== 'TENANT_OWNER',
    'Não é permitido convidar outro TENANT_OWNER',
  ),
});

export const updateTenantSettingsRequestSchema = z.object({
  openQueueEnabled: z.boolean().optional(),
  logoUrl: z.string().url().max(500).nullable().optional(),
  primaryColorHex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Cor primária inválida')
    .nullable()
    .optional(),
  name: z.string().trim().min(2).max(200).optional(),
});

export type InviteTenantUserRequest = z.infer<
  typeof inviteTenantUserRequestSchema
>;
export type UpdateTenantSettingsRequest = z.infer<
  typeof updateTenantSettingsRequestSchema
>;
