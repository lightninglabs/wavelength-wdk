'use strict'

const fs = require('bare-fs')
const path = require('bare-path')
// Static so the worker bundle carries it; this file runs as .worker-scratch/<id>/boot.cjs.
// @ts-expect-error -- resolves from the scratch copy, not from here
const createBareRequire = require('../../bare-require.cjs')
const nodeRuntimeImports = require('bare-node-runtime/imports')

const { fsShimPath, sourcePath } = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'boot-config.json'), 'utf8')
)

const customImports = {
  ...nodeRuntimeImports,
  fs: { ...nodeRuntimeImports.fs, bare: fsShimPath },
  'node:fs': { ...nodeRuntimeImports['node:fs'], bare: fsShimPath }
}
globalThis.require = createBareRequire(/** @type {any} */ (module).url, customImports)
require('bare-node-runtime/global')

/** @type {any} */
const bareFs = globalThis.require('node:fs')
const source = bareFs.readFileSync(sourcePath, 'utf8')
;(0, eval)(source) // eslint-disable-line no-eval
