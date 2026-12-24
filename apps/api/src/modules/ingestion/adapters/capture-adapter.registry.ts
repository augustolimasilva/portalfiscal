import { Injectable } from '@nestjs/common';

import { createLiveCaptureAdapter } from './http-capture.adapters';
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
    return createLiveCaptureAdapter(provider);
  }
}
