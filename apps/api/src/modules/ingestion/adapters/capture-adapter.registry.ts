import { Injectable } from '@nestjs/common';

import {
  FocusNfeCaptureAdapter,
  NuvemFiscalCaptureAdapter,
  QiveCaptureAdapter,
  SiegCaptureAdapter,
} from './http-capture.adapters';
import { MockCaptureAdapter } from './mock-capture.adapter';
import type {
  CaptureProvider,
  XmlCaptureAdapter,
} from './xml-capture.adapter';

@Injectable()
export class CaptureAdapterRegistry {
  get(provider: CaptureProvider): XmlCaptureAdapter {
    const mode = (process.env.CAPTURE_ADAPTER_MODE ?? 'mock').toLowerCase();
    if (mode === 'mock' || process.env.NODE_ENV === 'test') {
      return new MockCaptureAdapter(provider);
    }

    switch (provider) {
      case 'SIEG':
        return new SiegCaptureAdapter();
      case 'QIVE':
        return new QiveCaptureAdapter();
      case 'FOCUS_NFE':
        return new FocusNfeCaptureAdapter();
      case 'NUVEM_FISCAL':
        return new NuvemFiscalCaptureAdapter();
      default: {
        const _exhaustive: never = provider;
        throw new Error(`Provedor não suportado: ${_exhaustive}`);
      }
    }
  }
}
