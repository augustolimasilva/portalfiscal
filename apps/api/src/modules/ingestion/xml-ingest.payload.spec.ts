import { describe, expect, it } from 'vitest';

import {
  resolveXmlIngestExtraction,
  xmlIngestQuotaAlreadyReserved,
  XmlIngestPayloadError,
} from './xml-ingest.payload';

describe('xmlIngestQuotaAlreadyReserved (R3-B1)', () => {
  it('true com quotaReserved ou origem de captura', () => {
    expect(xmlIngestQuotaAlreadyReserved({ quotaReserved: true })).toBe(true);
    expect(xmlIngestQuotaAlreadyReserved({ origin: 'SIEG' })).toBe(true);
    expect(xmlIngestQuotaAlreadyReserved({ origin: 'QIVE' })).toBe(true);
    expect(xmlIngestQuotaAlreadyReserved({ source: 'FOCUS_NFE' })).toBe(true);
  });

  it('false para upload do portal', () => {
    expect(xmlIngestQuotaAlreadyReserved({ origin: 'UPLOAD_ZIP' })).toBe(false);
    expect(xmlIngestQuotaAlreadyReserved({ origin: 'UPLOAD_XML' })).toBe(false);
    expect(xmlIngestQuotaAlreadyReserved({})).toBe(false);
  });

  it('PUBLIC_API sem flag não conta como já reservado (ZIP ainda reserva no worker)', () => {
    expect(xmlIngestQuotaAlreadyReserved({ origin: 'PUBLIC_API' })).toBe(false);
  });

  it('PUBLIC_API com quotaReserved=true (XML unitário N1) não reserva de novo', () => {
    expect(
      xmlIngestQuotaAlreadyReserved({
        origin: 'PUBLIC_API',
        quotaReserved: true,
      }),
    ).toBe(true);
  });
});

describe('resolveXmlIngestExtraction (#53)', () => {
  it('container=ZIP extrai ZIP independente do origin', () => {
    expect(
      resolveXmlIngestExtraction({ container: 'ZIP', origin: 'SIEG' }),
    ).toEqual({ container: 'ZIP', originForLog: 'SIEG' });
  });

  it('container=XML extrai XML único independente do origin', () => {
    expect(
      resolveXmlIngestExtraction({ container: 'XML', origin: 'UPLOAD_ZIP' }),
    ).toEqual({ container: 'XML', originForLog: 'UPLOAD_ZIP' });
  });

  it('container presente sem origin não falha', () => {
    expect(resolveXmlIngestExtraction({ container: 'ZIP' })).toEqual({
      container: 'ZIP',
      originForLog: undefined,
    });
  });

  it('job legado UPLOAD_XML sem container → XML', () => {
    expect(resolveXmlIngestExtraction({ source: 'UPLOAD_XML' })).toEqual({
      container: 'XML',
      originForLog: 'UPLOAD_XML',
    });
  });

  it('job legado UPLOAD_ZIP sem container → ZIP', () => {
    expect(resolveXmlIngestExtraction({ source: 'UPLOAD_ZIP' })).toEqual({
      container: 'ZIP',
      originForLog: 'UPLOAD_ZIP',
    });
  });

  it('job legado com source de provedor sem container → ZIP', () => {
    expect(resolveXmlIngestExtraction({ source: 'SIEG' })).toEqual({
      container: 'ZIP',
      originForLog: 'SIEG',
    });
  });

  it('container inválido falha de forma controlada', () => {
    expect(() =>
      resolveXmlIngestExtraction({
        container: 'TAR' as 'ZIP',
        origin: 'SIEG',
      }),
    ).toThrow(XmlIngestPayloadError);
    try {
      resolveXmlIngestExtraction({
        container: 'TAR' as 'ZIP',
      });
    } catch (error) {
      expect(error).toBeInstanceOf(XmlIngestPayloadError);
      expect((error as XmlIngestPayloadError).code).toBe('INVALID_CONTAINER');
    }
  });

  it('origin desconhecido falha de forma controlada', () => {
    expect(() =>
      resolveXmlIngestExtraction({
        container: 'ZIP',
        origin: 'DESCONHECIDO' as 'SIEG',
      }),
    ).toThrow(XmlIngestPayloadError);
    try {
      resolveXmlIngestExtraction({
        container: 'ZIP',
        origin: 'FOO' as 'SIEG',
      });
    } catch (error) {
      expect(error).toBeInstanceOf(XmlIngestPayloadError);
      expect((error as XmlIngestPayloadError).code).toBe('UNKNOWN_ORIGIN');
    }
  });
});
