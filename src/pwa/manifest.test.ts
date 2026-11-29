import { describe, expect, it } from 'vitest';
import { buildManifest } from './manifest';

const manifest = buildManifest({
  icon192: 'assets/icon-192-a.png',
  icon512: 'assets/icon-512-b.png',
  maskable512: 'assets/icon-maskable-512-c.png',
});

describe('buildManifest', () => {
  it('uses relative URLs so the app works at / and under a sub-path', () => {
    expect([manifest['start_url'], manifest['scope']]).toEqual(['./', './']);
  });

  it('has no id, so the app id is the deploy root and not the origin root', () => {
    // A relative id resolves against the origin of start_url: `./` would
    // make every deploy on an origin the same app.
    expect(manifest).not.toHaveProperty('id');
  });

  it('starts full screen and falls back to standalone', () => {
    expect(manifest['display']).toBe('fullscreen');
    expect(manifest['display_override']).toEqual(['fullscreen', 'standalone']);
    expect(manifest['orientation']).toBe('any');
    expect(manifest['lang']).toBe('pl');
  });

  it('lists the 192 and 512 icons and the maskable icon', () => {
    expect(manifest['icons']).toEqual([
      { src: 'assets/icon-192-a.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'assets/icon-512-b.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: 'assets/icon-maskable-512-c.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ]);
  });
});
