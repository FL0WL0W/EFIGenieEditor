const path = require('path')
const HtmlWebpackPlugin = require('html-webpack-plugin')
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const TerserPlugin = require('terser-webpack-plugin');
const CompressionPlugin = require('compression-webpack-plugin');
const zopfli = require('@gfx/zopfli');
const { DefinePlugin } = require('webpack');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const WebAssemblyPlugin = require('./build/WebAssemblyPlugin.cjs');

module.exports = async (env, argv) => {
    const webAssembly = await WebAssemblyPlugin.prepare(__dirname);
    if (argv.mode === 'production') {
        // Remove obsolete compressed assets left by earlier editor builds.
        await Promise.all([
            fs.promises.rm(path.join(__dirname, 'distGZ/kernels'), { recursive: true, force: true }),
            fs.promises.rm(path.join(__dirname, 'distGZ/wasm/ecu-service.mjs.gz'), { force: true }),
            fs.promises.rm(path.join(__dirname, 'distGZ/wasm/ecu-service.wasm.gz'), { force: true }),
        ]);
    }
    return {
    optimization: {
        minimize: argv.mode === 'production',
        minimizer: [
            new TerserPlugin({
                parallel: true,
                terserOptions: {
                    keep_classnames: true, // This preserves class names
                }
            }),
        ],
    },
    entry: path.resolve(__dirname, 'src/index.js'),
    output: {
        path: path.resolve(__dirname, 'dist'),
        filename: 'main.js',
        clean: true,
    },
    devtool: 'source-map',
    watchOptions: {
        // Avoid native watcher limits on development machines.
        poll: 1000,
        ignored: /node_modules/,
    },
    performance: {
        hints: false,
        maxEntrypointSize: 10000000,
        maxAssetSize: 10000000
    },
    devServer: {
        static: {
            directory: path.resolve(__dirname, "dist"),
            // Webpack watches sources and serves rebuilt assets from memory.
            watch: false,
        },
        proxy: [
            {
                context: ['/EFIGenieCommunication'],
                target: 'ws://192.168.4.1',
                ws: true, // Enable WebSocket support
                changeOrigin: true
            },
            {
                context: ['/upload'],
                target: 'http://192.168.4.1',
            },
            {
                context: ['/config.bin'],
                target: 'http://192.168.4.1',
            },
            {
                context: ['/config.json'],
                target: 'http://192.168.4.1',
            },
            {
                context: ['/command/reset'],
                target: 'http://192.168.4.1',
            },
        ],
        port: 3000,
        open: true,
        hot: true,
        compress: true
    },
    module: {
        rules: [
            {
                test: /config.json$/,
                type: 'asset/resource',
                generator: {
                    filename: '[name][ext]'
                }
            },
            {
                test: /\.css$/,
                use:[MiniCssExtractPlugin.loader, 'css-loader']
            },
            {
                test: /\.svg$/,
                use: [
                    {
                        loader: 'svg-url-loader',
                        options: {
                            limit: 8192,
                            name: '[name].[ext]',
                            noquotes: true
                        }
                    },
                    {
                        loader: 'svgo-loader',
                        options: {
                            plugins: [
                                'preset-default',
                                'mergePaths',
                                'removeViewBox',
                                'minifyStyles',
                                'cleanupAttrs', 
                                'removeDoctype', 
                                'removeXMLProcInst', 
                                'removeComments', 
                                'removeMetadata', 
                                'removeTitle', 
                                'removeDesc',  
                                'removeEditorsNSData', 
                                'removeEmptyAttrs', 
                                'removeHiddenElems', 
                                'removeEmptyText', 
                                'removeEmptyContainers', 
                                'convertStyleToAttrs', 
                                'convertColors', 
                                'removeNonInheritableGroupAttrs', 
                                'cleanupNumericValues', 
                                'cleanupListOfValues', 
                                'moveElemsAttrsToGroup', 
                                'collapseGroups',
                                'removeUselessDefs',
                                'convertPathData',
                                'convertTransform',
                                'removeUnknownsAndDefaults',
                                'removeUselessStrokeAndFill',
                                'removeUnusedNS',
                                'moveGroupAttrsToElems',
                                'convertShapeToPath',
                                {
                                    name: 'removeAttrs',
                                    params: {
                                        attrs: "(id)"
                                    }
                                }
                            ],
                            "multipass": true
                        }
                    }
                ]
            }
        ]
    },
    plugins: [
        new DefinePlugin({
            FIRMWARE_FLASHER_URL: JSON.stringify(process.env.GITHUB_ACTIONS === 'true'
                ? 'https://fl0wl0w.github.io/ECU-Flasher-GUI/'
                : 'http://192.168.80.1/'),
            WASM_ASSET_VERSION: DefinePlugin.runtimeValue(() => {
                const hash = createHash('sha256');
                for (const name of ['embedded-io.mjs', 'embedded-io.wasm'])
                    hash.update(fs.readFileSync(path.join(webAssembly.output, name)));
                return JSON.stringify(hash.digest('hex').slice(0, 16));
            }, true)
        }),
        webAssembly,
        new MiniCssExtractPlugin({
            filename: 'app.css',
        }),
        new HtmlWebpackPlugin({
            title: 'EFIGenie Editor',
            filename: 'index.html',
            template: 'src/template.html',
        }),
        ...(argv.mode === 'production' ? [
            new CompressionPlugin({
                filename: '../distGZ/[path][base].gz',
                algorithm(input, options, callback) {
                    return zopfli.gzip(input, options, callback);
                },
                compressionOptions: {
                    numiterations: 15,
                },
                test: /\.(m?js|wasm|bin|json|css|html|svg)$/,
                threshold: 0,
                minRatio: 0.8,
            }),
        ] : [])
    ]
}}
