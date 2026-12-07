import { loadPako } from './pako-loader.js';

/**
 * Minimal structural types for the web-standard APIs used here, so the library does not
 * depend on the DOM lib. Available in Node.js 18+ and all modern browsers.
 * @private
 */
interface ByteReader {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
}
interface DecompressionStreamLike {
    readonly writable: { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> } };
    readonly readable: { getReader(): ByteReader };
}
type DecompressionStreamCtor = new (format: 'gzip') => DecompressionStreamLike;
type TextDecoderCtor = new () => { decode(input?: Uint8Array, options?: { stream?: boolean }): string };

const globals = globalThis as unknown as {
    DecompressionStream?: DecompressionStreamCtor;
    TextDecoder?: TextDecoderCtor;
    atob(data: string): string;
};

/**
 * Decodes base64 into bytes, using the native `Uint8Array.fromBase64` when available.
 * @private
 */
function base64ToBytes(base64: string): Uint8Array {
    const native = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
    if (typeof native === 'function') return native(base64);
    const binary = globals.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

/**
 * Inflates gzip bytes to text with the native DecompressionStream (async, off the critical path).
 * @private
 */
async function nativeGunzip(bytes: Uint8Array, Ctor: DecompressionStreamCtor, Decoder: TextDecoderCtor): Promise<string> {
    const stream = new Ctor('gzip');
    const writer = stream.writable.getWriter();
    // Don't await the write: the readable side must be drained concurrently to avoid backpressure stalls.
    const written = writer.write(bytes).then(() => writer.close());
    // If reading fails first (corrupt input), we never reach `await written`; keep its rejection handled.
    written.catch(() => {});

    const reader = stream.readable.getReader();
    const decoder = new Decoder();
    let text = '';
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
    }
    await written;
    return text + decoder.decode();
}

/**
 * Decodes a base64 gzip payload to text. Prefers the native DecompressionStream and falls back
 * to pako, which is loaded only when needed.
 * @private
 */
export async function gunzipBase64ToText(base64: string): Promise<string> {
    const bytes = base64ToBytes(base64);
    const { DecompressionStream: Ctor, TextDecoder: Decoder } = globals;
    if (typeof Ctor === 'function' && typeof Decoder === 'function') {
        return nativeGunzip(bytes, Ctor, Decoder);
    }
    const pako = await loadPako();
    return pako.ungzip(bytes, { toText: true } as const);
}
