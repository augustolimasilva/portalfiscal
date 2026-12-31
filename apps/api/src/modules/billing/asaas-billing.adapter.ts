import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import { ApiException } from '../../common/errors/api.exception';

/** Timeout curto no fetch Asaas para não segurar locks/conexões do banco. */
export const ASAAS_REQUEST_TIMEOUT_MS = 10_000;

export function isAsaasFetchTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

/** Path sem querystring — evita CNPJ/cpfCnpj no envelope 504/502. */
export function asaasSafeErrorPath(path: string): string {
  const q = path.indexOf('?');
  return q >= 0 ? path.slice(0, q) : path;
}

export type AsaasBillingType = 'PIX' | 'BOLETO' | 'CREDIT_CARD';

export type AsaasSubscriptionSnapshot = {
  id: string;
  status: string;
  nextDueDate: string | null;
  value: number | null;
  billingType: string | null;
};

export type AsaasPaymentSnapshot = {
  id: string;
  status: string;
  dueDate: string | null;
  paymentDate: string | null;
  value: number | null;
  invoiceUrl: string | null;
  bankSlipUrl: string | null;
  transactionReceiptUrl: string | null;
  subscription: string | null;
};

export type AsaasInvoice = {
  id: string;
  status: string;
  valueCents: number;
  dueDate: string;
  invoiceUrl: string | null;
  nfseUrl: string | null;
};

export interface AsaasBillingAdapter {
  ensureCustomer(tenant: {
    id: string;
    name: string;
    cnpj: string;
    email: string;
  }): Promise<string>;
  createOrUpdateSubscription(input: {
    asaasCustomerId: string;
    asaasSubId?: string | null;
    planCode: string;
    priceCents: number;
    billingType: AsaasBillingType;
  }): Promise<{ asaasSubId: string; invoiceUrl: string }>;
  verifyWebhookToken(headerToken: string | undefined): boolean;
  getSubscription(asaasSubId: string): Promise<AsaasSubscriptionSnapshot | null>;
  getPayment(asaasPaymentId: string): Promise<AsaasPaymentSnapshot | null>;
  listInvoices(asaasCustomerId: string): Promise<AsaasInvoice[]>;
  listOpenPayments(asaasSubId: string): Promise<AsaasPaymentSnapshot[]>;
}

type HttpJson = Record<string, unknown>;

@Injectable()
export class HttpAsaasBillingAdapter implements AsaasBillingAdapter {
  private readonly logger = new Logger(HttpAsaasBillingAdapter.name);

  constructor(
    private readonly fetchImpl: typeof fetch = globalThis.fetch.bind(
      globalThis,
    ),
  ) {}

  private get baseUrl(): string {
    return (
      process.env.ASAAS_API_URL?.replace(/\/$/, '') ??
      'https://sandbox.asaas.com/api/v3'
    );
  }

  private get apiKey(): string {
    return process.env.ASAAS_API_KEY ?? '';
  }

  private get webhookToken(): string {
    return process.env.ASAAS_WEBHOOK_TOKEN ?? '';
  }

  verifyWebhookToken(headerToken: string | undefined): boolean {
    if (!headerToken || !this.webhookToken) {
      return false;
    }
    // Hash ambos os lados para comparação em tempo constante sem vazar tamanho.
    const left = createHash('sha256').update(headerToken).digest();
    const right = createHash('sha256').update(this.webhookToken).digest();
    return timingSafeEqual(left, right);
  }

  async ensureCustomer(tenant: {
    id: string;
    name: string;
    cnpj: string;
    email: string;
  }): Promise<string> {
    const existing = await this.request<{ data?: Array<{ id: string }> }>(
      'GET',
      `/customers?cpfCnpj=${encodeURIComponent(tenant.cnpj)}&limit=1`,
    );
    const found = existing.data?.[0]?.id;
    if (found) return found;

    const created = await this.request<{ id: string }>('POST', '/customers', {
      name: tenant.name,
      cpfCnpj: tenant.cnpj,
      email: tenant.email,
      externalReference: tenant.id,
      notificationDisabled: true,
    });
    return created.id;
  }

