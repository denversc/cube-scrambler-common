import path from "node:path";
import { parseArgs } from "node:util";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const TOML_RELATIVE_PATH = "assets/test-vectors/cube_parity.toml";
const TS_OUTPUT_RELATIVE_PATH = "test/parity_vectors.generated.test.ts";
const KOTLIN_OUTPUT_RELATIVE_PATH =
  "cube/src/test/kotlin/com/cubescrambler/cube/ParityVectorsGeneratedTest.kt";
const TOML_PATH = path.join(REPO_ROOT, TOML_RELATIVE_PATH);
const STICKERS_PATTERN = /^[GBROWY]{54}$/u;
const VECTOR_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u;
const PRINT_WIDTH = 100;
const MIN_VECTOR_COUNT = 50;
const GENERATED_HEADER =
  '// GENERATED FILE — DO NOT EDIT DIRECTLY. Run "bun run codegen:parity" to regenerate.';

const MOVES = [
  "B",
  "B2",
  "B'",
  "D",
  "D2",
  "D'",
  "E",
  "E2",
  "E'",
  "F",
  "F2",
  "F'",
  "L",
  "L2",
  "L'",
  "M",
  "M2",
  "M'",
  "R",
  "R2",
  "R'",
  "S",
  "S2",
  "S'",
  "U",
  "U2",
  "U'",
  "x",
  "x2",
  "x'",
  "y",
  "y2",
  "y'",
  "z",
  "z2",
  "z'",
] as const;

type Move = (typeof MOVES)[number];

const MOVE_SET: ReadonlySet<string> = new Set<string>(MOVES);

function isMove(value: unknown): value is Move {
  return typeof value === "string" && MOVE_SET.has(value);
}

interface GeneratedOutput {
  readonly content: string;
  readonly path: string;
  readonly relativePath: string;
}

