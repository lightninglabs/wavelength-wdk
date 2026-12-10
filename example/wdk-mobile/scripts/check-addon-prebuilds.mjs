import fs from 'fs'
import { createRequire } from 'module'
import path from 'path'

const require = createRequire(import.meta.url)

// The Wavelength addon's prebuilds aren't committed. `expo prebuild` quietly
// leaves out an addon with none and links stale ones; either way the iOS app
// fails only once the wallet starts. build.sh records the framework it built
// against only after every host succeeds, so a missing or mismatched record
// covers no build, a partial build, and a build for another daemon release. Warn rather than fail, since the build needs macOS and this also
// runs on Linux CI.
const addon = path.dirname(require.resolve('@lightninglabs/wavelength-bare-addon/package'))
const builtAgainst = readStamp(path.join(addon, 'build', 'framework.sha256'))
const staged = readStamp(path.join(addon, 'Wavewalletdk.xcframework', '.wavelength-sha256'))
const rebuild = 'On macOS, run `npm run build:native -w @lightninglabs/wavelength-bare-addon`, then `npx expo prebuild --clean -p ios` in example/wdk-mobile.'

if (!builtAgainst) {
  console.warn(`wdk-mobile: @lightninglabs/wavelength-bare-addon has no complete prebuilds, so iOS builds will not include it. ${rebuild}`)
} else if (staged && staged !== builtAgainst) {
  console.warn(`wdk-mobile: @lightninglabs/wavelength-bare-addon's prebuilds were built against a different daemon framework than the one staged. ${rebuild}`)
}

function readStamp (file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
}
