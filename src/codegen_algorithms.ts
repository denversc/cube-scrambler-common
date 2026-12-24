import path from "node:path";
import { parseArgs } from "node:util";

import { type AlgorithmEntry, type AlgorithmGroupKey, loadAlgorithms } from "./algorithms_loader";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const ALGORITHMS_RELATIVE_DIR = "assets/algorithms";
const ALGORITHMS_DIR = path.join(REPO_ROOT, ALGORITHMS_RELATIVE_DIR);
const TOML_RELATIVE_PATH = `${ALGORITHMS_RELATIVE_DIR}/algorithms.toml`;
const TOML_PATH = path.join(REPO_ROOT, TOML_RELATIVE_PATH);
const KOTLIN_OUTPUT_RELATIVE_PATH =
  "app/src/main/kotlin/com/cubescrambler/app/ui/algorithms/AlgorithmsCatalogGenerated.kt";
const STRINGS_OUTPUT_RELATIVE_PATH = "app/src/main/res/values/strings_algorithms_cases.xml";

const KOTLIN_GENERATED_HEADER =
  '// GENERATED FILE — DO NOT EDIT DIRECTLY. Run "bun run codegen:algorithms" to regenerate.';
const XML_GENERATED_COMMENT =
  '<!-- GENERATED FILE — DO NOT EDIT DIRECTLY. Run "bun run codegen:algorithms" to regenerate. -->';

const PRINT_WIDTH = 100;
const CASE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const RESOURCE_NAME_PATTERN = /^[a-z][a-z0-9_]*$/u;
const NUMBER_PATTERN = /^\d+(?:\.\d+)?$/u;
const TAG_PATTERN = /<(\/?)([A-Za-z][A-Za-z0-9:_-]*)((?:\s+[^<>]*?)?)\s*(\/?)>/gu;
const ATTR_PATTERN = /\s+([A-Za-z_][A-Za-z0-9:._-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
const XML_COMMENT_PATTERN = /<!--[\s\S]*?-->/gu;
const MARKER_URL_PATTERN = /^url\(#.+\)$/u;

const FRAME_FILL_PATTERN = /^var\(--cube-frame(?:\s*,[^)]+)?\)$/u;
const YELLOW_FILL_PATTERN = /^var\(--sticker-yellow(?:\s*,[^)]+)?\)$/u;
const OFF_FILL_PATTERN = /^var\(--sticker-off(?:\s*,[^)]+)?\)$/u;

const STICKER_COORDS = new Map<number, number>([
  [14, 0],
  [32, 1],
  [50, 2],
]);

type SectionKind = "oll" | "pll";
type SideBarSide = "BOTTOM" | "LEFT" | "RIGHT" | "TOP";

interface SectionSpec {
  readonly groupKey: AlgorithmGroupKey;
  readonly kind: SectionKind;
  readonly sectionEnum: string;
}

interface StickerCell {
  readonly col: number;
  readonly row: number;
}

interface SideBar {
  readonly index: number;
  readonly side: SideBarSide;
}

interface DiagramArrow {
  readonly bidirectional: boolean;
  readonly endX: number;
  readonly endY: number;
  readonly startX: number;
  readonly startY: number;
}

type ParsedDiagram =
  | {
      readonly kind: "oll";
      readonly sideBars: readonly SideBar[];
      readonly topYellow: readonly StickerCell[];
    }
  | {
      readonly arrows: readonly DiagramArrow[];
      readonly kind: "pll";
    };

interface ParsedCase {
  readonly chunks: readonly string[];
  readonly diagram: ParsedDiagram;
  readonly id: string;
  readonly name: string;
  readonly resourceName: string;
}

interface ParsedSection {
  readonly cases: readonly ParsedCase[];
  readonly sectionEnum: string;
}

interface GeneratedOutput {
  readonly content: string;
  readonly path: string;
  readonly relativePath: string;
}

