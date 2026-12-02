import { describe, expect, it } from 'vitest';
import { fetchAccepted, fromKeptOr, isSvgRoot, keptText, svgSize, warmUp } from './late-svg';

describe('svgSize', () => {
  it('takes the width and height of the root', () => {
    expect(svgSize('2560', '1440px', '0 0 10 10')).toEqual({ width: 2560, height: 1440 });
  });

  it('falls back to the viewBox, with spaces or commas', () => {
    expect(svgSize(null, null, '0 0 2560 1440')).toEqual({ width: 2560, height: 1440 });
    expect(svgSize('', null, ' 0,0, 300,200 ')).toEqual({ width: 300, height: 200 });
  });

  it('has no size without either', () => {
    expect(svgSize(null, null, null)).toBeUndefined();
    expect(svgSize('0', '10', '0 0 0 10')).toBeUndefined();
    expect(svgSize(null, null, '0 0 10')).toBeUndefined();
  });
});

const PICTURE_URL = 'https://example.test/assets/light-evening.svg';
const PICTURE = '<svg viewBox="0 0 1 1"/>';
const ERROR_PAGE = '<!doctype html><h1>Not here</h1>';

/** Accepts only the picture (the browser parses SVG; here a plain comparison stands in). */
const accept = (text: string): string | undefined => (text === PICTURE ? text : undefined);
const isPicture = (text: string): boolean => accept(text) !== undefined;

/**
 * A network that answers by cache mode: `cached` for a request the HTTP
 * cache may answer, `fresh` for one past it (a function that throws: the
 * network cannot be reached). Notes every request's cache mode.
 */
function network(cached: () => Response, fresh: () => Response) {
  const modes: (RequestCache | undefined)[] = [];
  const fetcher: typeof fetch = async (_input, init) => {
    modes.push(init?.cache);
    return init?.cache === 'reload' ? fresh() : cached();
  };
  return { fetcher, modes };
}

const offline = (): never => {
  throw new TypeError('offline');
};

const answer =
  (body: string, status = 200) =>
  (): Response =>
    new Response(body, { status });

describe('fetchAccepted', () => {
  const signal = new AbortController().signal;

  it("takes the answer as the page asks for it (the browser's copy, offline too)", async () => {
    const { fetcher, modes } = network(answer(PICTURE), offline);
    expect(await fetchAccepted(PICTURE_URL, signal, accept, fetcher)).toBe(PICTURE);
    expect(modes).toEqual([undefined]);
  });

  it('asks once more past the HTTP cache when the answer is no picture', async () => {
    const { fetcher, modes } = network(answer(ERROR_PAGE), answer(PICTURE));
    expect(await fetchAccepted(PICTURE_URL, signal, accept, fetcher)).toBe(PICTURE);
    expect(modes).toEqual([undefined, 'reload']);
  });

  it('asks once more past the HTTP cache when the answer is not 2xx', async () => {
    const { fetcher, modes } = network(answer('gone', 404), answer(PICTURE));
    expect(await fetchAccepted(PICTURE_URL, signal, accept, fetcher)).toBe(PICTURE);
    expect(modes).toEqual([undefined, 'reload']);
  });

  it('never asks past the HTTP cache after a network error', async () => {
    const { fetcher, modes } = network(offline, answer(PICTURE));
    await expect(fetchAccepted(PICTURE_URL, signal, accept, fetcher)).rejects.toThrow('offline');
    expect(modes).toEqual([undefined]);
  });

  it('rejects when the second answer is no picture either, or not 2xx', async () => {
    const page = network(answer(ERROR_PAGE), answer(ERROR_PAGE));
    await expect(fetchAccepted(PICTURE_URL, signal, accept, page.fetcher)).rejects.toThrow(
      'not an SVG picture',
    );
    const gone = network(answer(ERROR_PAGE), answer('gone', 404));
    await expect(fetchAccepted(PICTURE_URL, signal, accept, gone.fetcher)).rejects.toThrow(
      'status 404',
    );
  });
});

describe('isSvgRoot', () => {
  it('takes svg in the SVG namespace only', () => {
    expect(isSvgRoot({ localName: 'svg', namespaceURI: 'http://www.w3.org/2000/svg' })).toBe(true);
    expect(isSvgRoot({ localName: 'svg', namespaceURI: null })).toBe(false);
    expect(isSvgRoot({ localName: 'svg', namespaceURI: 'http://www.w3.org/1999/xhtml' })).toBe(
      false,
    );
    expect(isSvgRoot({ localName: 'html', namespaceURI: 'http://www.w3.org/2000/svg' })).toBe(
      false,
    );
  });
});

