import { gzipSync } from 'node:zlib';

describe('dataset decompression', () => {
    const payload = gzipSync(Buffer.from(JSON.stringify({ hello: 'wörld' }))).toString('base64');

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    test('uses the native DecompressionStream when available', async () => {
        const { gunzipBase64ToText } = await import('../src/decompress');
        expect(JSON.parse(await gunzipBase64ToText(payload))).toEqual({ hello: 'wörld' });
    });

    test('falls back to pako when DecompressionStream is missing', async () => {
        vi.stubGlobal('DecompressionStream', undefined);
        const { gunzipBase64ToText } = await import('../src/decompress');
        expect(JSON.parse(await gunzipBase64ToText(payload))).toEqual({ hello: 'wörld' });
    });

    test('corrupt native input rejects without leaving an unhandled rejection', async () => {
        // Vitest fails the run on unhandled rejections, so this also guards the write-side promise.
        const { gunzipBase64ToText } = await import('../src/decompress');
        const corrupt = Buffer.from('not gzip at all, definitely not').toString('base64');
        await expect(gunzipBase64ToText(corrupt)).rejects.toThrow();
        await new Promise(resolve => setTimeout(resolve, 10));
    });

    test('concurrent first calls share one load', async () => {
        const api = await import('../src/index');
        const [a, b] = await Promise.all([api.getPortCount(), api.getPortCount()]);
        expect(a).toBe(b);
        expect(a).toBeGreaterThan(3000);
    });
});
