import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import type {
  AssignClientRequest,
  CreateClientRequest,
  UpdateClientRequest,
} from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';

@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientScope: ClientScopeGuard,
    private readonly auditLog: AuditLogService,
  ) {}

  async list(
    user: TenantAuthContext,
    query: { page: number; pageSize: number },
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        select: { openQueueEnabled: true, plan: true },
      });

      let clientIdsFilter: string[] | undefined;
      if (user.role === 'FISCAL_ANALYST' && !tenant?.openQueueEnabled) {
        const assignments = await tx.clientAssignment.findMany({
          where: { tenantId: user.tenantId, userId: user.userId },
          select: { clientId: true },
        });
        clientIdsFilter = assignments.map((row) => row.clientId);
      }

      const where = {
        tenantId: user.tenantId,
        ...(clientIdsFilter ? { id: { in: clientIdsFilter } } : {}),
      };

      const [total, data] = await Promise.all([
        tx.client.count({ where }),
        tx.client.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);

      return {
        data,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        },
      };
    });
  }

  async create(
    user: TenantAuthContext,
    input: CreateClientRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        include: { plan: true },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      const used = await tx.client.count({
        where: { tenantId: user.tenantId, active: true },
      });
      if (used >= tenant.plan.maxClients) {
        throw new ApiException(
          ErrorCodes.TENANT_QUOTA_EXCEEDED,
          'Cota de estabelecimentos do plano atingida',
          HttpStatus.PAYMENT_REQUIRED,
        );
      }

      const created = await tx.client.create({
        data: {
          tenantId: user.tenantId,
          cnpj: input.cnpj,
          razaoSocial: input.razaoSocial,
          nomeFantasia: input.nomeFantasia,
          establishmentType: input.establishmentType,
          taxRegime: input.taxRegime,
          cnaePrincipal: input.cnaePrincipal,
          uf: input.uf,
          contactName: input.contactName,
          contactEmail: input.contactEmail,
          contactWhatsapp: input.contactWhatsapp,
        },
      });

      await this.auditLog.append({
        actorType: 'TENANT_USER',
        actorId: user.userId,
        tenantId: user.tenantId,
        action: 'CLIENT_CREATED',
        targetType: 'client',
        targetId: created.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return created;
    });
  }

  async getById(user: TenantAuthContext, clientId: string) {
    if (user.role === 'FISCAL_ANALYST') {
      const allowed = await this.clientScope.isAssigned(user, clientId);
      if (!allowed) {
        throw ApiException.forbidden(
          'Cliente fora da carteira atribuída ao analista',
          ErrorCodes.CLIENT_NOT_ASSIGNED,
        );
      }
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const client = await tx.client.findFirst({
        where: { id: clientId, tenantId: user.tenantId },
      });
      if (!client) {
        throw new ApiException(
          ErrorCodes.CLIENT_NOT_FOUND,
          'Estabelecimento não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }
      return client;
    });
  }

  async update(
    user: TenantAuthContext,
    clientId: string,
    input: UpdateClientRequest,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.client.findFirst({
        where: { id: clientId, tenantId: user.tenantId },
      });
      if (!existing) {
        throw new ApiException(
          ErrorCodes.CLIENT_NOT_FOUND,
          'Estabelecimento não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      return tx.client.update({
        where: { id: clientId },
        data: {
          ...input,
        },
      });
    });
  }

  async remove(
    user: TenantAuthContext,
    clientId: string,
    meta: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.client.findFirst({
        where: { id: clientId, tenantId: user.tenantId },
      });
      if (!existing) {
        throw new ApiException(
          ErrorCodes.CLIENT_NOT_FOUND,
          'Estabelecimento não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      const deleted = await tx.client.update({
        where: { id: clientId },
        data: { active: false },
      });

      await this.auditLog.append({
        actorType: 'TENANT_USER',
        actorId: user.userId,
        tenantId: user.tenantId,
        action: 'CLIENT_DELETED',
        targetType: 'client',
        targetId: clientId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return deleted;
    });
  }

  async listAssignments(user: TenantAuthContext, clientId: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const client = await tx.client.findFirst({
        where: { id: clientId, tenantId: user.tenantId },
      });
      if (!client) {
        throw new ApiException(
          ErrorCodes.CLIENT_NOT_FOUND,
          'Estabelecimento não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      return tx.clientAssignment.findMany({
        where: { tenantId: user.tenantId, clientId },
        include: {
          analyst: {
            select: { id: true, name: true, email: true, role: true },
          },
        },
      });
    });
  }

  async assign(
    user: TenantAuthContext,
    clientId: string,
    input: AssignClientRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const created = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const client = await tx.client.findFirst({
        where: { id: clientId, tenantId: user.tenantId },
      });
      if (!client) {
        throw new ApiException(
          ErrorCodes.CLIENT_NOT_FOUND,
          'Estabelecimento não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      const analyst = await tx.tenantUser.findFirst({
        where: {
          id: input.userId,
          tenantId: user.tenantId,
          role: 'FISCAL_ANALYST',
          active: true,
        },
      });
      if (!analyst) {
        throw new ApiException(
          ErrorCodes.VALIDATION_FAILED,
          'Analista inválido para atribuição',
          HttpStatus.BAD_REQUEST,
        );
      }

      return tx.clientAssignment.create({
        data: {
          tenantId: user.tenantId,
          clientId,
          userId: input.userId,
          assignedBy: user.userId,
        },
      });
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'CLIENT_ASSIGNMENT_CREATED',
      targetType: 'client_assignment',
      targetId: created.id,
      payloadJson: { clientId, userId: input.userId },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return created;
  }

  async unassign(
    user: TenantAuthContext,
    clientId: string,
    analystUserId: string,
    meta: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const removed = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const assignment = await tx.clientAssignment.findFirst({
        where: {
          tenantId: user.tenantId,
          clientId,
          userId: analystUserId,
        },
      });
      if (!assignment) {
        throw new ApiException(
          ErrorCodes.VALIDATION_FAILED,
          'Atribuição não encontrada',
          HttpStatus.NOT_FOUND,
        );
      }

      await tx.clientAssignment.delete({ where: { id: assignment.id } });
      return assignment;
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'CLIENT_ASSIGNMENT_REMOVED',
      targetType: 'client_assignment',
      targetId: removed.id,
      payloadJson: { clientId, userId: analystUserId },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { ok: true };
  }
}
