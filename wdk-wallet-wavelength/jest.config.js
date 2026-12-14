export default {
  testEnvironment: 'node',
  testTimeout: 60000,
  // Every source file counts, including the Bare-only ones no test imports.
  collectCoverageFrom: [
    '*.js',
    'src/**/*.{js,cjs}',
    '!jest.config.js',
    '!src/transports/wasm/.worker-scratch/**'
  ],
  coverageThreshold: {
    global: { statements: 95, branches: 90, functions: 95, lines: 95 }
  }
}