  async createOrUpdateSubscription(input: {
    asaasCustomerId: string;
    asaasSubId?: string | null;
    planCode: string;
    priceCents: number;
    billingType: AsaasBillingType;
  }): Promise<{ asaasSubId: string; invoiceUrl: string }> {
    const value = Number((input.priceCents / 100).toFixed(2));
    const nextDueDate = new Date();
    nextDueDate.setUTCDate(nextDueDate.getUTCDate() + 1);
    const due = nextDueDate.toISOString().slice(0, 10);

    if (input.asaasSubId) {
      const updated = await this.request<{
        id: string;
        paymentLink?: string | null;
      }>('PUT', `/subscriptions/${input.asaasSubId}`, {
        billingType: input.billingType,
        value,
        description: `PortalFiscal — plano ${input.planCode}`,
        updatePendingPayments: true,
      });
      const invoiceUrl =
        updated.paymentLink ??
        (await this.firstOpenPaymentUrl(updated.id)) ??
        '';
      return { asaasSubId: updated.id, invoiceUrl };
    }

    const created = await this.request<{
      id: string;
      paymentLink?: string | null;
    }>('POST', '/subscriptions', {
      customer: input.asaasCustomerId,
      billingType: input.billingType,
      value,
      nextDueDate: due,
      cycle: 'MONTHLY',
      description: `PortalFiscal — plano ${input.planCode}`,
      externalReference: input.planCode,
    });
    const invoiceUrl =
      created.paymentLink ??
      (await this.firstOpenPaymentUrl(created.id)) ??
      '';
    return { asaasSubId: created.id, invoiceUrl };
  }

  async getSubscription(
    asaasSubId: string,
  ): Promise<AsaasSubscriptionSnapshot | null> {
    try {
      const row = await this.request<{
        id: string;
        status?: string;
        nextDueDate?: string;
        value?: number;
        billingType?: string;
      }>('GET', `/subscriptions/${asaasSubId}`);
      return {
        id: row.id,
        status: row.status ?? 'UNKNOWN',
        nextDueDate: row.nextDueDate ?? null,
        value: typeof row.value === 'number' ? row.value : null,
        billingType: row.billingType ?? null,
      };
    } catch (error) {
      // Timeout/indisponibilidade sobem no envelope; demais falhas → null (fallback).
      if (error instanceof ApiException) throw error;
      this.logger.warn(
        { err: error instanceof Error ? error.message : 'unknown' },
        'Falha ao consultar assinatura Asaas',
      );
      return null;
    }
  }

  async getPayment(
    asaasPaymentId: string,
  ): Promise<AsaasPaymentSnapshot | null> {
    try {
      const row = await this.request<{
        id: string;
        status?: string;
        dueDate?: string;
        paymentDate?: string;
        value?: number;
        invoiceUrl?: string;
        bankSlipUrl?: string;
        transactionReceiptUrl?: string;
        subscription?: string;
      }>('GET', `/payments/${asaasPaymentId}`);
      return this.mapPayment(row);
    } catch (error) {
      if (error instanceof ApiException) throw error;
      this.logger.warn(
        { err: error instanceof Error ? error.message : 'unknown' },
        'Falha ao consultar pagamento Asaas',
      );
      return null;
    }
  }

