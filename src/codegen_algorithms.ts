// Generates Android Kotlin/XML algorithm catalog files and web SVG diagrams
// from `assets/algorithms.toml`.
//
// Usage:
//   bun src/codegen_algorithms.ts [--android-dir <dir>] [--web-dir <dir>]

import XmlBuilder from "fast-xml-builder";
import path from "node:path";
import { parseArgs } from "node:util";

import { type AlgorithmGroupKey, loadAlgorithms } from "./algorithms_loader";
import { unreachable } from "./util/unreachable";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const WEB_ALGORITHMS_RELATIVE_DIR = "assets/algorithms";
const TOML_RELATIVE_PATH = "assets/algorithms.toml";
const TOML_PATH = path.join(REPO_ROOT, TOML_RELATIVE_PATH);
const KOTLIN_OUTPUT_RELATIVE_PATH =
  "app/src/main/kotlin/com/cubescrambler/app/ui/algorithms/AlgorithmsCatalogGenerated.kt";
const STRINGS_OUTPUT_RELATIVE_PATH = "app/src/main/res/values/strings_algorithms_cases.xml";
const DRAWABLE_RELATIVE_DIR = "app/src/main/res/drawable";

const KOTLIN_GENERATED_HEADER =
  '// GENERATED FILE — DO NOT EDIT DIRECTLY. Run "bun run codegen:algorithms" and then "./gradlew spotlessApply" to regenerate.';
const XML_GENERATED_COMMENT =
  '<!-- GENERATED FILE — DO NOT EDIT DIRECTLY. Run "bun run codegen:algorithms" to regenerate. -->';

const CASE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const RESOURCE_NAME_PATTERN = /^[a-z][a-z0-9_]*$/u;
const STICKER_POSITIONS = [14, 32, 50] as const;
const STICKER_CENTERS = [22, 40, 58] as const;
const CURVE_ENDPOINT_OFFSET = 5;
const ARROW_STROKE_WIDTH = 2.2;
const ARROW_OUTLINE_EXTRA = 1.6;
const ARROWHEAD_MARKER_SIZE = 15;
const ARROWHEAD_REF_X = 4;
const ARROWHEAD_TIP_OFFSET = ((7.5 - ARROWHEAD_REF_X) * ARROWHEAD_MARKER_SIZE) / 10;
const PLL_INACTIVE_OPACITY = 0.45;

const SVG_BUILDER = new XmlBuilder({
  attributeNamePrefix: "",
  format: true,
  ignoreAttributes: false,
  indentBy: "  ",
  preserveOrder: true,
  suppressEmptyNode: true,
});

const SECTION_SPECS: readonly SectionSpec[] = [
  { groupKey: "oll-edges", kind: "oll", sectionEnum: "AlgorithmSectionId.OLL_EDGES" },
  { groupKey: "oll-corners", kind: "oll", sectionEnum: "AlgorithmSectionId.OLL_CORNERS" },
  { groupKey: "pll-corners", kind: "pll", sectionEnum: "AlgorithmSectionId.PLL_CORNERS" },
  { groupKey: "pll-edges", kind: "pll", sectionEnum: "AlgorithmSectionId.PLL_EDGES" },
];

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
  readonly fromCol: number;
  readonly fromRow: number;
  readonly startX: number;
  readonly startY: number;
  readonly toCol: number;
  readonly toRow: number;
}

type ParsedDiagram =
  | {
      readonly kind: "oll";
      readonly sideBars: readonly SideBar[];
      readonly topYellow: readonly StickerCell[];
    }
  | {
      readonly activeStickers: ReadonlySet<string>;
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
  readonly kind: SectionKind;
  readonly sectionEnum: string;
}

interface GeneratedOutput {
  readonly content: string;
  readonly path: string;
}

const USAGE = `Usage: bun src/codegen_algorithms.ts [--android-dir <dir>] [--web-dir <dir>]

Options:
  --android-dir <dir>   Write Kotlin catalog and Android string resources into <dir>
  --web-dir <dir>       Write generated OLL/PLL SVGs into <dir>/${WEB_ALGORITHMS_RELATIVE_DIR}/
  -h, --help            Show this help message and exit`;

