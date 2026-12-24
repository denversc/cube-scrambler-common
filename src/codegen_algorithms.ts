import XmlBuilder from "fast-xml-builder";
import { XMLParser } from "fast-xml-parser";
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
  '// GENERATED FILE — DO NOT EDIT DIRECTLY. Run "bun run codegen:algorithms" and then "./gradlew spotlessApply" to regenerate.';
const XML_GENERATED_COMMENT =
  '<!-- GENERATED FILE — DO NOT EDIT DIRECTLY. Run "bun run codegen:algorithms" to regenerate. -->';

const CASE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const RESOURCE_NAME_PATTERN = /^[a-z][a-z0-9_]*$/u;
const NUMBER_PATTERN = /^\d+(?:\.\d+)?$/u;
const MARKER_URL_PATTERN = /^url\(#.+\)$/u;

const SVG_PARSER = new XMLParser({
  attributeNamePrefix: "",
  commentPropName: "#comment",
  ignoreAttributes: false,
  parseAttributeValue: false,
  preserveOrder: true,
});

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
}

const SECTION_SPECS: readonly SectionSpec[] = [
  { groupKey: "oll-edges", kind: "oll", sectionEnum: "AlgorithmSectionId.OLL_EDGES" },
  { groupKey: "oll-corners", kind: "oll", sectionEnum: "AlgorithmSectionId.OLL_CORNERS" },
  { groupKey: "pll-corners", kind: "pll", sectionEnum: "AlgorithmSectionId.PLL_CORNERS" },
  { groupKey: "pll-edges", kind: "pll", sectionEnum: "AlgorithmSectionId.PLL_EDGES" },
];

type XmlNode = Record<string, unknown>;

function readNodeEntry(
  node: XmlNode,
  context: string,
):
  | {
      readonly attrs: Record<string, unknown>;
      readonly children: readonly XmlNode[];
      readonly tagName: string;
    }
  | undefined {
  const keys = Object.keys(node).filter(key => key !== ":@");
  if (keys.length !== 1) {
    throw new Error(`${context}: unexpected XML node shape`);
  }
  const tagName = keys[0]!;
  if (tagName === "#comment") {
    return undefined;
  }
  if (tagName === "#text") {
    const text = node[tagName];
    if (typeof text === "string" && text.trim().length > 0) {
      throw new Error(`${context}: unexpected text content ${JSON.stringify(text.trim())}`);
    }
    return undefined;
  }
  const rawChildren = node[tagName];
  if (!Array.isArray(rawChildren)) {
    throw new TypeError(`${context} <${tagName}>: expected child array`);
  }
  const rawAttrs = node[":@"];
  const attrs =
    typeof rawAttrs === "object" && rawAttrs !== null && !Array.isArray(rawAttrs)
      ? (rawAttrs as Record<string, unknown>)
      : {};
  return { attrs, children: rawChildren as XmlNode[], tagName };
}

function parseNumberAttr(attrs: Record<string, unknown>, name: string, context: string): number {
  const raw = attrs[name];
  if (typeof raw !== "string" || !NUMBER_PATTERN.test(raw)) {
    throw new Error(`${context}: missing or invalid numeric attribute ${JSON.stringify(name)}`);
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 80) {
    throw new Error(`${context}: attribute ${JSON.stringify(name)} out of range 0..80: ${raw}`);
  }
  return parsed;
}