  async listInvoices(asaasCustomerId: string): Promise<AsaasInvoice[]> {
    try {
      const row = await this.request<{
        data?: Array<{
          id: string;
          status?: string;
          value?: number;
          dueDate?: string;
          invoiceUrl?: string;
          bankSlipUrl?: string;
          transactionReceiptUrl?: string;
        }>;
      }>(
        'GET',
        `/payments?customer=${encodeURIComponent(asaasCustomerId)}&limit=20`,
      );
      const payments = row.data ?? [];
      const nfseByPayment = await this.mapAuthorizedNfseUrls(asaasCustomerId);
      return payments.map((p) => ({
        id: p.id,
        status: p.status ?? 'UNKNOWN',
        valueCents: Math.round((p.value ?? 0) * 100),
        dueDate: p.dueDate ?? '',
        invoiceUrl: p.invoiceUrl ?? p.bankSlipUrl ?? null,
        nfseUrl: nfseByPayment.get(p.id) ?? null,
      }));
    } catch (error) {
      if (error instanceof ApiException) throw error;
      return [];
    }
  }

  /**
   * NFS-e autorizada do Asaas (`GET /v3/invoices`): usa `pdfUrl` quando
   * `status = AUTHORIZED` e casa pelo `payment` da cobrança (arq. #71 item 8).
   */
  private async mapAuthorizedNfseUrls(
    asaasCustomerId: string,
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    try {
      const row = await this.request<{
        data?: Array<{
          payment?: string;
          status?: string;
          pdfUrl?: string | null;
        }>;
      }>(
        'GET',
        `/invoices?customer=${encodeURIComponent(asaasCustomerId)}&limit=100`,
      );
      for (const invoice of row.data ?? []) {
        if (
          invoice.status === 'AUTHORIZED' &&
          invoice.payment &&
          invoice.pdfUrl
        ) {
          map.set(invoice.payment, invoice.pdfUrl);
        }
      }
    } catch (error) {
      this.logger.warn(
        {
          err: error instanceof Error ? error.message : 'unknown',
          asaasCustomerId,
        },
        'Falha ao consultar NFS-e Asaas; nfseUrl permanece nulo',
      );
    }
    return map;
  }

  async listOpenPayments(
    asaasSubId: string,
  ): Promise<AsaasPaymentSnapshot[]> {
    try {
      const row = await this.request<{
        data?: Array<Record<string, unknown>>;
      }>(
        'GET',
        `/payments?subscription=${encodeURIComponent(asaasSubId)}&status=OVERDUE&limit=20`,
      );
      return (row.data ?? []).map((p) =>
        this.mapPayment(p as {
          id: string;
          status?: string;
          dueDate?: string;
          paymentDate?: string;
          value?: number;
          invoiceUrl?: string;
          bankSlipUrl?: string;
          transactionReceiptUrl?: string;
          subscription?: string;
        }),
      );
    } catch (error) {
      if (error instanceof ApiException) throw error;
      return [];
    }
  }

  private mapPayment(row: {
    id: string;
    status?: string;
    dueDate?: string;
    paymentDate?: string;
    value?: number;
    invoiceUrl?: string;
    bankSlipUrl?: string;
    transactionReceiptUrl?: string;
    subscription?: string;
  }): AsaasPaymentSnapshot {
    return {
      id: row.id,
      status: row.status ?? 'UNKNOWN',
      dueDate: row.dueDate ?? null,
      paymentDate: row.paymentDate ?? null,
      value: typeof row.value === 'number' ? row.value : null,
      invoiceUrl: row.invoiceUrl ?? row.bankSlipUrl ?? null,
      bankSlipUrl: row.bankSlipUrl ?? null,
      transactionReceiptUrl: row.transactionReceiptUrl ?? null,
      subscription: row.subscription ?? null,
    };
  }

  private async firstOpenPaymentUrl(
    asaasSubId: string,
  ): Promise<string | null> {
    try {
      const row = await this.request<{
        data?: Array<{ invoiceUrl?: string; bankSlipUrl?: string }>;
      }>(
        'GET',
        `/payments?subscription=${encodeURIComponent(asaasSubId)}&limit=1`,
      );
      const first = row.data?.[0];
      return first?.invoiceUrl ?? first?.bankSlipUrl ?? null;
    } catch (error) {
      if (error instanceof ApiException) throw error;
      return null;
    }
  }

