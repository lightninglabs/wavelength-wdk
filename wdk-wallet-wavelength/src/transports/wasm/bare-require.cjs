'use strict'

const fs = require('bare-fs')
const Module = require('bare-module')

// A worker's own protocol serves only its bundle, and these requires reach
// files on disk that no bundle holds.
/** @type {any} */
const fileMethods = {
  resolve (url) {
    if (url.protocol !== 'file:') return url

    try {
      const real = fs.realpathSync(toPath(url))
      return new URL('file://' + encodeURI(real) + url.search + url.hash)
    } catch {
      return url
    }
  },
  exists (url) {
    if (url.protocol !== 'file:') return false

    try {
      return fs.statSync(toPath(url)).isFile()
    } catch {
      return false
    }
  },
  read (url) {
    if (url.protocol !== 'file:') return null

    try {
      return fs.readFileSync(toPath(url))
    } catch {
      return null
    }
  }
}

const fileProtocol = new Module.Protocol(fileMethods)

/**
 * A require() for `parentURL` that reads from disk and resolves through
 * `imports`. bare-module 7 applies `imports` only to what the modules it loads
 * import, not to calls on the returned require(), so the map is also passed as
 * the parent's preresolved imports.
 *
 * @param {string | URL} parentURL
 * @param {any} imports - An import map, as bare-node-runtime/imports.
 */
module.exports = function createBareRequire (parentURL, imports) {
  const href = String(parentURL)

  return Module.createRequire(href, {
    protocol: fileProtocol,
    imports,
    resolutions: { [href]: imports }
  })
}

/** @param {URL} url */
function toPath (url) {
  return decodeURIComponent(url.pathname)
}
