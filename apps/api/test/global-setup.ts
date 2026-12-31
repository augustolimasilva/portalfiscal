import { PrismaClient } from '@saas-fiscal/database';

/**
 * O cadastro exige o plano `starter` já existente (CA-69.43). O seed é
 * idempotente (ON CONFLICT DO NOTHING) e roda antes da suíte para que os
 * testes e2e não dependam da ordem de arquivos nem de um seed manual.
 */
export default async function globalSetup(): Promise<void> {
  const url =
    process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_PLATFORM_URL;
  if (!url) {
    throw new Error(
      'DATABASE_MIGRATION_URL (ou DATABASE_PLATFORM_URL) é obrigatório para o setup dos testes da API',
    );
  }

  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await prisma.$executeRaw`
      INSERT INTO plans (
        id, code, name, price_cents, max_clients, max_xmls_month, max_ai_credits,
        features_json, active, created_at, updated_at
      ) VALUES (
        gen_random_uuid(),
        'starter',
        'Starter',
        9900,
        10,
        1000,
        100,
        '{}'::jsonb,
        true,
        NOW(),
        NOW()
      )
      ON CONFLICT (code) DO NOTHING
    `;
  } finally {
    await prisma.$disconnect();
  }
}
