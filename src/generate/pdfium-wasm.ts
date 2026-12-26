import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

/**
 * PDFium's WebAssembly. The build replaces this module: `dist/` has no `node_modules`, so the
 * file is copied beside the chunk and read from there (see `extension.config.js`).
 */
export const readPdfiumWasm = () => readFile(createRequire(import.meta.url).resolve('@hyzyla/pdfium/pdfium.wasm'));
