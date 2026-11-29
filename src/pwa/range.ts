/**
 * Answers HTTP Range requests from a cached response. Safari plays media only
 * when the server (here: the service worker) answers `Range: bytes=…` with
 * `206 Partial Content`.
 */

/** An inclusive byte range inside a body of known size. */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Parses a single-range `Range` header against a body of `size` bytes.
 * Returns the range, `'unsatisfiable'` when it lies outside the body, or
 * `null` when the header is missing, malformed or asks for several ranges;
 * the full body is then served, which HTTP allows.
 */
export function parseRange(
  header: string | null,
  size: number,
): ByteRange | 'unsatisfiable' | null {
  if (header === null) {
    return null;
  }
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!match) {
    return null;
  }
  const [, first = '', last = ''] = match;
  if (first === '' && last === '') {
    return null;
  }
  if (first === '') {
    // Suffix range: the last N bytes.
    const length = Number(last);
    if (length === 0 || size === 0) {
      return 'unsatisfiable';
    }
    return { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(first);
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  if (start >= size || (last !== '' && Number(last) < start)) {
    return 'unsatisfiable';
  }
  return { start, end };
}

/** Headers that describe the encoded body as sent, not the decoded bytes. */
const ENCODED_REPRESENTATION_HEADERS = [
  'Content-Encoding',
  'Content-Length',
  'Content-Digest',
  'Transfer-Encoding',
] as const;

/**
 * Builds the answer to `rangeHeader` from a full cached response: the full
 * response when there is no usable range or the request carries `If-Range`,
 * `206` with the requested bytes, or `416` when the range lies outside the
 * body.
 *
 * `If-Range` is never evaluated: the full response is always a correct
 * answer to it, and it rules out joining bytes of two versions. (Audio
 * elements do not send it on their first requests.)
 */
export async function rangeResponse(
  full: Response,
  rangeHeader: string | null,
  ifRange: string | null = null,
): Promise<Response> {
  if (rangeHeader === null || ifRange !== null) {
    return full;
  }
  // blob() yields the decoded bytes, so headers that describe the encoded
  // representation (compression, its length and digest) no longer apply,
  // nor does an ETag of a compressed response, which names the encoded bytes.
  const body = await full.blob();
  const range = parseRange(rangeHeader, body.size);
  const headers = new Headers(full.headers);
  if (headers.has('Content-Encoding')) {
    headers.delete('ETag');
  }
  for (const name of ENCODED_REPRESENTATION_HEADERS) {
    headers.delete(name);
  }
  headers.set('Accept-Ranges', 'bytes');
  if (range === null) {
    headers.set('Content-Length', String(body.size));
    return new Response(body, { status: 200, statusText: 'OK', headers });
  }
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${body.size}`);
    headers.delete('Content-Length');
    return new Response(null, { status: 416, statusText: 'Range Not Satisfiable', headers });
  }
  const part = body.slice(range.start, range.end + 1);
  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${body.size}`);
  headers.set('Content-Length', String(part.size));
  return new Response(part, { status: 206, statusText: 'Partial Content', headers });
}
