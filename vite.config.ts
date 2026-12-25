import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const uiRoot = fileURLToPath(new URL("./src/ui", import.meta.url));

// Builds the admin UI, one page, into the Worker's assets directory. The page
// and every bundled file land under /admin so Cloudflare Access and the
// Worker's own JWT check cover all of it.
export default defineConfig({
  root: uiRoot,
  build: {
    outDir: fileURLToPath(new URL("./dist/client", import.meta.url)),
    emptyOutDir: true,
    assetsDir: "admin/assets",
    rollupOptions: {
      input: { admin: `${uiRoot}/admin/index.html` },
    },
  },
});