await main();

async function main(): Promise<void> {
  let values: {
    "android-dir"?: string | undefined;
    help?: boolean | undefined;
    "web-dir"?: string | undefined;
  };
  try {
    ({ values } = parseArgs({
      args: Bun.argv.slice(2),
      options: {
        "android-dir": { type: "string" },
        help: { short: "h", type: "boolean" },
        "web-dir": { type: "string" },
      },
      strict: true,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${message}`);
    console.error("Run with -h for help.");
    process.exitCode = 2;
    return;
  }

  if (values.help === true) {
    console.log(USAGE);
    return;
  }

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
    for (const section of sections) {
      for (const entry of section.cases) {
        outputs.push({
          content: renderVectorDrawable(entry),
          path: path.join(
            resolvedAndroidDir,
            DRAWABLE_RELATIVE_DIR,
            `${drawableResourceName(entry.id)}.xml`,
          ),
        });
      }
    }
  }

  const webDir = values["web-dir"];
  if (webDir !== undefined) {
    const resolvedWebDir = path.resolve(webDir);
    for (const section of sections) {
      for (const entry of section.cases) {
        outputs.push({
          content: renderSvg(entry),
          path: path.join(resolvedWebDir, WEB_ALGORITHMS_RELATIVE_DIR, `${entry.id}.svg`),
        });
      }
    }
  }

  if (outputs.length === 0) {
    return;
  }

  await Promise.all(outputs.map(output => Bun.write(output.path, output.content)));
}

async function loadSections(): Promise<readonly ParsedSection[]> {
  const groups = await loadAlgorithms(TOML_PATH);
  const rawToml = Bun.TOML.parse(await Bun.file(TOML_PATH).text()) as Record<
    string,
    Record<string, Record<string, unknown>[]>
  >;
  const seenIds = new Set<string>();
  const seenResources = new Map<string, string>();

  return SECTION_SPECS.map(spec => {
    const [topKey, subKey] = spec.groupKey.split("-") as [string, string];
    const rawEntries = rawToml[topKey]?.[subKey] ?? [];
    const entries = groups[spec.groupKey];

    const cases = entries.map((entry, index): ParsedCase => {
      const id = entry.svg;
      if (!CASE_ID_PATTERN.test(id)) {
        throw new Error(
          `${TOML_RELATIVE_PATH}: invalid case id ${JSON.stringify(id)} (expected lowercase ASCII hyphen-separated identifier)`,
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

      const rawDiagram = rawEntries[index]?.["diagram"];
      const diagram = parseDiagram(rawDiagram, spec.kind, id);
      return {
        chunks: entry.chunks,
        diagram,
        id,
        name: entry.name,
        resourceName,
      };
    });

    return { cases, kind: spec.kind, sectionEnum: spec.sectionEnum };
  });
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

function renderKotlinSection(section: ParsedSection): string {
  const cases = section.cases.map(entry => renderKotlinCase(entry)).join("\n");
  return [
    "AlgorithmSection(",
    `id = ${section.sectionEnum},`,
    `cases = listOf(\n${cases}\n),`,
    "),",
  ].join("\n");
}

function renderKotlinCase(entry: ParsedCase): string {
  const chunkItems = entry.chunks.map(chunk => escapeKotlinString(chunk));
  return [
    "AlgorithmCase(",
    `id = ${escapeKotlinString(entry.id)},`,
    `nameRes = R.string.${entry.resourceName},`,
    `chunks = listOf(${chunkItems.join(", ")}),`,
    `drawableRes = R.drawable.${drawableResourceName(entry.id)},`,
    "),",
  ].join("\n");
}

function drawableResourceName(id: string): string {
  return `alg_${id.replaceAll("-", "_")}`;
}

function roundedRectPathData(x: number, y: number, w: number, h: number, r: number): string {
  return `M ${x + r} ${y} H ${x + w - r} A ${r} ${r} 0 0 1 ${x + w} ${y + r} V ${y + h - r} A ${r} ${r} 0 0 1 ${x + w - r} ${y + h} H ${x + r} A ${r} ${r} 0 0 1 ${x} ${y + h - r} V ${y + r} A ${r} ${r} 0 0 1 ${x + r} ${y} Z`;
}

function formatCoord(value: number): string {
  return Number(value.toFixed(2)).toString();
}

function buildArrowheadPathData(
  tipAnchorX: number,
  tipAnchorY: number,
  dirX: number,
  dirY: number,
): string {
  const len = Math.hypot(dirX, dirY);
  const ux = dirX / len;
  const uy = dirY / len;
  const px = -uy;
  const py = ux;
  const scale = ARROWHEAD_MARKER_SIZE / 10;
  // Transform marker points (M 0 1 L 7.5 5 L 0 9 L 1.5 5 z) relative to refX/refY.
  const transform = (mx: number, my: number): string => {
    const lx = (mx - ARROWHEAD_REF_X) * scale;
    const ly = (my - 5) * scale;
    const wx = tipAnchorX + lx * ux + ly * px;
    const wy = tipAnchorY + lx * uy + ly * py;
    return `${formatCoord(wx)} ${formatCoord(wy)}`;
  };
  return `M ${transform(0, 1)} L ${transform(7.5, 5)} L ${transform(0, 9)} L ${transform(1.5, 5)} Z`;
}

function renderVectorDrawable(entry: ParsedCase): string {
  const children: Record<string, unknown>[] = [
    {
      ":@": {
        "android:fillColor": "@color/alg_cube_frame",
        "android:pathData": roundedRectPathData(10, 10, 60, 60, 6),
      },
      path: [],
    },
  ];

  if (entry.diagram.kind === "oll") {
    const yellowSet = new Set(entry.diagram.topYellow.map(cell => `${cell.row},${cell.col}`));
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        const fill = yellowSet.has(`${row},${col}`)
          ? "@color/alg_sticker_yellow"
          : "@color/alg_sticker_off";
        children.push({
          ":@": {
            "android:fillColor": fill,
            "android:pathData": roundedRectPathData(
              STICKER_POSITIONS[col]!,
              STICKER_POSITIONS[row]!,
              16,
              16,
              2,
            ),
          },
          path: [],
        });
      }
    }
    for (const bar of entry.diagram.sideBars) {
      const pos = STICKER_POSITIONS[bar.index]!;
      let rect: readonly [number, number, number, number];
      switch (bar.side) {
        case "TOP":
          rect = [pos, 3, 16, 5];
          break;
        case "BOTTOM":
          rect = [pos, 72, 16, 5];
          break;
        case "LEFT":
          rect = [3, pos, 5, 16];
          break;
        case "RIGHT":
          rect = [72, pos, 5, 16];
          break;
        default:
          unreachable(bar.side, "invalid side bar side");
      }
      children.push({
        ":@": {
          "android:fillColor": "@color/alg_sticker_yellow",
          "android:pathData": roundedRectPathData(rect[0], rect[1], rect[2], rect[3], 2),
        },
        path: [],
      });
    }
  } else {
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        const attrs: Record<string, unknown> = {
          "android:fillColor": "@color/alg_sticker_yellow",
          "android:pathData": roundedRectPathData(
            STICKER_POSITIONS[col]!,
            STICKER_POSITIONS[row]!,
            16,
            16,
            2,
          ),
        };
        if (!entry.diagram.activeStickers.has(`${row},${col}`)) {
          attrs["android:fillAlpha"] = PLL_INACTIVE_OPACITY;
        }
        children.push({ ":@": attrs, path: [] });
      }
    }

    const shaftOutlinePaths: string[] = [];
    const shaftPaths: string[] = [];
    const headPaths: string[] = [];
    const outlineCap = ARROW_OUTLINE_EXTRA / 2;
    const hasCycleCurve = entry.diagram.arrows.some(
      arrow =>
        !arrow.bidirectional && arrow.fromRow !== arrow.toRow && arrow.fromCol !== arrow.toCol,
    );

    for (const arrow of entry.diagram.arrows) {
      const isCycleCurve =
        !arrow.bidirectional && arrow.fromRow !== arrow.toRow && arrow.fromCol !== arrow.toCol;
      if (isCycleCurve) {
        const startFromSide = arrow.fromRow === 1;
        const startX = startFromSide
          ? arrow.startX
          : arrow.startX + Math.sign(arrow.toCol - arrow.fromCol) * CURVE_ENDPOINT_OFFSET;
        const startY = startFromSide
          ? arrow.startY + Math.sign(arrow.toRow - arrow.fromRow) * CURVE_ENDPOINT_OFFSET
          : arrow.startY;
        const endX = startFromSide
          ? arrow.endX + Math.sign(arrow.fromCol - arrow.toCol) * ARROWHEAD_TIP_OFFSET
          : arrow.endX;
        const endY = startFromSide
          ? arrow.endY
          : arrow.endY + Math.sign(arrow.fromRow - arrow.toRow) * ARROWHEAD_TIP_OFFSET;
        const controlX = startFromSide ? arrow.startX : arrow.endX;
        const controlY = startFromSide ? arrow.endY : arrow.startY;
        const tdx = controlX - startX;
        const tdy = controlY - startY;
        const tlen = Math.hypot(tdx, tdy);
        const capX = startX - (tdx / tlen) * outlineCap;
        const capY = startY - (tdy / tlen) * outlineCap;
        shaftOutlinePaths.push(
          `M ${formatCoord(capX)} ${formatCoord(capY)} Q ${formatCoord(controlX)} ${formatCoord(controlY)} ${formatCoord(endX)} ${formatCoord(endY)}`,
        );
        shaftPaths.push(
          `M ${formatCoord(startX)} ${formatCoord(startY)} Q ${formatCoord(controlX)} ${formatCoord(controlY)} ${formatCoord(endX)} ${formatCoord(endY)}`,
        );
        headPaths.push(buildArrowheadPathData(endX, endY, endX - controlX, endY - controlY));
      } else {
        const isCycleHorizontal =
          hasCycleCurve && !arrow.bidirectional && arrow.fromRow === arrow.toRow;
        const dx = arrow.endX - arrow.startX;
        const dy = arrow.endY - arrow.startY;
        const len = Math.hypot(dx, dy);
        const ux = dx / len;
        const uy = dy / len;
        const tipInsetX = ux * ARROWHEAD_TIP_OFFSET;
        const tipInsetY = uy * ARROWHEAD_TIP_OFFSET;
        const startX = isCycleHorizontal
          ? arrow.startX + Math.sign(dx) * CURVE_ENDPOINT_OFFSET
          : arrow.bidirectional
            ? arrow.startX + tipInsetX
            : arrow.startX;
        const startY = arrow.bidirectional ? arrow.startY + tipInsetY : arrow.startY;
        const endX = arrow.endX - tipInsetX;
        const endY = arrow.endY - tipInsetY;
        const capX = arrow.bidirectional ? startX : startX - ux * outlineCap;
        const capY = arrow.bidirectional ? startY : startY - uy * outlineCap;
        shaftOutlinePaths.push(
          `M ${formatCoord(capX)} ${formatCoord(capY)} L ${formatCoord(endX)} ${formatCoord(endY)}`,
        );
        shaftPaths.push(
          `M ${formatCoord(startX)} ${formatCoord(startY)} L ${formatCoord(endX)} ${formatCoord(endY)}`,
        );
        headPaths.push(buildArrowheadPathData(endX, endY, dx, dy));
        if (arrow.bidirectional) {
          headPaths.push(buildArrowheadPathData(startX, startY, -dx, -dy));
        }
      }
    }

    // Draw all black outlines first, then all white fills on top so arrows merge cleanly.
    for (const d of shaftOutlinePaths) {
      children.push({
        ":@": {
          "android:pathData": d,
          "android:strokeColor": "@color/alg_arrow_outline",
          "android:strokeWidth": formatCoord(ARROW_STROKE_WIDTH + ARROW_OUTLINE_EXTRA),
        },
        path: [],
      });
    }
    for (const d of headPaths) {
      children.push({
        ":@": {
          "android:fillColor": "@color/alg_arrow_outline",
          "android:pathData": d,
          "android:strokeColor": "@color/alg_arrow_outline",
          "android:strokeLineJoin": "round",
          "android:strokeWidth": ARROW_OUTLINE_EXTRA,
        },
        path: [],
      });
    }
    for (const d of shaftPaths) {
      children.push({
        ":@": {
          "android:pathData": d,
          "android:strokeColor": "@color/alg_arrow_color",
          "android:strokeWidth": ARROW_STROKE_WIDTH,
        },
        path: [],
      });
    }
    for (const d of headPaths) {
      children.push({
        ":@": {
          "android:fillColor": "@color/alg_arrow_color",
          "android:pathData": d,
        },
        path: [],
      });
    }
  }

  const xml = SVG_BUILDER.build([
    {
      ":@": {
        "android:height": "80dp",
        "android:viewportHeight": "80",
        "android:viewportWidth": "80",
        "android:width": "80dp",
        "xmlns:android": "http://schemas.android.com/apk/res/android",
      },
      vector: children,
    },
  ]);
  return `<?xml version="1.0" encoding="utf-8"?>\n${XML_GENERATED_COMMENT}\n${xml.trimStart()}\n`;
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

function renderSvg(entry: ParsedCase): string {
  const children =
    entry.diagram.kind === "oll"
      ? buildOllSvgChildren(entry.diagram)
      : buildPllSvgChildren(entry.id, entry.diagram);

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

function buildOllSvgChildren(
  diagram: Extract<ParsedDiagram, { kind: "oll" }>,
): Record<string, unknown>[] {
  const yellowSet = new Set(diagram.topYellow.map(cell => `${cell.row},${cell.col}`));
  const children: Record<string, unknown>[] = [
    buildRectNode(10, 10, 60, 60, 6, "var(--cube-frame, #1f2328)"),
  ];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const fill = yellowSet.has(`${row},${col}`)
        ? "var(--sticker-yellow, #facc15)"
        : "var(--sticker-off, #9aa4b2)";
      children.push(
        buildRectNode(STICKER_POSITIONS[col]!, STICKER_POSITIONS[row]!, 16, 16, 2, fill),
      );
    }
  }
  for (const bar of diagram.sideBars) {
    children.push(buildSideBarRectNode(bar));
  }
  return children;
}

function buildPllSvgChildren(
  id: string,
  diagram: Extract<ParsedDiagram, { kind: "pll" }>,
): Record<string, unknown>[] {
  const markerId = `arr-${id.replace(/^pll-/u, "")}`;
  const hasBidirectional = diagram.arrows.some(arrow => arrow.bidirectional);
  const children: Record<string, unknown>[] = [
    {
      defs: [
        {
          ":@": {
            id: markerId,
            markerHeight: ARROWHEAD_MARKER_SIZE,
            markerUnits: "userSpaceOnUse",
            markerWidth: ARROWHEAD_MARKER_SIZE,
            orient: hasBidirectional ? "auto-start-reverse" : "auto",
            refX: ARROWHEAD_REF_X,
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
    buildRectNode(10, 10, 60, 60, 6, "var(--cube-frame, #1f2328)"),
  ];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const opacity = diagram.activeStickers.has(`${row},${col}`)
        ? undefined
        : "var(--sticker-pll-inactive-opacity, 0.45)";
      children.push(
        buildRectNode(
          STICKER_POSITIONS[col]!,
          STICKER_POSITIONS[row]!,
          16,
          16,
          2,
          "var(--sticker-yellow, #facc15)",
          opacity,
        ),
      );
    }
  }
  const hasCycleCurve = diagram.arrows.some(
    arrow => !arrow.bidirectional && arrow.fromRow !== arrow.toRow && arrow.fromCol !== arrow.toCol,
  );
  for (const arrow of diagram.arrows) {
    const isCycleCurve =
      !arrow.bidirectional && arrow.fromRow !== arrow.toRow && arrow.fromCol !== arrow.toCol;
    if (isCycleCurve) {
      const startFromSide = arrow.fromRow === 1;
      const startX = startFromSide
        ? arrow.startX
        : arrow.startX + Math.sign(arrow.toCol - arrow.fromCol) * CURVE_ENDPOINT_OFFSET;
      const startY = startFromSide
        ? arrow.startY + Math.sign(arrow.toRow - arrow.fromRow) * CURVE_ENDPOINT_OFFSET
        : arrow.startY;
      const endX = startFromSide
        ? arrow.endX + Math.sign(arrow.fromCol - arrow.toCol) * ARROWHEAD_TIP_OFFSET
        : arrow.endX;
      const endY = startFromSide
        ? arrow.endY
        : arrow.endY + Math.sign(arrow.fromRow - arrow.toRow) * ARROWHEAD_TIP_OFFSET;
      const controlX = startFromSide ? arrow.startX : arrow.endX;
      const controlY = startFromSide ? arrow.endY : arrow.startY;
      children.push({
        ":@": {
          d: `M ${startX} ${startY} Q ${controlX} ${controlY} ${endX} ${endY}`,
          fill: "none",
          "marker-end": `url(#${markerId})`,
          stroke: "var(--arrow-color, #f8fafc)",
          "stroke-width": 2.2,
        },
        path: [],
      });
    } else {
      const isCycleHorizontal =
        hasCycleCurve && !arrow.bidirectional && arrow.fromRow === arrow.toRow;
      const dx = arrow.endX - arrow.startX;
      const dy = arrow.endY - arrow.startY;
      const len = Math.hypot(dx, dy);
      const tipInsetX = (dx / len) * ARROWHEAD_TIP_OFFSET;
      const tipInsetY = (dy / len) * ARROWHEAD_TIP_OFFSET;
      const startX = isCycleHorizontal
        ? arrow.startX + Math.sign(dx) * CURVE_ENDPOINT_OFFSET
        : arrow.bidirectional
          ? arrow.startX + tipInsetX
          : arrow.startX;
      const startY = arrow.bidirectional ? arrow.startY + tipInsetY : arrow.startY;
      const endX = arrow.endX - tipInsetX;
      const endY = arrow.endY - tipInsetY;
      const attrs: Record<string, unknown> = {
        "marker-end": `url(#${markerId})`,
        stroke: "var(--arrow-color, #f8fafc)",
        "stroke-width": 2.2,
        x1: startX,
        x2: endX,
        y1: startY,
        y2: endY,
      };
      if (arrow.bidirectional) {
        attrs["marker-start"] = `url(#${markerId})`;
      }
      children.push({ ":@": attrs, line: [] });
    }
  }
  return children;
}

