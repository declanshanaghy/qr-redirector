import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const uiRoot = fileURLToPath(new URL("./src/ui", import.meta.url));

// Multi-page build of the admin UI into the Worker's assets directory. Every
// page and every bundled file lands under /admin so Cloudflare Access and the
// Worker's own JWT check cover all of it.
export default defineConfig({
  root: uiRoot,
  build: {
    outDir: fileURLToPath(new URL("./dist/client", import.meta.url)),
    emptyOutDir: true,
    assetsDir: "admin/assets",
    rollupOptions: {
      input: {
        designer: `${uiRoot}/admin/index.html`,
        stats: `${uiRoot}/admin/stats/index.html`,
      },
    },
  },
});
