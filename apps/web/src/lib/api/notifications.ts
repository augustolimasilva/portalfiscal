import type { NotificationPreviewRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type {
  NotificationConfirmSendResponse,
  NotificationListResponse,
  NotificationPreviewResponse,
} from './types-fiscal';

export type ListNotificationsParams = {
  page?: number;
  pageSize?: number;
  clientId?: string;
  signal?: AbortSignal;
};

export const notificationsApi = {
  preview(body: NotificationPreviewRequest) {
    return apiRequest<NotificationPreviewResponse>(
      '/api/notifications/preview',
      { method: 'POST', body },
    );
  },

  confirmSend(notificationId: string) {
    return apiRequest<NotificationConfirmSendResponse>(
      `/api/notifications/${notificationId}/confirm-send`,
      { method: 'POST' },
    );
  },

  list(params: ListNotificationsParams = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.clientId) search.set('clientId', params.clientId);
    const qs = search.toString();
    return apiRequest<NotificationListResponse>(
      `/api/notifications${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },
};
