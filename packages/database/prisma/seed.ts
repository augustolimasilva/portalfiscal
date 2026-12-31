/**
 * Seed idempotente do catálogo de planos.
 * `starter`: INSERT ON CONFLICT (code) DO NOTHING — nunca sobrescreve
 * alterações feitas pelo backoffice (CA-69.43).
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main(): Promise<void> {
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
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error: unknown) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