interface ParityVector {
  readonly moves: readonly Move[];
  readonly name: string;
  readonly stickers: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseVectors(raw: unknown): readonly ParityVector[] {
  if (!isRecord(raw) || !Array.isArray(raw["vectors"])) {
    throw new Error(`${TOML_RELATIVE_PATH}: expected top-level "vectors" array`);
  }

  const seenNames = new Set<string>();
  const vectors: ParityVector[] = [];

  for (const [index, entry] of raw["vectors"].entries()) {
    const label = `${TOML_RELATIVE_PATH}: vectors[${index}]`;
    if (!isRecord(entry)) {
      throw new Error(`${label} must be a table`);
    }

    const name = entry["name"];
    if (typeof name !== "string" || !VECTOR_NAME_PATTERN.test(name)) {
      throw new Error(
        `${label}.name must match ${VECTOR_NAME_PATTERN.source} (1-64 ASCII letters, digits, underscores, or hyphens); got ${JSON.stringify(name)}`,
      );
    }
    if (seenNames.has(name)) {
      throw new Error(`${label}.name duplicates vector name ${JSON.stringify(name)}`);
    }
    seenNames.add(name);

    const rawMoves = entry["moves"];
    if (!Array.isArray(rawMoves)) {
      throw new TypeError(`${label}.moves must be an array`);
    }
    const moves: Move[] = [];
    for (const [moveIndex, move] of rawMoves.entries()) {
      if (!isMove(move)) {
        throw new Error(
          `${label}.moves[${moveIndex}] is not a valid move: ${JSON.stringify(move)}`,
        );
      }
      moves.push(move);
    }

    const stickers = entry["stickers"];
    if (typeof stickers !== "string" || !STICKERS_PATTERN.test(stickers)) {
      throw new Error(`${label}.stickers must match ${STICKERS_PATTERN.source}`);
    }

    vectors.push({ moves, name, stickers });
  }

  return vectors;
}

function validateVectorCoverage(vectors: readonly ParityVector[]): void {
  if (vectors.length < MIN_VECTOR_COUNT) {
    throw new Error(
      `${TOML_RELATIVE_PATH}: expected at least ${MIN_VECTOR_COUNT} parity vectors, found ${vectors.length}`,
    );
  }

  if (!vectors.some(vector => vector.moves.length === 0)) {
    throw new Error(
      `${TOML_RELATIVE_PATH}: expected a solved baseline vector with empty moves array`,
    );
  }

  const singleMoves = new Set<Move>();
  for (const vector of vectors) {
    if (vector.moves.length === 1) {
      const move = vector.moves[0];
      if (move !== undefined) {
        singleMoves.add(move);
      }
    }
  }

  const missingMoves = MOVES.filter(move => !singleMoves.has(move));
  if (missingMoves.length > 0) {
    throw new Error(
      `${TOML_RELATIVE_PATH}: missing 1-move parity vectors for: ${missingMoves.join(", ")}`,
    );
  }
}

function renderMovesDeclaration(moves: readonly Move[]): string {
  const serialized = moves.map(move => JSON.stringify(move));
  const singleLine = `    const moves: Move[] = [${serialized.join(", ")}];`;
  if (singleLine.length <= PRINT_WIDTH) {
    return singleLine;
  }
  const items = serialized.map(item => `      ${item},`).join("\n");
  return `    const moves: Move[] = [\n${items}\n    ];`;
}

function renderVectorTest(vector: ParityVector): string {
  return [
    `  test(${JSON.stringify(vector.name)}, () => {`,
    renderMovesDeclaration(vector.moves),
    `    expect(applyMoves(moves)).toBe(${JSON.stringify(vector.stickers)});`,
    "  });",
  ].join("\n");
}

function renderTypeScriptFile(vectors: readonly ParityVector[]): string {
  const tests = vectors.map(vector => renderVectorTest(vector)).join("\n\n");
  return `${GENERATED_HEADER}

import { describe, expect, test } from "vitest";

import { type Color, type Cube, type Move, solvedCube } from "../src/cube";
import { transform } from "../src/transform";

const COLOR_CODES: Readonly<Record<Color, string>> = {
  Blue: "B",
  Green: "G",
  Orange: "O",
  Red: "R",
  White: "W",
  Yellow: "Y",
};

function applyMoves(moves: Move[]): string {
  const cube = solvedCube();
  transform(cube, moves);
  return cubeToStickers(cube);
}

function cubeToStickers(cube: Cube): string {
  return cube.map(color => COLOR_CODES[color]).join("");
}

describe("cube parity vectors", () => {
${tests}
});
`;
}

function toKotlinMethodName(vectorName: string): string {
  return `vector_${vectorName.replaceAll(/[^A-Za-z0-9_]/gu, "_")}`;
}

function renderKotlinMovesDeclaration(moves: readonly Move[]): string {
  if (moves.length === 0) {
    return "    val moves = emptyList<String>()";
  }

  const serialized = moves.map(move => JSON.stringify(move));
  const joined = serialized.join(", ");
  const inline = `    val moves = listOf(${joined})`;
  if (inline.length <= PRINT_WIDTH) {
    return inline;
  }

  const brokenAssign = `      listOf(${joined})`;
  if (brokenAssign.length <= PRINT_WIDTH) {
    return `    val moves =\n${brokenAssign}`;
  }

  const items = serialized.map(item => `        ${item},`).join("\n");
  return `    val moves =\n      listOf(\n${items}\n      )`;
}

function renderKotlinVectorTest(vector: ParityVector, methodName: string): string {
  return [
    "  @Test",
    `  fun ${methodName}() {`,
    renderKotlinMovesDeclaration(vector.moves),
    `    assertParityVector(moves, ${JSON.stringify(vector.stickers)})`,
    "  }",
  ].join("\n");
}

function renderKotlinFile(vectors: readonly ParityVector[]): string {
  const seenMethods = new Map<string, string>();
  const tests = vectors.map(vector => {
    const methodName = toKotlinMethodName(vector.name);
    const existing = seenMethods.get(methodName);
    if (existing !== undefined) {
      throw new Error(
        `${TOML_RELATIVE_PATH}: vector names ${JSON.stringify(existing)} and ${JSON.stringify(vector.name)} map to the same Kotlin test method ${methodName}`,
      );
    }
    seenMethods.set(methodName, vector.name);
    return renderKotlinVectorTest(vector, methodName);
  });

  return `${GENERATED_HEADER}

package com.cubescrambler.cube

import io.kotest.assertions.withClue
import io.kotest.matchers.nulls.shouldNotBeNull
import io.kotest.matchers.shouldBe
import org.junit.Test

class ParityVectorsGeneratedTest {
${tests.join("\n\n")}

  private fun assertParityVector(moves: List<String>, expectedStickers: String) {
    val parsedMoves = moves.mapIndexed { index, token ->
      withClue("Invalid move token '$token' at index $index in $moves") {
        Move.fromNotationOrNull(token).shouldNotBeNull()
      }
    }

    val actual = CubeState.solved().apply(parsedMoves)
    withClue("Sticker mismatch for moves $moves") {
      actual.toStickerCodes() shouldBe expectedStickers
    }

    withClue("fromStickerCodesOrNull did not match computed state for moves $moves") {
      CubeState.fromStickerCodesOrNull(expectedStickers) shouldBe actual
    }

    val sequential = parsedMoves.fold(CubeState.solved()) { state, move -> state.apply(move) }
    withClue("Sequential apply(move) did not match apply(Iterable<Move>) for moves $moves") {
      sequential shouldBe actual
    }
  }
}
`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      "android-dir": { type: "string" },
      check: { default: false, type: "boolean" },
      "web-dir": { type: "string" },
    },
    strict: true,
  });

  const tomlText = await Bun.file(TOML_PATH).text();
  const parsed: unknown = Bun.TOML.parse(tomlText);
  const vectors = parseVectors(parsed);
  validateVectorCoverage(vectors);

  const outputs: GeneratedOutput[] = [];
  const webDir = values["web-dir"];
  if (webDir !== undefined) {
    outputs.push({
      content: renderTypeScriptFile(vectors),
      path: path.join(path.resolve(webDir), TS_OUTPUT_RELATIVE_PATH),
      relativePath: TS_OUTPUT_RELATIVE_PATH,
    });
  }
  const androidDir = values["android-dir"];
  if (androidDir !== undefined) {
    outputs.push({
      content: renderKotlinFile(vectors),
      path: path.join(path.resolve(androidDir), KOTLIN_OUTPUT_RELATIVE_PATH),
      relativePath: KOTLIN_OUTPUT_RELATIVE_PATH,
    });
  }

  if (outputs.length === 0) {
    return;
  }

  if (values.check) {
    const errors = await Promise.all(
      outputs.map(async output => {
        const outputFile = Bun.file(output.path);
        if (!(await outputFile.exists())) {
          return `${output.relativePath} is missing (generated from ${TOML_RELATIVE_PATH}). Run 'bun run codegen:parity' to regenerate.`;
        }
        const existing = await outputFile.text();
        if (existing !== output.content) {
          return `${output.relativePath} is out of date with ${TOML_RELATIVE_PATH}. Run 'bun run codegen:parity' to regenerate.`;
        }
        return null;
      }),
    );
    let hasMismatch = false;
    for (const error of errors) {
      if (error !== null) {
        console.error(error);
        hasMismatch = true;
      }
    }
    if (hasMismatch) {
      process.exitCode = 1;
    }
    return;
  }

  await Promise.all(outputs.map(output => Bun.write(output.path, output.content)));
}

await main();
