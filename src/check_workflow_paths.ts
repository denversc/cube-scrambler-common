// Verifies that every file found under a directory of generated outputs is listed in
// `on.pull_request.paths` of a GitHub Actions workflow YAML file.
//
// Usage:
//   bun src/check_workflow_paths.ts --dir <dir> --workflow <path>

import { readdir } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { logger } from "./util/logger";

await main();

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      dir: { type: "string" },
      workflow: { type: "string" },
    },
    strict: true,
  });

  if (values.dir === undefined || values.workflow === undefined) {
    logger.error("ERROR: both --dir and --workflow must be specified");
    logger.error("Usage: check_workflow_paths.ts --dir <dir> --workflow <path>");
    process.exitCode = 2;
    return;
  }

  const resolvedDir = path.resolve(values.dir);
  const resolvedWorkflow = path.resolve(values.workflow);
  const workflowFile = Bun.file(resolvedWorkflow);
  if (!(await workflowFile.exists())) {
    throw new Error(`Workflow file not found: ${values.workflow}`);
  }

  logger.info(`Listing file (recursively) in directory: ${resolvedDir}`);
  const generatedFiles = await listFilesRecursively(resolvedDir);
  logger.info(`Found ${generatedFiles.length} files`);
  if (generatedFiles.length === 0) {
    throw new Error(`No generated files found in directory: ${values.dir}`);
  }
  logSortedPaths(generatedFiles);

  logger.info(`Reading pull_request.paths from workflow file: ${values.workflow}`);
  const workflowPaths = readPullRequestPaths(await workflowFile.text(), values.workflow);
  logger.info(`Found ${workflowPaths.length} pull_request.paths entries`);
  logSortedPaths(workflowPaths);

  const missingPaths = generatedFiles.filter(filePath => !workflowPaths.includes(filePath));
  logger.info(`Found ${missingPaths.length} missing pull_request.paths entries`);
  logSortedPaths(missingPaths);

  if (missingPaths.length > 0) {
    logger.error(`ERROR: ${values.workflow}: missing entries in on.pull_request.paths`);
    process.exitCode = 1;
  }
}

function readPullRequestPaths(workflowText: string, workflowPath: string): string[] {
  const parsed: unknown = Bun.YAML.parse(workflowText);
  if (!isRecord(parsed)) {
    throw new Error(`${workflowPath}: expected top-level YAML mapping`);
  }

  const onSection = parsed["on"];
  if (!isRecord(onSection)) {
    throw new Error(`${workflowPath}: missing "on" mapping`);
  }

  const pullRequest = onSection["pull_request"];
  if (!isRecord(pullRequest)) {
    throw new Error(`${workflowPath}: missing "on.pull_request" mapping`);
  }

  const rawPaths = pullRequest["paths"];
  if (!Array.isArray(rawPaths) || !rawPaths.every(entry => typeof entry === "string")) {
    throw new Error(`${workflowPath}: expected "on.pull_request.paths" to be an array of strings`);
  }

  return rawPaths;
}

function logSortedPaths(paths: string[]): void {
  paths
    .toSorted((a, b) => a.localeCompare(b))
    .forEach((filePath, index) => {
      logger.info(`  ${index + 1}: ${filePath}`);
    });
}

async function listFilesRecursively(rootDir: string, currentDir = rootDir): Promise<string[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async entry => {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        return listFilesRecursively(rootDir, fullPath);
      }
      if (entry.isFile()) {
        return [path.relative(rootDir, fullPath).split(path.sep).join("/")];
      }
      return [];
    }),
  );
  return nested.flat().toSorted();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
