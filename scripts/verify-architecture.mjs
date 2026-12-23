// Keep source inspection and runtime exercise independently mandatory.
// ICC distinguishes a static match from a behavioral test receipt.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const report = JSON.parse(execFileSync(process.env.ICC_BIN || "icc", [
  "architecture-verify", "--repo", "go-ballistic",
  "--model", ".icc/architecture-source.yaml", "--format", "json",
], { encoding: "utf8" }));
assert.equal(report.overall_ok, true);
assert.equal(report.drift_count, 0);
assert.equal(report.summary.FAIL, 0);
assert.equal(report.summary.UNCHECKABLE, 0);
for (const id of [
  "orbital-integrator", "shared-flight-law", "tank-motion", "continuum-shock",
  "validated-particle-stream", "authenticated-materials", "arena-to-network",
]) {
  const check = report.invariants.find((row) => row.id === id);
  assert.ok(check && ["EVIDENCE-PRESENT", "PASS"].includes(check.status), id);
  console.log(id, check.status);
}
