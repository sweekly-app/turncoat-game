import { defineConfig } from "vite";
import { builtinModules } from "node:module";

// Server build: one self-contained CommonJS file, Node built-ins only (devvit.json server.entry).
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: "src/server/index.ts",
    outDir: "dist/server",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: {
      external: [...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
      output: { format: "cjs", entryFileNames: "index.cjs", codeSplitting: false },
    },
  },
});
