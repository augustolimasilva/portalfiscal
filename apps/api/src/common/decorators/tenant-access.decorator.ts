import { SetMetadata } from '@nestjs/common';

export const TENANT_ACCESS_KEY = 'tenant_access';

export type TenantAccessMeta = {
  /** Força tratamento de escrita mesmo em GET. */
  write?: boolean;
  /** Rotas de billing: papel OWNER é avaliado antes do status. */
  billing?: boolean;
  /** DELETE de API Key permitido ao OWNER em READ_ONLY. */
  ownerRevoke?: boolean;
  /** Leitura explícita (default para GET). */
  read?: boolean;
};

export const TenantAccess = (meta: TenantAccessMeta) =>
  SetMetadata(TENANT_ACCESS_KEY, meta);
