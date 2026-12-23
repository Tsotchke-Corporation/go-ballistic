import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

const checks = [
  {
    name: "ulg",
    dir: path.join(repoRoot, "vendor/ulg"),
    expectedBranch: "ulg2",
    requiredFiles: [
      "ulg-core/pkg/operators.js",
      "ulg-core/pkg/opfsMaterialBank.js",
      "ulg-core/pkg/materials.ulgmb01",
      "ulg-core/runtime/dbspLawDag.js",
      "ulg-core/runtime/gpuHandles.js",
      "ulg-core/operators/mpmFullSf64Gpu.js",
      "ulg-view/renderContract.js",
      "src/runtime/astrophysics/surfaceCraterTileStore.js",
      "src/runtime/simulationModuleRegistry.js",
    ],
  },
  {
    name: "peercompute",
    dir: path.join(repoRoot, "vendor/peercompute"),
    expectedBranch: "main",
    requiredFiles: [
      "peercompute/src/peercompute/core.js",
      "peercompute/src/peercompute/nodeKernel/NodeKernel.js",
      "peercompute/src/peercompute/stateManager/StateManager.js",
      "peercompute/src/peercompute/stateManager/SpatialTileLeaseBroker.js",
      "peercompute/src/peercompute/gpu/GPUHubManager.js",
    ],
  },
];

let ok = true;
for (const check of checks) {
  if (!fs.existsSync(check.dir)) {
    console.error(`[FAIL] Missing submodule directory: ${check.dir}`);
    ok = false;
    continue;
  }
  const branch = git(check.dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const commit = git(check.dir, ["rev-parse", "--short", "HEAD"]);
  const gitmodules = fs.readFileSync(path.join(repoRoot, ".gitmodules"), "utf8");
  const expectedConfig = `branch = ${check.expectedBranch}`;
  if (!gitmodules.includes(expectedConfig)) {
    console.error(`[FAIL] .gitmodules does not declare '${expectedConfig}' for ${check.name}`);
    ok = false;
  }
  if (branch !== check.expectedBranch && branch !== "HEAD") {
    console.error(`[FAIL] ${check.name} is on branch '${branch}', expected '${check.expectedBranch}'`);
    ok = false;
  }
  for (const rel of check.requiredFiles) {
    const abs = path.join(check.dir, rel);
    if (!fs.existsSync(abs)) {
      console.error(`[FAIL] ${check.name} missing required file: ${rel}`);
      ok = false;
    }
  }
  console.log(`[OK] ${check.name}: branch=${branch} commit=${commit} (configured=${check.expectedBranch})`);
}

if (!ok) {
  process.exit(1);
}