function requireAttr(attrs: Record<string, unknown>, name: string, context: string): string {
  const value = attrs[name];
  if (typeof value !== "string" || value.trim().length === 0) {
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
  attrs: Record<string, unknown>,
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

function visitSvgChildren(
  children: readonly XmlNode[],
  parentTag: string,
  svgRelativePath: string,
  kind: SectionKind,
  state: SvgParseState,
): void {
  for (const child of children) {
    const entry = readNodeEntry(child, svgRelativePath);
    if (entry === undefined) {
      continue;
    }
    const { attrs, children: grandChildren, tagName } = entry;
    const context = `${svgRelativePath} <${tagName}>`;

    if (
      (parentTag === "svg" && tagName === "defs") ||
      (parentTag === "defs" && tagName === "marker") ||
      (parentTag === "marker" && tagName === "path")
    ) {
      if (kind !== "pll") {
        throw new Error(`${context}: <${tagName}> is only allowed in PLL diagrams`);
      }
      visitSvgChildren(grandChildren, tagName, svgRelativePath, kind, state);
    } else if (parentTag === "svg" && tagName === "rect") {
      processRectElement(attrs, context, state);
      visitSvgChildren(grandChildren, tagName, svgRelativePath, kind, state);
    } else if (parentTag === "svg" && tagName === "line") {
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
      const markerStart = attrs["marker-start"];
      const bidirectional = typeof markerStart === "string" && markerStart !== "none";
      if (bidirectional && !MARKER_URL_PATTERN.test(markerStart)) {
        throw new Error(
          `${context}: invalid marker-start ${JSON.stringify(markerStart)} (expected url(#...) or "none")`,
        );
      }
      state.arrows.push({ bidirectional, endX, endY, startX, startY });
      visitSvgChildren(grandChildren, tagName, svgRelativePath, kind, state);
    } else {
      throw new Error(`${context}: unrecognized element inside <${parentTag}>`);
    }
  }
}

function parseSvgDiagram(
  svgText: string,
  svgRelativePath: string,
  kind: SectionKind,
): ParsedDiagram {
  const state: SvgParseState = {
    arrows: [],
    frameCount: 0,
    seenSideBars: new Set<string>(),
    sideBars: [],
    topStickers: new Map<string, boolean>(),
  };

  const parsed = SVG_PARSER.parse(svgText) as XmlNode[];
  const rootElements = parsed
    .map(node => readNodeEntry(node, svgRelativePath))
    .filter(entry => entry !== undefined);
  if (rootElements.length !== 1 || rootElements[0]!.tagName !== "svg") {
    throw new Error(`${svgRelativePath}: expected single root <svg> element`);
  }

  const root = rootElements[0]!;
  const viewBox = root.attrs["viewBox"];
  if (viewBox !== "0 0 80 80") {
    throw new Error(
      `${svgRelativePath} <svg>: expected viewBox="0 0 80 80", got ${JSON.stringify(viewBox)}`,
    );
  }

  visitSvgChildren(root.children, "svg", svgRelativePath, kind, state);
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

function renderKotlinDiagram(diagram: ParsedDiagram): string {
  if (diagram.kind === "oll") {
    const topItems = diagram.topYellow.map(cell => `StickerCell(${cell.row}, ${cell.col})`);
    const barItems = diagram.sideBars.map(bar => `SideBar(SideBarSide.${bar.side}, ${bar.index})`);
    return `AlgorithmDiagram.Oll(topYellow = setOf(${topItems.join(", ")}), sideBars = setOf(${barItems.join(", ")}))`;
  }

  const arrowItems = diagram.arrows.map(
    arrow =>
      `DiagramArrow(${formatFloatLiteral(arrow.startX)}, ${formatFloatLiteral(arrow.startY)}, ${formatFloatLiteral(arrow.endX)}, ${formatFloatLiteral(arrow.endY)}, bidirectional = ${arrow.bidirectional})`,
  );
  return `AlgorithmDiagram.Pll(arrows = listOf(${arrowItems.join(", ")}))`;
}

function renderKotlinCase(entry: ParsedCase): string {
  const chunkItems = entry.chunks.map(chunk => escapeKotlinString(chunk));
  return [
    "AlgorithmCase(",
    `id = ${escapeKotlinString(entry.id)},`,
    `nameRes = R.string.${entry.resourceName},`,
    `chunks = listOf(${chunkItems.join(", ")}),`,
    `diagram = ${renderKotlinDiagram(entry.diagram)},`,
    "),",
  ].join("\n");
}

function renderKotlinSection(section: ParsedSection): string {
  const cases = section.cases.map(entry => renderKotlinCase(entry)).join("\n");
  return [
    "AlgorithmSection(",
    `id = ${section.sectionEnum},`,
    `cases = listOf(\n${cases}\n),`,
    "),",
  ].join("\n");
}

function renderKotlinFile(sections: readonly ParsedSection[]): string {
  const renderedSections = sections.map(section => renderKotlinSection(section)).join("\n");
  return `${KOTLIN_GENERATED_HEADER}

package com.cubescrambler.app.ui.algorithms

import com.cubescrambler.app.R

internal val GeneratedAlgorithmSections: List<AlgorithmSection> = listOf(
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

const SVG_BUILDER = new XmlBuilder({
  attributeNamePrefix: "",
  format: true,
  ignoreAttributes: false,
  indentBy: "  ",
  preserveOrder: true,
  suppressEmptyNode: true,
});

const STICKER_POSITIONS = [14, 32, 50] as const;
const STICKER_CENTERS = [22, 40, 58] as const;
const ARROW_ENDPOINT_INSET = 3;

function buildOllRectNode(
  x: number,
  y: number,
  width: number,
  height: number,
  rx: number,
  fill: string,
): Record<string, unknown> {
  return {
    ":@": { fill, height, rx, width, x, y },
    rect: [],
  };
}

function buildSideBarRectNode(spec: string): Record<string, unknown> {
  const [side, rawIndex] = spec.split(":");
  const index = Number(rawIndex);
  const pos = STICKER_POSITIONS[index];
  if (pos === undefined) {
    throw new Error(`${TOML_RELATIVE_PATH}: invalid side_bar index in ${JSON.stringify(spec)}`);
  }
  const fill = "var(--sticker-yellow, #facc15)";
  switch (side) {
    case "top":
      return buildOllRectNode(pos, 3, 16, 5, 2, fill);
    case "bottom":
      return buildOllRectNode(pos, 72, 16, 5, 2, fill);
    case "left":
      return buildOllRectNode(3, pos, 5, 16, 2, fill);
    case "right":
      return buildOllRectNode(72, pos, 5, 16, 2, fill);
    case undefined:
      throw new Error(`${TOML_RELATIVE_PATH}: missing side_bar side in ${JSON.stringify(spec)}`);
    default:
      throw new Error(`${TOML_RELATIVE_PATH}: invalid side_bar side in ${JSON.stringify(spec)}`);
  }
}

interface TomlOllEntry {
  readonly diagram?: { readonly side_bars?: unknown; readonly top?: unknown };
  readonly id?: unknown;
}

function renderOllSvg(entry: TomlOllEntry): string {
  const id = entry.id;
  if (typeof id !== "string" || !CASE_ID_PATTERN.test(id)) {
    throw new Error(`${TOML_RELATIVE_PATH}: invalid OLL entry id ${JSON.stringify(id)}`);
  }
  if (entry.diagram === undefined) {
    throw new Error(`${TOML_RELATIVE_PATH}: missing diagram for ${id}`);
  }
  const { side_bars: rawSideBars, top: rawTop } = entry.diagram;
  if (
    !Array.isArray(rawTop) ||
    rawTop.length !== 3 ||
    !rawTop.every(row => typeof row === "string" && row.length === 3)
  ) {
    throw new Error(`${TOML_RELATIVE_PATH}: ${id} diagram.top must be 3 strings of length 3`);
  }
  if (!Array.isArray(rawSideBars) || !rawSideBars.every(bar => typeof bar === "string")) {
    throw new Error(`${TOML_RELATIVE_PATH}: ${id} diagram.side_bars must be a string array`);
  }

  const children: Record<string, unknown>[] = [
    buildOllRectNode(10, 10, 60, 60, 6, "var(--cube-frame, #1f2328)"),
  ];
  const topRows = rawTop as string[];
  for (let row = 0; row < 3; row += 1) {
    const rowPattern = topRows[row]!;
    for (let col = 0; col < 3; col += 1) {
      const ch = rowPattern[col];
      if (ch !== "Y" && ch !== ".") {
        throw new Error(
          `${TOML_RELATIVE_PATH}: ${id} diagram.top[${row}][${col}] must be "Y" or "."`,
        );
      }
      const fill = ch === "Y" ? "var(--sticker-yellow, #facc15)" : "var(--sticker-off, #9aa4b2)";
      children.push(
        buildOllRectNode(STICKER_POSITIONS[col]!, STICKER_POSITIONS[row]!, 16, 16, 2, fill),
      );
    }
  }
  for (const bar of rawSideBars) {
    children.push(buildSideBarRectNode(bar));
  }

  const xml = SVG_BUILDER.build([
    {
      ":@": {
        "aria-hidden": "true",
        class: "case-diagram",
        viewBox: "0 0 80 80",
        xmlns: "http://www.w3.org/2000/svg",
      },
      svg: children,
    },
  ]);
  return `${xml.trimStart()}\n`;
}

interface TomlPllEntry {
  readonly diagram?: { readonly arrows?: unknown };
  readonly id?: unknown;
}

function parseStickerCoordPair(raw: unknown, label: string): readonly [number, number] {
  if (!Array.isArray(raw) || raw.length !== 2) {
    throw new Error(`${TOML_RELATIVE_PATH}: ${label} must be a [row, col] pair`);
  }
  const [row, col] = raw as [unknown, unknown];
  if (
    typeof row !== "number" ||
    !Number.isInteger(row) ||
    row < 0 ||
    row > 2 ||
    typeof col !== "number" ||
    !Number.isInteger(col) ||
    col < 0 ||
    col > 2
  ) {
    throw new Error(`${TOML_RELATIVE_PATH}: ${label} coordinates must be integers 0..2`);
  }
  return [row, col];
}

function renderPllSvg(entry: TomlPllEntry): string {
  const id = entry.id;
  if (typeof id !== "string" || !CASE_ID_PATTERN.test(id)) {
    throw new Error(`${TOML_RELATIVE_PATH}: invalid PLL entry id ${JSON.stringify(id)}`);
  }
  if (entry.diagram === undefined) {
    throw new Error(`${TOML_RELATIVE_PATH}: missing diagram for ${id}`);
  }
  const rawArrows = entry.diagram.arrows;
  if (!Array.isArray(rawArrows) || rawArrows.length === 0) {
    throw new Error(`${TOML_RELATIVE_PATH}: ${id} diagram.arrows must be a non-empty array`);
  }

  const arrows = rawArrows.map((rawArrow: unknown, index: number) => {
    const label = `${id} diagram.arrows[${index}]`;
    if (typeof rawArrow !== "object" || rawArrow === null || Array.isArray(rawArrow)) {
      throw new Error(`${TOML_RELATIVE_PATH}: ${label} must be a table`);
    }
    const record = rawArrow as Record<string, unknown>;
    const [fromRow, fromCol] = parseStickerCoordPair(record["from"], `${label}.from`);
    const [toRow, toCol] = parseStickerCoordPair(record["to"], `${label}.to`);
    const bidirectional = record["bidirectional"];
    if (typeof bidirectional !== "boolean") {
      throw new TypeError(`${TOML_RELATIVE_PATH}: ${label}.bidirectional must be a boolean`);
    }
    return { bidirectional, fromCol, fromRow, toCol, toRow };
  });

  const markerId = `arr-${id.replace(/^pll-/u, "")}`;
  const hasBidirectional = arrows.some(arrow => arrow.bidirectional);
  const children: Record<string, unknown>[] = [
    {
      defs: [
        {
          ":@": {
            id: markerId,
            markerHeight: 5,
            markerWidth: 5,
            orient: hasBidirectional ? "auto-start-reverse" : "auto",
            refX: 5.25,
            refY: 5,
            viewBox: "0 0 10 10",
          },
          marker: [
            {
              ":@": {
                d: "M 0 1 L 7.5 5 L 0 9 L 1.5 5 z",
                fill: "var(--arrow-color, #f8fafc)",
              },
              path: [],
            },
          ],
        },
      ],
    },
    buildOllRectNode(10, 10, 60, 60, 6, "var(--cube-frame, #1f2328)"),
  ];

  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      children.push(
        buildOllRectNode(
          STICKER_POSITIONS[col]!,
          STICKER_POSITIONS[row]!,
          16,
          16,
          2,
          "var(--sticker-yellow, #facc15)",
        ),
      );
    }
  }

  for (const arrow of arrows) {
    const dx = Math.sign(arrow.toCol - arrow.fromCol) * ARROW_ENDPOINT_INSET;
    const dy = Math.sign(arrow.toRow - arrow.fromRow) * ARROW_ENDPOINT_INSET;
    const attrs: Record<string, unknown> = {
      "marker-end": `url(#${markerId})`,
      stroke: "var(--arrow-color, #f8fafc)",
      "stroke-width": 3,
      x1: STICKER_CENTERS[arrow.fromCol]! + dx,
      x2: STICKER_CENTERS[arrow.toCol]! - dx,
      y1: STICKER_CENTERS[arrow.fromRow]! + dy,
      y2: STICKER_CENTERS[arrow.toRow]! - dy,
    };
    if (arrow.bidirectional) {
      attrs["marker-start"] = `url(#${markerId})`;
    }
    children.push({ ":@": attrs, line: [] });
  }

  const xml = SVG_BUILDER.build([
    {
      ":@": {
        "aria-hidden": "true",
        class: "case-diagram",
        viewBox: "0 0 80 80",
        xmlns: "http://www.w3.org/2000/svg",
      },
      svg: children,
    },
  ]);
  return `${xml.trimStart()}\n`;
}

async function loadWebSvgOutputs(resolvedWebDir: string): Promise<GeneratedOutput[]> {
  const rawToml = await Bun.file(TOML_PATH).text();
  const parsed = Bun.TOML.parse(rawToml) as {
    oll?: {
      corners?: TomlOllEntry[];
      edges?: TomlOllEntry[];
    };
    pll?: {
      corners?: TomlPllEntry[];
      edges?: TomlPllEntry[];
    };
  };
  const ollEntries = [...(parsed.oll?.edges ?? []), ...(parsed.oll?.corners ?? [])];
  const pllEntries = [...(parsed.pll?.corners ?? []), ...(parsed.pll?.edges ?? [])];
  if (ollEntries.length === 0 || pllEntries.length === 0) {
    throw new Error(`${TOML_RELATIVE_PATH}: expected both OLL and PLL entries`);
  }
  return [
    ...ollEntries.map(entry => ({
      content: renderOllSvg(entry),
      path: path.join(resolvedWebDir, ALGORITHMS_RELATIVE_DIR, `${String(entry.id)}.svg`),
    })),
    ...pllEntries.map(entry => ({
      content: renderPllSvg(entry),
      path: path.join(resolvedWebDir, ALGORITHMS_RELATIVE_DIR, `${String(entry.id)}.svg`),
    })),
  ];
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      "android-dir": { type: "string" },
      "web-dir": { type: "string" },
    },
    strict: true,
  });

  const sections = await loadSections();
  const outputs: GeneratedOutput[] = [];

  const androidDir = values["android-dir"];
  if (androidDir !== undefined) {
    const resolvedAndroidDir = path.resolve(androidDir);
    outputs.push(
      {
        content: renderKotlinFile(sections),
        path: path.join(resolvedAndroidDir, KOTLIN_OUTPUT_RELATIVE_PATH),
      },
      {
        content: renderStringsFile(sections),
        path: path.join(resolvedAndroidDir, STRINGS_OUTPUT_RELATIVE_PATH),
      },
    );
  }

  const webDir = values["web-dir"];
  if (webDir !== undefined) {
    const resolvedWebDir = path.resolve(webDir);
    outputs.push(...(await loadWebSvgOutputs(resolvedWebDir)));
  }

  if (outputs.length === 0) {
    return;
  }

  await Promise.all(outputs.map(output => Bun.write(output.path, output.content)));
}

await main();
