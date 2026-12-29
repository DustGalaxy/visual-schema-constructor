/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'No circular dependencies allowed anywhere in src/',
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: 'domain-must-be-pure',
      severity: 'error',
      comment: 'src/domain must remain pure and cannot import engine, state, components, or wasm',
      from: { path: '^src/domain' },
      to: { path: '^src/(engine|state|components|wasm)' },
    },
    {
      name: 'components-must-not-import-engine-state-or-wasm',
      severity: 'error',
      comment: 'Presentational components receive props/callbacks and cannot import wasm, engine, or state',
      from: { path: '^src/components' },
      to: { path: '^src/(wasm|engine|state)' },
    },
    {
      name: 'state-must-use-engine-not-wasm-or-components',
      severity: 'error',
      comment: 'src/state must call engine (not wasm directly) and cannot import UI components',
      from: { path: '^src/state' },
      to: { path: '^src/(wasm|components)' },
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    exclude: {
      path: '^src/wasm/pkg',
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.json',
    },
  },
};
