/**
 * PHASE-0.117 S117-K2 — the runtime reads the registry from `<dist>/contracts/executors` (executorRegistryDir). The Docker image must ship it,
 * or every cell runs with an EMPTY registry (found live: a person with plan R3 and ten modes got 0 executors).
 */
// [2026-10-17 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2 — test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("executor registry ships in the image", () => {
  it("R1 Dockerfile copies contracts/executors to dist/contracts/executors, where executorRegistryDir() looks after tsc", () => {
    const docker = readFileSync(path.join(root, "Dockerfile"), "utf8");
    assert.match(docker, /^COPY --from=build \/app\/contracts\/executors \.\/dist\/contracts\/executors\s*$/m);
    // dist/src/executors/executor-registry.js → ../../contracts/executors = dist/contracts/executors
    assert.equal(path.posix.join("dist", "src", "executors", "..", "..", "contracts", "executors"), "dist/contracts/executors");
  });

  it("R2 .dockerignore does not exclude it", () => {
    const ignore = readFileSync(path.join(root, ".dockerignore"), "utf8").split(/\r?\n/).map((l) => l.trim());
    assert.ok(!ignore.some((l) => l === "contracts" || l === "contracts/" || l === "contracts/executors" || l === "contracts/executors/" || l === "contracts/**"));
  });
});