function buildSideBarRectNode(bar: SideBar): Record<string, unknown> {
  const pos = STICKER_POSITIONS[bar.index]!;
  const fill = "var(--sticker-yellow, #facc15)";
  switch (bar.side) {
    case "TOP":
      return buildRectNode(pos, 3, 16, 5, 2, fill);
    case "BOTTOM":
      return buildRectNode(pos, 72, 16, 5, 2, fill);
    case "LEFT":
      return buildRectNode(3, pos, 5, 16, 2, fill);
    case "RIGHT":
      return buildRectNode(72, pos, 5, 16, 2, fill);
    default:
      unreachable(bar.side, "invalid side bar side");
  }
}

function buildRectNode(
  x: number,
  y: number,
  width: number,
  height: number,
  rx: number,
  fill: string,
  opacity?: string,
): Record<string, unknown> {
  const attrs: Record<string, unknown> = { fill, height, rx, width, x, y };
  if (opacity !== undefined) {
    attrs["opacity"] = opacity;
  }
  return {
    ":@": attrs,
    rect: [],
  };
}

function parseDiagram(raw: unknown, kind: SectionKind, id: string): ParsedDiagram {
  if (!isRecord(raw)) {
    throw new Error(`${TOML_RELATIVE_PATH}: missing diagram table for ${id}`);
  }
  return kind === "oll" ? parseOllDiagram(raw, id) : parsePllDiagram(raw, id);
}

