// The in-browser playable copy (dev/standalone-shim.ts): the preview client, with the server code bundled in.
// Usage: npx vite build -c vite.standalone.config.ts   ->  dist/standalone/
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  mode: "preview",
  root: "src/client",
  base: "./",
  build: { outDir: "../../dist/standalone", emptyOutDir: true, target: "es2020" },
  resolve: { alias: { "@devvit/web/client": fileURLToPath(new URL("./dev/devvit-client-stub.ts", import.meta.url)) } },
  define: { "process.env": "{}" },
  plugins: [{ name: "standalone-entry", transformIndexHtml: { order: "pre", handler: (html: string) => html.replace('src="./main.ts"', 'src="../../dev/standalone-entry.ts"') } }],
});
