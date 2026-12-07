/**
 * Standalone UMD bundle for <script> tag users: browser/seaport-data.min.js (global `SeaportData`).
 * Built from the ESM output (run `npm run build:esm` first).
 *
 * - The lazily imported data payload is inlined so the bundle stays a single file.
 * - pako is not bundled: browsers without DecompressionStream can load it via a script tag
 *   (see src/pako-loader.global.ts).
 */
const path = require('path');
const webpack = require('webpack');

module.exports = {
    target: ['web', 'es2020'],
    mode: 'production',
    entry: './esm/index.js',
    output: {
        filename: 'seaport-data.min.js',
        path: path.resolve(__dirname, 'browser'),
        library: { name: 'SeaportData', type: 'umd', umdNamedDefine: true },
        globalObject: 'this'
    },
    module: {
        rules: [
            {
                test: /\.js$/,
                exclude: /node_modules/,
                use: { loader: 'babel-loader', options: { presets: [['@babel/preset-env', { targets: 'defaults' }]] } }
            }
        ]
    },
    plugins: [
        new webpack.NormalModuleReplacementPlugin(/[\\/]pako-loader\.js$/, resource => {
            resource.request = resource.request.replace(/pako-loader\.js$/, 'pako-loader.global.js');
        }),
        new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })
    ],
    performance: { hints: false }
};