const SECTION_SPECS: readonly SectionSpec[] = [
  { groupKey: "oll-edges", kind: "oll", sectionEnum: "AlgorithmSectionId.OLL_EDGES" },
  { groupKey: "oll-corners", kind: "oll", sectionEnum: "AlgorithmSectionId.OLL_CORNERS" },
  { groupKey: "pll-corners", kind: "pll", sectionEnum: "AlgorithmSectionId.PLL_CORNERS" },
  { groupKey: "pll-edges", kind: "pll", sectionEnum: "AlgorithmSectionId.PLL_EDGES" },
];

function parseAttributes(rawAttrs: string, context: string): Map<string, string> {
  const attrs = new Map<string, string>();
  let cursor = 0;
  ATTR_PATTERN.lastIndex = 0;
  let match = ATTR_PATTERN.exec(rawAttrs);
  while (match !== null) {
    if (match.index !== cursor) {
      throw new Error(
        `${context}: invalid attribute syntax near ${JSON.stringify(rawAttrs.slice(cursor))}`,
      );
    }
    const name = match[1];
    const value = match[2] ?? match[3];
    if (name === undefined || value === undefined) {
      throw new Error(`${context}: malformed attribute`);
    }
    if (attrs.has(name)) {
      throw new Error(`${context}: duplicate attribute ${JSON.stringify(name)}`);
    }
    attrs.set(name, value);
    cursor = match.index + match[0].length;
    match = ATTR_PATTERN.exec(rawAttrs);
  }
  if (rawAttrs.slice(cursor).trim().length > 0) {
    throw new Error(
      `${context}: invalid trailing attribute syntax near ${JSON.stringify(rawAttrs.slice(cursor))}`,
    );
  }
  return attrs;
}

function parseNumberAttr(
  attrs: ReadonlyMap<string, string>,
  name: string,
  context: string,
): number {
  const raw = attrs.get(name);
  if (raw === undefined || !NUMBER_PATTERN.test(raw)) {
    throw new Error(`${context}: missing or invalid numeric attribute ${JSON.stringify(name)}`);
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 80) {
    throw new Error(`${context}: attribute ${JSON.stringify(name)} out of range 0..80: ${raw}`);
  }
  return parsed;
}

function requireAttr(attrs: ReadonlyMap<string, string>, name: string, context: string): string {
  const value = attrs.get(name);
  if (value === undefined || value.trim().length === 0) {
    throw new Error(`${context}: missing required attribute ${JSON.stringify(name)}`);
  }
  return value;
}

function classifySideBar(x: number, y: number, width: number, height: number): SideBar | undefined {
  if (y === 3 && height === 5 && width === 16) {
    const index = STICKER_COORDS.get(x);
    return index === undefined ? undefined : { index, side: "TOP" };
  }
  if (y === 72 && height === 5 && width === 16) {
    const index = STICKER_COORDS.get(x);
    return index === undefined ? undefined : { index, side: "BOTTOM" };
  }
  if (x === 3 && width === 5 && height === 16) {
    const index = STICKER_COORDS.get(y);
    return index === undefined ? undefined : { index, side: "LEFT" };
  }
  if (x === 72 && width === 5 && height === 16) {
    const index = STICKER_COORDS.get(y);
    return index === undefined ? undefined : { index, side: "RIGHT" };
  }
  return undefined;
}

interface SvgParseState {
  readonly arrows: DiagramArrow[];
  frameCount: number;
  readonly seenSideBars: Set<string>;
  readonly sideBars: SideBar[];
  readonly topStickers: Map<string, boolean>;
}