  private async request<T>(
    method: string,
    path: string,
    body?: HttpJson,
  ): Promise<T> {
    if (!this.apiKey) {
      throw new ApiException(
        ErrorCodes.ASAAS_UNAVAILABLE,
        'ASAAS_API_KEY não configurada',
        HttpStatus.BAD_GATEWAY,
      );
    }
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          access_token: this.apiKey,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(ASAAS_REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        const safePath = asaasSafeErrorPath(path);
        // Nunca logar a API key; só status e path sem query.
        this.logger.warn(
          { method, path: safePath, status: response.status },
          'Asaas API error',
        );
        throw new ApiException(
          ErrorCodes.ASAAS_UNAVAILABLE,
          `Asaas respondeu HTTP ${response.status}`,
          HttpStatus.BAD_GATEWAY,
          { method, path: safePath, status: response.status },
        );
      }
      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof ApiException) {
        throw error;
      }
      const safePath = asaasSafeErrorPath(path);
      if (isAsaasFetchTimeout(error)) {
        this.logger.warn({ method, path: safePath }, 'Asaas API timeout');
        throw new ApiException(
          ErrorCodes.ASAAS_TIMEOUT,
          'Timeout ao consultar o Asaas; tente novamente em instantes',
          HttpStatus.GATEWAY_TIMEOUT,
          { method, path: safePath, timeoutMs: ASAAS_REQUEST_TIMEOUT_MS },
        );
      }
      throw new ApiException(
        ErrorCodes.ASAAS_UNAVAILABLE,
        'Asaas indisponível',
        HttpStatus.BAD_GATEWAY,
        {
          method,
          path: safePath,
          cause: error instanceof Error ? error.message : String(error),
        },
      );
    }
  }
}

/**
 * Adaptador mock para testes/CI — sem rede e sem segredos reais.
 */
@Injectable()
export class MockAsaasBillingAdapter implements AsaasBillingAdapter {
  private customers = new Map<string, string>();
  private subscriptions = new Map<
    string,
    {
      customerId: string;
      planCode: string;
      priceCents: number;
      billingType: AsaasBillingType;
      status: string;
      nextDueDate: string;
    }
  >();
  private payments = new Map<string, AsaasPaymentSnapshot>();
  private seq = 0;
  /** Simula indisponibilidade transitória do Asaas (getSubscription → null). */
  private unavailable = false;
  /** Atraso artificial em ensureCustomer/createOrUpdate (teste de concorrência). */
  private artificialDelayMs = 0;

  setArtificialDelayMs(ms: number): void {
    this.artificialDelayMs = Math.max(0, ms);
  }

