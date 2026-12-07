/**
 * Loads pako on demand. Only used where the native DecompressionStream is unavailable.
 * The browser UMD build replaces this module with ./pako-loader.global (see webpack.browser.cjs).
 * @private
 */
export async function loadPako(): Promise<{ ungzip(data: Uint8Array, options: { toText: true }): string }> {
    return import('pako');
}
