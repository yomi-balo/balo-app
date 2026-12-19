import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  // The project-brief PDF scan runs in a worker thread, which Node loads from a file on disk, so
  // the plain-ESM worker is copied next to the bundled index.js (see pdf-hidden-text.ts).
  onSuccess: 'cp src/services/project-brief/pdf-hidden-text.worker.mjs dist/',
  // Bundle workspace packages that export raw TypeScript (they have no compiled
  // dist). Leaving one external makes Node resolve the specifier to a raw .ts
  // file at runtime → ERR_UNKNOWN_FILE_EXTENSION.
  noExternal: ['@balo/shared', '@balo/db', '@balo/analytics'],
  // Pino transports use require.resolve() + worker threads at runtime —
  // they MUST stay external so Node can find them in node_modules
  external: ['pino', 'pino-pretty', '@axiomhq/pino'],
  // CJS deps (drizzle, postgres) use require() for Node built-ins — shim in ESM
  banner: {
    js: `import { createRequire as __cjsRequire } from 'module'; const require = __cjsRequire(import.meta.url);`,
  },
});