  private async maybeDelay(): Promise<void> {
    if (this.artificialDelayMs <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, this.artificialDelayMs));
  }

  verifyWebhookToken(headerToken: string | undefined): boolean {
    const expected = process.env.ASAAS_WEBHOOK_TOKEN ?? 'test-webhook-token';
    if (!headerToken) return false;
    const left = createHash('sha256').update(headerToken).digest();
    const right = createHash('sha256').update(expected).digest();
    return timingSafeEqual(left, right);
  }

  async ensureCustomer(tenant: {
    id: string;
    name: string;
    cnpj: string;
    email: string;
  }): Promise<string> {
    await this.maybeDelay();
    const existing = this.customers.get(tenant.id);
    if (existing) return existing;
    this.seq += 1;
    // UUID evita colisão com asaas_sub_id/customer de runs anteriores no mesmo DB.
    const id = `cus_mock_${this.seq}_${randomUUID().slice(0, 8)}`;
    this.customers.set(tenant.id, id);
    return id;
  }

  async createOrUpdateSubscription(input: {
    asaasCustomerId: string;
    asaasSubId?: string | null;
    planCode: string;
    priceCents: number;
    billingType: AsaasBillingType;
  }): Promise<{ asaasSubId: string; invoiceUrl: string }> {
    await this.maybeDelay();
    if (input.asaasSubId && this.subscriptions.has(input.asaasSubId)) {
      const current = this.subscriptions.get(input.asaasSubId)!;
      this.subscriptions.set(input.asaasSubId, {
        ...current,
        planCode: input.planCode,
        priceCents: input.priceCents,
        billingType: input.billingType,
      });
      return {
        asaasSubId: input.asaasSubId,
        invoiceUrl: `https://asaas.test/invoice/${input.asaasSubId}`,
      };
    }
    this.seq += 1;
    const id = `sub_mock_${this.seq}_${randomUUID().slice(0, 8)}`;
    const nextDue = new Date();
    nextDue.setUTCDate(nextDue.getUTCDate() + 30);
    this.subscriptions.set(id, {
      customerId: input.asaasCustomerId,
      planCode: input.planCode,
      priceCents: input.priceCents,
      billingType: input.billingType,
      status: 'ACTIVE',
      nextDueDate: nextDue.toISOString().slice(0, 10),
    });
    return {
      asaasSubId: id,
      invoiceUrl: `https://asaas.test/invoice/${id}`,
    };
  }

  async getSubscription(
    asaasSubId: string,
  ): Promise<AsaasSubscriptionSnapshot | null> {
    if (this.unavailable) return null;
    const row = this.subscriptions.get(asaasSubId);
    if (!row) return null;
    return {
      id: asaasSubId,
      status: row.status,
      nextDueDate: row.nextDueDate,
      value: row.priceCents / 100,
      billingType: row.billingType,
    };
  }

  async getPayment(
    asaasPaymentId: string,
  ): Promise<AsaasPaymentSnapshot | null> {
    return this.payments.get(asaasPaymentId) ?? null;
  }

  async listInvoices(asaasCustomerId: string): Promise<AsaasInvoice[]> {
    const subs = [...this.subscriptions.entries()].filter(
      ([, v]) => v.customerId === asaasCustomerId,
    );
    return subs.map(([id, sub]) => ({
      id: `pay_${id}`,
      status: sub.status === 'ACTIVE' ? 'PENDING' : sub.status,
      valueCents: sub.priceCents,
      dueDate: sub.nextDueDate,
      invoiceUrl: `https://asaas.test/invoice/${id}`,
      nfseUrl: `https://asaas.test/nfse/${id}`,
    }));
  }

  async listOpenPayments(
    asaasSubId: string,
  ): Promise<AsaasPaymentSnapshot[]> {
    return [...this.payments.values()].filter(
      (p) => p.subscription === asaasSubId && p.status === 'OVERDUE',
    );
  }

  /** Helpers de teste */
  setUnavailable(value: boolean): void {
    this.unavailable = value;
  }

  putSubscription(input: {
    asaasSubId: string;
    customerId: string;
    planCode?: string;
    priceCents?: number;
    billingType?: AsaasBillingType;
    status?: string;
    nextDueDate?: string;
  }): void {
    const nextDue =
      input.nextDueDate ??
      new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    this.subscriptions.set(input.asaasSubId, {
      customerId: input.customerId,
      planCode: input.planCode ?? 'starter',
      priceCents: input.priceCents ?? 9900,
      billingType: input.billingType ?? 'PIX',
      status: input.status ?? 'ACTIVE',
      nextDueDate: nextDue,
    });
  }

  setSubscriptionStatus(asaasSubId: string, status: string): void {
    const row = this.subscriptions.get(asaasSubId);
    if (row) this.subscriptions.set(asaasSubId, { ...row, status });
  }

  putPayment(payment: AsaasPaymentSnapshot): void {
    this.payments.set(payment.id, payment);
  }

  clearPaymentsForSubscription(asaasSubId: string): void {
    for (const [id, payment] of this.payments) {
      if (payment.subscription === asaasSubId) {
        this.payments.delete(id);
      }
    }
  }
}

export const ASAAS_BILLING_ADAPTER = Symbol('ASAAS_BILLING_ADAPTER');