function processRectElement(
  attrs: ReadonlyMap<string, string>,
  context: string,
  state: SvgParseState,
): void {
  const x = parseNumberAttr(attrs, "x", context);
  const y = parseNumberAttr(attrs, "y", context);
  const width = parseNumberAttr(attrs, "width", context);
  const height = parseNumberAttr(attrs, "height", context);
  const fill = requireAttr(attrs, "fill", context);

  if (x === 10 && y === 10 && width === 60 && height === 60) {
    if (!FRAME_FILL_PATTERN.test(fill)) {
      throw new Error(`${context}: unexpected frame fill ${JSON.stringify(fill)}`);
    }
    state.frameCount += 1;
    return;
  }

  if (width === 16 && height === 16) {
    const col = STICKER_COORDS.get(x);
    const row = STICKER_COORDS.get(y);
    if (col === undefined || row === undefined) {
      throw new Error(`${context}: invalid top sticker coordinates (${x}, ${y})`);
    }
    const cellKey = `${row},${col}`;
    if (state.topStickers.has(cellKey)) {
      throw new Error(`${context}: duplicate top sticker at (${row}, ${col})`);
    }
    if (YELLOW_FILL_PATTERN.test(fill)) {
      state.topStickers.set(cellKey, true);
    } else if (OFF_FILL_PATTERN.test(fill)) {
      state.topStickers.set(cellKey, false);
    } else {
      throw new Error(`${context}: unexpected top sticker fill ${JSON.stringify(fill)}`);
    }
    return;
  }

  const bar = classifySideBar(x, y, width, height);
  if (bar === undefined) {
    throw new Error(
      `${context}: unrecognized <rect> geometry x=${x} y=${y} width=${width} height=${height}`,
    );
  }
  if (!YELLOW_FILL_PATTERN.test(fill)) {
    throw new Error(`${context}: unexpected side bar fill ${JSON.stringify(fill)}`);
  }
  const barKey = `${bar.side}:${bar.index}`;
  if (state.seenSideBars.has(barKey)) {
    throw new Error(`${context}: duplicate side bar ${barKey}`);
  }
  state.seenSideBars.add(barKey);
  state.sideBars.push(bar);
}

