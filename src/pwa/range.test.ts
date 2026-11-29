import { describe, expect, it } from 'vitest';
import { parseRange, rangeResponse } from './range';

describe('parseRange', () => {
  it('reads a closed range', () => {
    expect(parseRange('bytes=0-1', 100)).toEqual({ start: 0, end: 1 });
    expect(parseRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 });
  });

  it('reads an open range to the end', () => {
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
  });

  it('reads a suffix range', () => {
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 });
  });

  it('clamps an end past the body', () => {
    expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
  });

  it('rejects ranges outside the body', () => {
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=20-10', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-', 0)).toBe('unsatisfiable');
  });

  it('ignores missing, malformed and multiple ranges', () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange('bytes=-', 100)).toBeNull();
    expect(parseRange('items=0-1', 100)).toBeNull();
    expect(parseRange('bytes=0-1,5-6', 100)).toBeNull();
  });
});

function cached(body: string): Response {
  return new Response(body, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
}

describe('rangeResponse', () => {
  it('returns the full response without a Range header', async () => {
    const full = cached('0123456789');
    expect(await rangeResponse(full, null)).toBe(full);
  });

  it('answers a range with 206 and the requested bytes', async () => {
    const response = await rangeResponse(cached('0123456789'), 'bytes=2-5');
    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe('bytes 2-5/10');
    expect(response.headers.get('Content-Length')).toBe('4');
    expect(response.headers.get('Accept-Ranges')).toBe('bytes');
    expect(response.headers.get('Content-Type')).toBe('audio/mpeg');
    expect(await response.text()).toBe('2345');
  });

  it('answers Safari’s first probe of two bytes', async () => {
    const response = await rangeResponse(cached('0123456789'), 'bytes=0-1');
    expect(response.status).toBe(206);
    expect(await response.text()).toBe('01');
  });

  it('answers a range outside the body with 416', async () => {
    const response = await rangeResponse(cached('0123456789'), 'bytes=10-');
    expect(response.status).toBe(416);
    expect(response.headers.get('Content-Range')).toBe('bytes */10');
  });

  it('serves the whole body for a range it does not support', async () => {
    const response = await rangeResponse(cached('0123456789'), 'bytes=0-1,4-5');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Length')).toBe('10');
    expect(await response.text()).toBe('0123456789');
  });
});

/** A cached response whose headers describe a gzip-encoded body. */
const encoded = (): Response =>
  new Response('0123456789', {
    headers: {
      'Content-Type': 'audio/mpeg',
      'Content-Encoding': 'gzip',
      'Content-Length': '999',
      'Content-Digest': 'sha-256=:AAAA:',
    },
  });

describe('rangeResponse of an encoded cached response', () => {
  it('drops the headers of the encoded representation from a 206', async () => {
    const part = await rangeResponse(encoded(), 'bytes=2-4');
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('234');
    expect(part.headers.get('Content-Encoding')).toBeNull();
    expect(part.headers.get('Content-Digest')).toBeNull();
    expect(part.headers.get('Content-Length')).toBe('3');
    expect(part.headers.get('Content-Range')).toBe('bytes 2-4/10');
    expect(part.headers.get('Content-Type')).toBe('audio/mpeg');
  });

  it('drops them from the full answer to an unusable range and from a 416', async () => {
    const whole = await rangeResponse(encoded(), 'bytes=1-2,4-5');
    expect(whole.status).toBe(200);
    expect(whole.headers.get('Content-Encoding')).toBeNull();
    expect(whole.headers.get('Content-Length')).toBe('10');
    const outside = await rangeResponse(encoded(), 'bytes=50-');
    expect(outside.status).toBe(416);
    expect(outside.headers.get('Content-Encoding')).toBeNull();
    expect(outside.headers.get('Content-Length')).toBeNull();
  });
});

/** A cached response with both validators. */
const withValidators = (): Response =>
  new Response('0123456789', {
    headers: { ETag: '"v1"', 'Last-Modified': 'Sun, 29 Nov 2026 10:00:00 GMT' },
  });

describe('rangeResponse with If-Range', () => {
  it('always serves the full cached response, whatever the validator', async () => {
    const answers = await Promise.all(
      ['"v1"', '"v2"', 'W/"v1"', 'Sun, 29 Nov 2026 10:00:00 GMT'].map(async (ifRange) => {
        const response = await rangeResponse(withValidators(), 'bytes=2-4', ifRange);
        return [response.status, await response.text()];
      }),
    );
    expect(answers).toEqual(Array.from({ length: 4 }, () => [200, '0123456789']));
  });
});

describe('rangeResponse and ETag', () => {
  it('drops the ETag of a response that had a Content-Encoding', async () => {
    const response = await rangeResponse(
      new Response('0123456789', { headers: { ETag: '"gz"', 'Content-Encoding': 'gzip' } }),
      'bytes=2-4',
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('ETag')).toBeNull();
  });

  it('keeps the ETag of a response without a Content-Encoding', async () => {
    const response = await rangeResponse(
      new Response('0123456789', { headers: { ETag: '"v1"' } }),
      'bytes=2-4',
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('ETag')).toBe('"v1"');
  });
});