function parseOllDiagram(raw: Record<string, unknown>, id: string): ParsedDiagram {
  const rawTop = raw["top"];
  if (
    !Array.isArray(rawTop) ||
    rawTop.length !== 3 ||
    !rawTop.every(row => typeof row === "string" && row.length === 3)
  ) {
    throw new Error(`${TOML_RELATIVE_PATH}: ${id} diagram.top must be 3 strings of length 3`);
  }
  const topYellow: StickerCell[] = [];
  for (let row = 0; row < 3; row += 1) {
    const rowPattern = (rawTop as string[])[row]!;
    for (let col = 0; col < 3; col += 1) {
      const ch = rowPattern[col];
      if (ch === "Y") {
        topYellow.push({ col, row });
      } else if (ch !== ".") {
        throw new Error(
          `${TOML_RELATIVE_PATH}: ${id} diagram.top[${row}][${col}] must be "Y" or "."`,
        );
      }
    }
  }

  const rawSideBars = raw["side_bars"];
  if (!Array.isArray(rawSideBars) || !rawSideBars.every(bar => typeof bar === "string")) {
    throw new TypeError(`${TOML_RELATIVE_PATH}: ${id} diagram.side_bars must be a string array`);
  }
  const sideBars = rawSideBars.map(spec => parseSideBar(spec, id));
  return { kind: "oll", sideBars, topYellow };
}

