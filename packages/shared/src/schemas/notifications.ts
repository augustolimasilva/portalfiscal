import { z } from 'zod';

export const notificationChannelSchema = z.enum(['WHATSAPP', 'EMAIL']);

export const notificationTemplateSchema = z.enum([
  'alerta_divergencia_ibs_cbs_v1',
  'alerta_apuracao_cbs_v1',
  'alerta_relatorio_pronto_v1',
]);

export const notificationPreviewRequestSchema = z.object({
  clientId: z.string().uuid(),
  channel: notificationChannelSchema,
  templateName: notificationTemplateSchema,
  recipient: z.string().min(3).max(200),
  variables: z
    .object({
      clienteNome: z.string().max(120).optional(),
      competencia: z.string().max(7).optional(),
      riscoBrl: z.string().max(20).optional(),
      qtdDivergencias: z.string().max(10).optional(),
      resumo: z.string().max(500).optional(),
    })
    .default({}),
});

export const listNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  clientId: z.string().uuid().optional(),
});

export type NotificationChannelName = z.infer<typeof notificationChannelSchema>;
export type NotificationTemplateName = z.infer<
  typeof notificationTemplateSchema
>;
export type NotificationPreviewRequest = z.infer<
  typeof notificationPreviewRequestSchema
>;
export type ListNotificationsQuery = z.infer<
  typeof listNotificationsQuerySchema
>;
