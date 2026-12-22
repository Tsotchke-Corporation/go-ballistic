import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ulgRoot = path.resolve(__dirname, "vendor/ulg");
const peercomputeRepoRoot = path.resolve(__dirname, "vendor/peercompute");
const peercomputeCorePath = path.resolve(
  peercomputeRepoRoot,
  "peercompute/src/peercompute/core.js",
);
const peercomputeGpuHubPath = path.resolve(
  peercomputeRepoRoot,
  "peercompute/src/peercompute/gpu/GPUHubManager.js",
);

/**
 * Ensures any internal relative PeerCompute imports inside the pinned `vendor/ulg`
 * (ulg2 branch) submodule resolve strictly to the pinned `vendor/peercompute`
 * (main branch) submodule rather than sibling directories outside this repo.
 */
function pinPeerComputeCorePlugin() {
  return {
    name: "pin-peercompute-core",
    enforce: "pre",
    resolveId(source) {
      if (
        source === "@peercompute/core" ||
        source.endsWith("/peercompute/src/peercompute/core.js") ||
        source.endsWith("/peercompute/core.js")
      ) {
        return peercomputeCorePath;
      }
      if (
        source === "@peercompute/gpu-hub" ||
        source.endsWith("/peercompute/gpu/GPUHubManager.js")
      ) {
        return peercomputeGpuHubPath;
      }
      return null;
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  base: "./",
  plugins: [pinPeerComputeCorePlugin(), react()],
  resolve: {
    alias: [
      { find: "@ulg-core", replacement: path.resolve(ulgRoot, "ulg-core") },
      { find: "@ulg-view", replacement: path.resolve(ulgRoot, "ulg-view") },
      { find: "@ulg-gpu-abi", replacement: path.resolve(ulgRoot, "ulg-gpu-abi") },
      { find: "@ulg-src", replacement: path.resolve(ulgRoot, "src") },
      { find: "@peercompute/core", replacement: peercomputeCorePath },
      { find: "@peercompute/gpu-hub", replacement: peercomputeGpuHubPath },
    ],
  },
  worker: {
    format: "es",
  },
  server: {
    host: "0.0.0.0",
    fs: {
      allow: [__dirname, ulgRoot, peercomputeRepoRoot],
    },
  },
  build: {
    outDir: "docs",
    emptyOutDir: true,
    target: "esnext",
    chunkSizeWarningLimit: 1800,
  },
  test: {
    globals: true,
    environment: "happy-dom",
    setupFiles: "./tests/setup.js",
    include: ["tests/**/*.test.{js,jsx,mjs}"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
    },
  },
});