function parseSideBar(spec: string, id: string): SideBar {
  const [rawSide, rawIndex] = spec.split(":");
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0 || index > 2) {
    throw new Error(
      `${TOML_RELATIVE_PATH}: ${id} invalid side_bar index in ${JSON.stringify(spec)}`,
    );
  }
  switch (rawSide) {
    case "top":
      return { index, side: "TOP" };
    case "bottom":
      return { index, side: "BOTTOM" };
    case "left":
      return { index, side: "LEFT" };
    case "right":
      return { index, side: "RIGHT" };
    case undefined:
      throw new Error(
        `${TOML_RELATIVE_PATH}: ${id} missing side_bar side in ${JSON.stringify(spec)}`,
      );
    default:
      throw new Error(
        `${TOML_RELATIVE_PATH}: ${id} invalid side_bar side in ${JSON.stringify(spec)}`,
      );
  }
}

function parsePllDiagram(raw: Record<string, unknown>, id: string): ParsedDiagram {
  const rawArrows = raw["arrows"];
  if (!Array.isArray(rawArrows) || rawArrows.length === 0) {
    throw new Error(`${TOML_RELATIVE_PATH}: ${id} diagram.arrows must be a non-empty array`);
  }
  const activeStickers = new Set<string>();
  const arrows = rawArrows.map((rawArrow: unknown, index: number): DiagramArrow => {
    const label = `${id} diagram.arrows[${index}]`;
    if (!isRecord(rawArrow)) {
      throw new Error(`${TOML_RELATIVE_PATH}: ${label} must be a table`);
    }
    const [fromRow, fromCol] = parseStickerCoordPair(rawArrow["from"], `${label}.from`);
    const [toRow, toCol] = parseStickerCoordPair(rawArrow["to"], `${label}.to`);
    const bidirectional = rawArrow["bidirectional"];
    if (typeof bidirectional !== "boolean") {
      throw new TypeError(`${TOML_RELATIVE_PATH}: ${label}.bidirectional must be a boolean`);
    }
    activeStickers.add(`${fromRow},${fromCol}`);
    activeStickers.add(`${toRow},${toCol}`);
    return {
      bidirectional,
      endX: STICKER_CENTERS[toCol]!,
      endY: STICKER_CENTERS[toRow]!,
      fromCol,
      fromRow,
      startX: STICKER_CENTERS[fromCol]!,
      startY: STICKER_CENTERS[fromRow]!,
      toCol,
      toRow,
    };
  });
  return { activeStickers, arrows, kind: "pll" };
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

function escapeKotlinString(value: string): string {
  return JSON.stringify(value)
    .replaceAll("$", String.raw`\$`)
    .replaceAll(/\\([\\f])/gu, (match, escaped: string) =>
      escaped === "f" ? String.raw`\u000c` : match,
    );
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
