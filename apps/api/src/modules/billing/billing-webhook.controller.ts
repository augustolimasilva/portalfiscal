import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
} from '@nestjs/common';

import { ApiException } from '../../common/errors/api.exception';
import {
  BillingWebhookService,
  type AsaasWebhookBody,
} from './billing-webhook.service';

@Controller('billing/asaas')
export class BillingWebhookController {
  constructor(private readonly webhooks: BillingWebhookService) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Headers('asaas-access-token') token: string | undefined,
    @Body() body: AsaasWebhookBody,
  ): Promise<{ ok: true }> {
    // Nunca logar o token. Comparação em tempo constante no adaptador.
    if (!this.webhooks.verifyToken(token)) {
      throw ApiException.unauthorized('Webhook Asaas não autorizado');
    }

    return this.webhooks.receive(body ?? {});
  }
}
