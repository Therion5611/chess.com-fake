/**
 * Copies the Stockfish lite-single WASM engine assets into public/stockfish/
 * and writes manifest.json so the worker URL never drifts across upgrades.
 *
 * Stockfish chess engine is licensed under GPL-3.0:
 * https://github.com/official-stockfish/Stockfish
 * https://github.com/nmrugg/stockfish.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const frontendRoot = path.resolve(__dirname, '..');
const targetDir = path.join(frontendRoot, 'public', 'stockfish');

const stockfishPkg = require('stockfish/package.json');
const stockfish = require('stockfish');

if (typeof stockfish.findEngine !== 'function') {
  throw new Error('Installed stockfish package does not expose findEngine().');
}

const jsSourcePath = stockfish.findEngine('lite-single');
if (!fs.existsSync(jsSourcePath)) {
  throw new Error(`Stockfish lite-single JS not found at: ${jsSourcePath}`);
}

const wasmSourcePath = jsSourcePath.replace(/\.js$/i, '.wasm');
if (!fs.existsSync(wasmSourcePath)) {
  throw new Error(`Stockfish lite-single WASM not found at: ${wasmSourcePath}`);
}

const scriptFilename = path.basename(jsSourcePath);
const wasmFilename = path.basename(wasmSourcePath);

fs.rmSync(targetDir, { recursive: true, force: true });
fs.mkdirSync(targetDir, { recursive: true });

fs.copyFileSync(jsSourcePath, path.join(targetDir, scriptFilename));
fs.copyFileSync(wasmSourcePath, path.join(targetDir, wasmFilename));

const stockfishPkgDir = path.dirname(require.resolve('stockfish/package.json'));
const licenseSourcePath = path.join(stockfishPkgDir, 'Copying.txt');
if (fs.existsSync(licenseSourcePath)) {
  fs.copyFileSync(licenseSourcePath, path.join(targetDir, 'Copying.txt'));
}

const manifest = {
  version: stockfishPkg.version,
  script: scriptFilename,
  wasm: wasmFilename,
};

fs.writeFileSync(
  path.join(targetDir, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8',
);

console.log(
  `[copy-stockfish] Copied stockfish v${manifest.version}: ${scriptFilename} + ${wasmFilename}`,
);
