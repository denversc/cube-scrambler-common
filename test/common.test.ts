import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { type AlgorithmGroupKey, loadAlgorithms } from "../src/algorithms_loader";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const ALGORITHMS_DIR = path.join(REPO_ROOT, "assets/algorithms");
const ALGORITHMS_TOML = path.join(ALGORITHMS_DIR, "algorithms.toml");

const GROUP_KEYS: readonly AlgorithmGroupKey[] = [
  "oll-edges",
  "oll-corners",
  "pll-corners",
  "pll-edges",
];

test("loadAlgorithms loads all groups and existing SVGs", async () => {
  const groups = await loadAlgorithms(ALGORITHMS_TOML);

  const svgChecks = GROUP_KEYS.flatMap(key => {
    const entries = groups[key];
    expect(entries.length).toBeGreaterThan(0);

    return entries.map(async entry => {
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.chunks.length).toBeGreaterThan(0);
      const svgFile = Bun.file(path.join(ALGORITHMS_DIR, `${entry.svg}.svg`));
      expect(await svgFile.exists()).toBe(true);
    });
  });
  await Promise.all(svgChecks);
});

test("codegen_algorithms generates and checks Android outputs", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cube-common-algs-"));
  try {
    const generate = Bun.spawnSync(["bun", "src/codegen_algorithms.ts", "--android-dir", tempDir], {
      cwd: REPO_ROOT,
    });
    expect(generate.exitCode).toBe(0);

    const check = Bun.spawnSync(
      ["bun", "src/codegen_algorithms.ts", "--check", "--android-dir", tempDir],
      { cwd: REPO_ROOT },
    );
    expect(check.exitCode).toBe(0);

    const kotlinFile = Bun.file(
      path.join(
        tempDir,
        "app/src/main/kotlin/com/cubescrambler/app/ui/algorithms/AlgorithmsCatalogGenerated.kt",
      ),
    );
    const stringsFile = Bun.file(
      path.join(tempDir, "app/src/main/res/values/strings_algorithms_cases.xml"),
    );
    expect(await kotlinFile.exists()).toBe(true);
    expect(await stringsFile.exists()).toBe(true);
  } finally {
    await rm(tempDir, { force: true, recursive: true });
  }
});

test("codegen_parity_vectors generates and checks web and Android outputs", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cube-common-parity-"));
  try {
    const generate = Bun.spawnSync(
      ["bun", "src/codegen_parity_vectors.ts", "--web-dir", tempDir, "--android-dir", tempDir],
      { cwd: REPO_ROOT },
    );
    expect(generate.exitCode).toBe(0);

    const check = Bun.spawnSync(
      [
        "bun",
        "src/codegen_parity_vectors.ts",
        "--check",
        "--web-dir",
        tempDir,
        "--android-dir",
        tempDir,
      ],
      { cwd: REPO_ROOT },
    );
    expect(check.exitCode).toBe(0);

    const tsFile = Bun.file(path.join(tempDir, "test/parity_vectors.generated.test.ts"));
    const kotlinFile = Bun.file(
      path.join(
        tempDir,
        "cube/src/test/kotlin/com/cubescrambler/cube/ParityVectorsGeneratedTest.kt",
      ),
    );
    expect(await tsFile.exists()).toBe(true);
    expect(await kotlinFile.exists()).toBe(true);
  } finally {
    await rm(tempDir, { force: true, recursive: true });
  }
});
