export type AlgorithmGroupKey = "oll-corners" | "oll-edges" | "pll-corners" | "pll-edges";

export interface AlgorithmEntry {
  chunks: string[];
  name: string;
  svg: string;
}

export type AlgorithmGroups = Readonly<Record<AlgorithmGroupKey, AlgorithmEntry[]>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function loadAlgorithms(tomlPath: string): Promise<AlgorithmGroups> {
  const tomlFile = Bun.file(tomlPath);
  if (!(await tomlFile.exists())) {
    throw new Error(`missing algorithms TOML file: ${tomlPath} [err2m8vq4r]`);
  }

  const rawText = await tomlFile.text();
  const parsed: unknown = Bun.TOML.parse(rawText);
  if (!isRecord(parsed)) {
    throw new Error(`expected top-level TOML table in ${tomlPath} [err3p9wk1m]`);
  }

  const oll = parsed["oll"];
  const pll = parsed["pll"];
  if (!isRecord(oll) || !isRecord(pll)) {
    throw new Error(`expected [oll] and [pll] tables in ${tomlPath} [err4q7xn2t]`);
  }

  return {
    "oll-corners": parseGroupEntries(oll["corners"], "oll.corners", tomlPath),
    "oll-edges": parseGroupEntries(oll["edges"], "oll.edges", tomlPath),
    "pll-corners": parseGroupEntries(pll["corners"], "pll.corners", tomlPath),
    "pll-edges": parseGroupEntries(pll["edges"], "pll.edges", tomlPath),
  };
}

function parseGroupEntries(
  rawGroup: unknown,
  groupName: string,
  tomlPath: string,
): AlgorithmEntry[] {
  if (!Array.isArray(rawGroup) || rawGroup.length === 0) {
    throw new Error(`expected non-empty array [[${groupName}]] in ${tomlPath} [err5r6yp3w]`);
  }

  return rawGroup.map((item: unknown, index: number) => {
    if (!isRecord(item)) {
      throw new Error(`expected table at ${groupName}[${index}] in ${tomlPath} [err6s5zq4x]`);
    }

    const name = item["name"];
    const svg = item["id"] ?? item["svg"];
    const chunks = item["chunks"];

    if (typeof name !== "string" || name.trim().length === 0) {
      throw new Error(`missing or empty "name" at ${groupName}[${index}] [err7t4ar5y]`);
    }
    if (typeof svg !== "string" || svg.trim().length === 0 || svg.endsWith(".svg")) {
      throw new Error(
        `invalid "id" at ${groupName}[${index}] (must be non-empty without .svg extension) [err8u3bs6z]`,
      );
    }
    if (
      !Array.isArray(chunks) ||
      chunks.length === 0 ||
      !chunks.every(chunk => typeof chunk === "string" && chunk.trim().length > 0)
    ) {
      throw new Error(
        `invalid "chunks" at ${groupName}[${index}] (must be non-empty string array) [err9v2ct7a]`,
      );
    }

    return {
      chunks,
      name,
      svg,
    };
  });
}