describe('warmUp', () => {
  // Each test asks for its own URL: a page asks for each only once.
  it('asks once, as the page would, when the answer is 2xx', async () => {
    const { fetcher, modes } = network(answer(PICTURE), answer(PICTURE));
    await warmUp(`${PICTURE_URL}?ok`, isPicture, fetcher);
    expect(modes).toEqual([undefined]);
  });

  it('asks once more past the HTTP cache when the answer is not 2xx (a kept 404)', async () => {
    const { fetcher, modes } = network(answer('gone', 404), answer(PICTURE));
    await warmUp(`${PICTURE_URL}?kept-404`, isPicture, fetcher);
    expect(modes).toEqual([undefined, 'reload']);
  });

  it('never asks past the HTTP cache after a network error', async () => {
    const { fetcher, modes } = network(offline, answer(PICTURE));
    await warmUp(`${PICTURE_URL}?offline`, isPicture, fetcher);
    expect(modes).toEqual([undefined]);
  });

  it('gives a later caller the same request, settling with its real result', async () => {
    const url = `${PICTURE_URL}?shared`;
    let answerNow: ((response: Response) => void) | undefined;
    let asked = 0;
    const fetcher: typeof fetch = async () => {
      asked += 1;
      return new Promise<Response>((resolve) => {
        answerNow = resolve;
      });
    };
    const first = warmUp(url, isPicture, fetcher);
    // A restarted room asks while the first request is still on its way.
    const second = warmUp(url, isPicture, fetcher);
    let settled = false;
    void second.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    answerNow?.(new Response(PICTURE));
    const results = await Promise.all([first, second]);
    expect(results).toEqual([
      { kept: true, requests: 1 },
      { kept: true, requests: 1 },
    ]);
    expect(asked).toBe(1);
  });

  it('tells a later caller whether the text is still kept, with the first request count', async () => {
    const url = `${PICTURE_URL}?kept-then-forgotten`;
    const first = await warmUp(
      url,
      isPicture,
      network(answer(ERROR_PAGE), answer(PICTURE)).fetcher,
    );
    expect(first).toEqual({ kept: true, requests: 2 });
    // A decode of the kept text fails, and the text is forgotten.
    await fromKeptOr(
      url,
      new AbortController().signal,
      async () => Promise.reject(new Error('does not decode')),
      async () => 'from the network',
    );
    const later = await warmUp(url, isPicture, network(answer(PICTURE), answer(PICTURE)).fetcher);
    expect(later).toEqual({ kept: false, requests: 2 });
  });

  it('reports how many requests it took', async () => {
    const url = `${PICTURE_URL}?counted`;
    const result = await warmUp(
      url,
      isPicture,
      network(answer(ERROR_PAGE), answer(PICTURE)).fetcher,
    );
    expect(result).toEqual({ kept: true, requests: 2 });
  });

  it('asks for a picture only once per page', async () => {
    const { fetcher, modes } = network(answer(PICTURE), answer(PICTURE));
    await warmUp(`${PICTURE_URL}?once`, isPicture, fetcher);
    await warmUp(`${PICTURE_URL}?once`, isPicture, fetcher);
    expect(modes).toEqual([undefined]);
  });
});

describe('warmUp keeping the picture', () => {
  it('keeps a 2xx answer it accepts, in page memory', async () => {
    const url = `${PICTURE_URL}?keep`;
    const { fetcher } = network(answer(PICTURE), answer(PICTURE));
    await warmUp(url, isPicture, fetcher);
    expect(keptText(url)).toBe(PICTURE);
  });

  it('keeps the answer of its second request after a kept 404', async () => {
    const url = `${PICTURE_URL}?keep-after-404`;
    const { fetcher } = network(answer('gone', 404), answer(PICTURE));
    await warmUp(url, isPicture, fetcher);
    expect(keptText(url)).toBe(PICTURE);
  });

  it('asks once more past the HTTP cache when a 2xx answer is no picture, and keeps that one', async () => {
    const url = `${PICTURE_URL}?keep-after-page`;
    const { fetcher, modes } = network(answer(ERROR_PAGE), answer(PICTURE));
    await warmUp(url, isPicture, fetcher);
    expect(modes).toEqual([undefined, 'reload']);
    expect(keptText(url)).toBe(PICTURE);
  });

  it('keeps nothing it does not accept, nor anything not 2xx', async () => {
    const page = `${PICTURE_URL}?keep-page`;
    await warmUp(page, isPicture, network(answer(ERROR_PAGE), answer(ERROR_PAGE)).fetcher);
    expect(keptText(page)).toBeUndefined();
    const gone = `${PICTURE_URL}?keep-gone`;
    await warmUp(gone, isPicture, network(answer(PICTURE, 404), answer(PICTURE, 404)).fetcher);
    expect(keptText(gone)).toBeUndefined();
  });
});

describe('fromKeptOr', () => {
  it('uses the kept text, and asks the network for nothing', async () => {
    const url = `${PICTURE_URL}?from-kept`;
    await warmUp(url, isPicture, network(answer(PICTURE), answer(PICTURE)).fetcher);
    const asked: string[] = [];
    const picture = await fromKeptOr(
      url,
      new AbortController().signal,
      async (text) => `decoded ${text}`,
      async () => {
        asked.push(url);
        return 'from the network';
      },
    );
    expect(picture).toBe(`decoded ${PICTURE}`);
    expect(asked).toEqual([]);
  });

  it('asks the network when the kept text does not decode, and forgets it', async () => {
    const url = `${PICTURE_URL}?bad-kept`;
    await warmUp(url, isPicture, network(answer(PICTURE), answer(PICTURE)).fetcher);
    const picture = await fromKeptOr(
      url,
      new AbortController().signal,
      async () => Promise.reject(new Error('does not decode')),
      async () => 'from the network',
    );
    expect(picture).toBe('from the network');
    expect(keptText(url)).toBeUndefined();
  });

  it('keeps the text when the load runs out of time, and passes the abort on', async () => {
    const url = `${PICTURE_URL}?kept-timeout`;
    await warmUp(url, isPicture, network(answer(PICTURE), answer(PICTURE)).fetcher);
    const controller = new AbortController();
    const asked: string[] = [];
    await expect(
      fromKeptOr(
        url,
        controller.signal,
        async () => {
          controller.abort();
          return Promise.reject(new Error('out of time'));
        },
        async () => {
          asked.push(url);
          return 'from the network';
        },
      ),
    ).rejects.toThrow('out of time');
    expect(asked).toEqual([]);
    expect(keptText(url)).toBe(PICTURE);
  });

  it('asks the network when nothing is kept', async () => {
    const picture = await fromKeptOr(
      `${PICTURE_URL}?nothing-kept`,
      new AbortController().signal,
      async () => 'from the kept text',
      async () => 'from the network',
    );
    expect(picture).toBe('from the network');
  });
});
