import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

// Client build. `--mode preview` swaps the Devvit client for a local stub (dev/preview.ts only).
export default defineConfig(({ mode }) => ({
  root: "src/client",
  base: "./",
  build: { outDir: mode === "preview" ? "../../dist/preview" : "../../dist/client", emptyOutDir: true, target: "es2020" },
  resolve: mode === "preview"
    ? { alias: { "@devvit/web/client": fileURLToPath(new URL("./dev/devvit-client-stub.ts", import.meta.url)) } }
    : { conditions: ["browser"] },
}));