function parseSvgDiagram(
  svgText: string,
  svgRelativePath: string,
  kind: SectionKind,
): ParsedDiagram {
  const stack: string[] = [];
  let sawRootSvg = false;
  const state: SvgParseState = {
    arrows: [],
    frameCount: 0,
    seenSideBars: new Set<string>(),
    sideBars: [],
    topStickers: new Map<string, boolean>(),
  };

  const sanitizedSvg = svgText.replaceAll(XML_COMMENT_PATTERN, "");
  let cursor = 0;
  TAG_PATTERN.lastIndex = 0;
  let match = TAG_PATTERN.exec(sanitizedSvg);
  while (match !== null) {
    const between = sanitizedSvg.slice(cursor, match.index);
    if (between.trim().length > 0) {
      throw new Error(
        `${svgRelativePath}: unexpected text content ${JSON.stringify(between.trim())}`,
      );
    }

    const isClosing = match[1] === "/";
    const tagName = match[2];
    const rawAttrs = match[3] ?? "";
    const isSelfClosing = match[4] === "/";
    if (tagName === undefined) {
      throw new Error(`${svgRelativePath}: malformed tag`);
    }

    if (isClosing) {
      if (isSelfClosing || rawAttrs.trim().length > 0) {
        throw new Error(`${svgRelativePath}: malformed closing tag </${tagName}>`);
      }
      const expected = stack.pop();
      if (expected !== tagName) {
        throw new Error(
          `${svgRelativePath}: mismatched closing tag </${tagName}> (expected ${expected === undefined ? "none" : `</${expected}>`})`,
        );
      }
    } else {
      const parent = stack.at(-1);
      const context = `${svgRelativePath} <${tagName}>`;
      const attrs = parseAttributes(rawAttrs, context);

      if (parent === undefined) {
        if (sawRootSvg || tagName !== "svg") {
          throw new Error(`${context}: expected single root <svg> element`);
        }
        sawRootSvg = true;
        const viewBox = attrs.get("viewBox");
        if (viewBox !== "0 0 80 80") {
          throw new Error(
            `${context}: expected viewBox="0 0 80 80", got ${JSON.stringify(viewBox)}`,
          );
        }
      } else if (
        (parent === "svg" && tagName === "defs") ||
        (parent === "defs" && tagName === "marker") ||
        (parent === "marker" && tagName === "path")
      ) {
        if (kind !== "pll") {
          throw new Error(`${context}: <${tagName}> is only allowed in PLL diagrams`);
        }
      } else if (parent === "svg" && tagName === "rect") {
        processRectElement(attrs, context, state);
      } else if (parent === "svg" && tagName === "line") {
        const startX = parseNumberAttr(attrs, "x1", context);
        const startY = parseNumberAttr(attrs, "y1", context);
        const endX = parseNumberAttr(attrs, "x2", context);
        const endY = parseNumberAttr(attrs, "y2", context);
        const markerEnd = requireAttr(attrs, "marker-end", context);
        if (!MARKER_URL_PATTERN.test(markerEnd)) {
          throw new Error(
            `${context}: invalid marker-end ${JSON.stringify(markerEnd)} (expected url(#...))`,
          );
        }
        const markerStart = attrs.get("marker-start");
        const bidirectional = markerStart !== undefined && markerStart !== "none";
        if (bidirectional && !MARKER_URL_PATTERN.test(markerStart)) {
          throw new Error(
            `${context}: invalid marker-start ${JSON.stringify(markerStart)} (expected url(#...) or "none")`,
          );
        }
        state.arrows.push({ bidirectional, endX, endY, startX, startY });
      } else {
        throw new Error(`${context}: unrecognized element inside <${parent}>`);
      }

      if (!isSelfClosing) {
        stack.push(tagName);
      }
    }

    cursor = match.index + match[0].length;
    match = TAG_PATTERN.exec(sanitizedSvg);
  }

  const trailing = sanitizedSvg.slice(cursor);
  if (trailing.trim().length > 0) {
    throw new Error(`${svgRelativePath}: unexpected trailing content ${JSON.stringify(trailing)}`);
  }
  if (!sawRootSvg) {
    throw new Error(`${svgRelativePath}: missing root <svg> element`);
  }
  if (stack.length > 0) {
    throw new Error(`${svgRelativePath}: unclosed tag(s): ${stack.join(", ")}`);
  }
  if (state.frameCount !== 1) {
    throw new Error(
      `${svgRelativePath}: expected exactly 1 frame <rect>, found ${state.frameCount}`,
    );
  }
  if (state.topStickers.size !== 9) {
    throw new Error(
      `${svgRelativePath}: expected all 9 top sticker <rect> elements, found ${state.topStickers.size}`,
    );
  }

  const topYellow: StickerCell[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      if (state.topStickers.get(`${row},${col}`) === true) {
        topYellow.push({ col, row });
      }
    }
  }

  if (kind === "oll") {
    if (state.arrows.length > 0) {
      throw new Error(
        `${svgRelativePath}: OLL diagram must not contain <line> elements (found ${state.arrows.length})`,
      );
    }
    return { kind: "oll", sideBars: state.sideBars, topYellow };
  }

  if (topYellow.length !== 9) {
    throw new Error(
      `${svgRelativePath}: PLL diagram must have all 9 top stickers yellow (found ${topYellow.length})`,
    );
  }
  if (state.sideBars.length > 0) {
    throw new Error(
      `${svgRelativePath}: PLL diagram must not contain outer side bars (found ${state.sideBars.length})`,
    );
  }
  if (state.arrows.length === 0) {
    throw new Error(`${svgRelativePath}: PLL diagram must contain at least one <line> element`);
  }
  return { arrows: state.arrows, kind: "pll" };
}

