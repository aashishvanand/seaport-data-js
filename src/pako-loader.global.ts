/**
 * Browser UMD build variant of ./pako-loader: uses a global `pako` (from a script tag) instead
 * of bundling it, because every browser that can run the bundle without it has DecompressionStream.
 * @private
 */
export async function loadPako(): Promise<{ ungzip(data: Uint8Array, options: { toText: true }): string }> {
    const pako = (globalThis as { pako?: { ungzip(data: Uint8Array, options: { toText: true }): string } }).pako;
    if (!pako || typeof pako.ungzip !== 'function') {
        throw new Error(
            'seaport-data-js: this browser lacks DecompressionStream. ' +
            'Load pako (https://www.npmjs.com/package/pako) with a <script> tag before seaport-data.min.js.'
        );
    }
    return pako;
}
