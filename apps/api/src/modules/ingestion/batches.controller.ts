import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  MessageEvent,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  Sse,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  listBatchesQuerySchema,
  uploadBatchFieldsSchema,
  type BatchProgressEvent,
} from '@saas-fiscal/shared';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import {
  Observable,
  finalize,
  fromEventPattern,
  map,
  merge,
  of,
  takeWhile,
} from 'rxjs';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import {
  CurrentUser,
  type AuthedRequest,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BatchProgressService } from './batch-progress.service';
import { IngestionService } from './ingestion.service';

@Controller('batches')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class BatchesController {
  constructor(
    private readonly ingestion: IngestionService,
    private readonly progress: BatchProgressService,
  ) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Post('upload')
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  @UseGuards(ClientScopeGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 200 * 1024 * 1024 },
    }),
  )
  async upload(
    @CurrentUser() user: TenantAuthContext,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: AuthedRequest,
  ) {
    const tenant = this.asTenant(user);
    if (!file) {
      throw ApiException.validation('Arquivo multipart "file" é obrigatório');
    }

    const parsed = uploadBatchFieldsSchema.safeParse({
      clientId:
        typeof req.body?.clientId === 'string' ? req.body.clientId : undefined,
      competence:
        typeof req.body?.competence === 'string'
          ? req.body.competence
          : undefined,
    });
    if (!parsed.success) {
      throw ApiException.badRequest('Dados de entrada inválidos', {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    const fields = parsed.data;

    return this.ingestion.upload({
      user: tenant,
      clientId: fields.clientId,
      competence: fields.competence,
      fileName: file.originalname || 'upload.bin',
      buffer: file.buffer,
      mimeType: file.mimetype,
    });
  }

  @Get()
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  list(
    @CurrentUser() user: TenantAuthContext,
    @Query(new ZodValidationPipe(listBatchesQuerySchema)) query: unknown,
  ) {
    return this.ingestion.list(
      this.asTenant(user),
      query as Parameters<IngestionService['list']>[1],
    );
  }

  @Get(':id')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  getOne(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ingestion.getOne(this.asTenant(user), id);
  }

  @Sse(':id/events')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  async events(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) _res: Response,
  ): Promise<Observable<MessageEvent>> {
    const tenant = this.asTenant(user);
    const snapshot = await this.ingestion.getOne(tenant, id);

    const initial: BatchProgressEvent = {
      batchId: snapshot.id,
      status: snapshot.status as BatchProgressEvent['status'],
      processedFiles: snapshot.processedFiles,
      totalFiles: snapshot.totalFiles,
      failedFiles: snapshot.failedFiles,
      percent: snapshot.percent,
    };

    const terminal = new Set([
      'COMPLETED',
      'PARTIAL_ERROR',
      'FAILED',
    ]);

    if (terminal.has(initial.status)) {
      return of({
        data: initial,
        type: 'batch-progress',
        id: `${initial.batchId}-${initial.processedFiles}-${initial.status}`,
      } satisfies MessageEvent);
    }

    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    const live$ = fromEventPattern<BatchProgressEvent>(
      (handler) => {
        void this.progress.subscribe(id, handler).then((unsub) => {
          if (cancelled) {
            unsub();
            return;
          }
          unsubscribe = unsub;
        });
      },
      () => {
        cancelled = true;
        unsubscribe?.();
        unsubscribe = undefined;
      },
    );

    return merge(of(initial), live$).pipe(
      map(
        (event): MessageEvent => ({
          data: event,
          type: 'batch-progress',
          id: `${event.batchId}-${event.processedFiles}-${event.status}`,
        }),
      ),
      takeWhile(
        (msg) =>
          !terminal.has(
            (msg.data as BatchProgressEvent).status,
          ),
        true,
      ),
      finalize(() => {
        cancelled = true;
        unsubscribe?.();
        unsubscribe = undefined;
      }),
    );
  }
}