async function loadSections(): Promise<readonly ParsedSection[]> {
  const groups = await loadAlgorithms(TOML_PATH);
  const seenIds = new Set<string>();
  const seenResources = new Map<string, string>();

  const loadEntry = async (entry: AlgorithmEntry, kind: SectionKind): Promise<ParsedCase> => {
    const id = entry.svg;
    if (!CASE_ID_PATTERN.test(id)) {
      throw new Error(
        `${TOML_RELATIVE_PATH}: invalid svg/case id ${JSON.stringify(id)} (expected lowercase ASCII hyphen-separated identifier)`,
      );
    }
    if (seenIds.has(id)) {
      throw new Error(`${TOML_RELATIVE_PATH}: duplicate case id ${JSON.stringify(id)}`);
    }
    seenIds.add(id);

    const resourceName = `algorithms_case_${id.replaceAll("-", "_")}`;
    if (!RESOURCE_NAME_PATTERN.test(resourceName)) {
      throw new Error(
        `${TOML_RELATIVE_PATH}: invalid Android resource name ${JSON.stringify(resourceName)} for case ${JSON.stringify(id)}`,
      );
    }
    const existingResource = seenResources.get(resourceName);
    if (existingResource !== undefined) {
      throw new Error(
        `${TOML_RELATIVE_PATH}: cases ${JSON.stringify(existingResource)} and ${JSON.stringify(id)} map to the same resource name ${resourceName}`,
      );
    }
    seenResources.set(resourceName, id);

    const svgPath = path.resolve(ALGORITHMS_DIR, `${id}.svg`);
    if (!svgPath.startsWith(`${ALGORITHMS_DIR}${path.sep}`)) {
      throw new Error(`${TOML_RELATIVE_PATH}: svg path escapes ${ALGORITHMS_DIR}: ${id}`);
    }
    const svgRelativePath = `${ALGORITHMS_RELATIVE_DIR}/${id}.svg`;
    const svgFile = Bun.file(svgPath);
    if (!(await svgFile.exists())) {
      throw new Error(`${TOML_RELATIVE_PATH}: missing SVG file ${svgRelativePath}`);
    }
    const svgText = await svgFile.text();
    const diagram = parseSvgDiagram(svgText, svgRelativePath, kind);

    return {
      chunks: entry.chunks,
      diagram,
      id,
      name: entry.name,
      resourceName,
    };
  };

  return Promise.all(
    SECTION_SPECS.map(async spec => {
      const entries = groups[spec.groupKey];
      const cases = await Promise.all(entries.map(entry => loadEntry(entry, spec.kind)));
      return { cases, sectionEnum: spec.sectionEnum };
    }),
  );
}

function escapeKotlinString(value: string): string {
  return JSON.stringify(value)
    .replaceAll("$", String.raw`\$`)
    .replaceAll(/\\([\\f])/gu, (match, escaped: string) =>
      escaped === "f" ? String.raw`\u000c` : match,
    );
}

function formatFloatLiteral(value: number): string {
  return `${value}f`;
}

function renderKotlinCollectionArg(
  indent: string,
  argName: string,
  fnName: "listOf" | "setOf",
  items: readonly string[],
): string {
  const inline = `${indent}${argName} = ${fnName}(${items.join(", ")}),`;
  if (inline.length <= PRINT_WIDTH) {
    return inline;
  }
  const brokenCall = `${indent}  ${fnName}(${items.join(", ")}),`;
  if (brokenCall.length <= PRINT_WIDTH) {
    return `${indent}${argName} =\n${brokenCall}`;
  }
  const renderedItems = items.map(item => `${indent}    ${item},`).join("\n");
  return `${indent}${argName} =\n${indent}  ${fnName}(\n${renderedItems}\n${indent}  ),`;
}

function renderKotlinDiagram(diagram: ParsedDiagram, indent: string): string {
  const innerIndent = `${indent}  `;
  const argIndent = `${indent}    `;
  if (diagram.kind === "oll") {
    const topItems = diagram.topYellow.map(cell => `StickerCell(${cell.row}, ${cell.col})`);
    const barItems = diagram.sideBars.map(bar => `SideBar(SideBarSide.${bar.side}, ${bar.index})`);
    return [
      `${indent}diagram =`,
      `${innerIndent}AlgorithmDiagram.Oll(`,
      renderKotlinCollectionArg(argIndent, "topYellow", "setOf", topItems),
      renderKotlinCollectionArg(argIndent, "sideBars", "setOf", barItems),
      `${innerIndent}),`,
    ].join("\n");
  }

  const arrowItems = diagram.arrows.map(
    arrow =>
      `DiagramArrow(${formatFloatLiteral(arrow.startX)}, ${formatFloatLiteral(arrow.startY)}, ${formatFloatLiteral(arrow.endX)}, ${formatFloatLiteral(arrow.endY)}, bidirectional = ${arrow.bidirectional})`,
  );
  return [
    `${indent}diagram =`,
    `${innerIndent}AlgorithmDiagram.Pll(`,
    renderKotlinCollectionArg(argIndent, "arrows", "listOf", arrowItems),
    `${innerIndent}),`,
  ].join("\n");
}

function renderKotlinCase(entry: ParsedCase): string {
  const chunkItems = entry.chunks.map(chunk => escapeKotlinString(chunk));
  return [
    "          AlgorithmCase(",
    `            id = ${escapeKotlinString(entry.id)},`,
    `            nameRes = R.string.${entry.resourceName},`,
    renderKotlinCollectionArg("            ", "chunks", "listOf", chunkItems),
    renderKotlinDiagram(entry.diagram, "            "),
    "          ),",
  ].join("\n");
}

function renderKotlinSection(section: ParsedSection): string {
  const cases = section.cases.map(entry => renderKotlinCase(entry)).join("\n");
  return [
    "    AlgorithmSection(",
    `      id = ${section.sectionEnum},`,
    "      cases =",
    "        listOf(",
    cases,
    "        ),",
    "    ),",
  ].join("\n");
}

function renderKotlinFile(sections: readonly ParsedSection[]): string {
  const renderedSections = sections.map(section => renderKotlinSection(section)).join("\n");
  return `${KOTLIN_GENERATED_HEADER}

package com.cubescrambler.app.ui.algorithms

import com.cubescrambler.app.R

internal val GeneratedAlgorithmSections: List<AlgorithmSection> =
  listOf(
${renderedSections}
  )
`;
}

function escapeAndroidXmlString(value: string): string {
  let escaped = value
    .replaceAll("\\", String.raw`\\`)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', String.raw`\"`)
    .replaceAll("'", String.raw`\'`)
    .replaceAll("\n", String.raw`\n`)
    .replaceAll("\r", String.raw`\u000d`)
    .replaceAll("\t", String.raw`\t`);
  if (escaped.startsWith("@") || escaped.startsWith("?")) {
    escaped = `\\${escaped}`;
  }
  if (/^\s|\s$|\s{2,}/u.test(value)) {
    escaped = `"${escaped}"`;
  }
  return escaped;
}

function renderStringsFile(sections: readonly ParsedSection[]): string {
  const lines = sections.flatMap(section =>
    section.cases.map(
      entry =>
        `    <string name="${entry.resourceName}" formatted="false">${escapeAndroidXmlString(entry.name)}</string>`,
    ),
  );
  return `<?xml version="1.0" encoding="utf-8"?>
${XML_GENERATED_COMMENT}
<resources>
${lines.join("\n")}
</resources>
`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      "android-dir": { type: "string" },
      check: { default: false, type: "boolean" },
    },
    strict: true,
  });

  const sections = await loadSections();
  const androidDir = values["android-dir"];
  if (androidDir === undefined) {
    return;
  }

  const resolvedAndroidDir = path.resolve(androidDir);
  const outputs: readonly GeneratedOutput[] = [
    {
      content: renderKotlinFile(sections),
      path: path.join(resolvedAndroidDir, KOTLIN_OUTPUT_RELATIVE_PATH),
      relativePath: KOTLIN_OUTPUT_RELATIVE_PATH,
    },
    {
      content: renderStringsFile(sections),
      path: path.join(resolvedAndroidDir, STRINGS_OUTPUT_RELATIVE_PATH),
      relativePath: STRINGS_OUTPUT_RELATIVE_PATH,
    },
  ];

  if (values.check) {
    const errors = await Promise.all(
      outputs.map(async output => {
        const outputFile = Bun.file(output.path);
        if (!(await outputFile.exists())) {
          return `${output.relativePath} is missing (generated from ${TOML_RELATIVE_PATH}). Run 'bun run codegen:algorithms -- --android-dir ${androidDir}' to regenerate.`;
        }
        const existing = await outputFile.text();
        if (existing !== output.content) {
          return `${output.relativePath} is out of date with ${TOML_RELATIVE_PATH}. Run 'bun run codegen:algorithms -- --android-dir ${androidDir}' to regenerate.`;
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
