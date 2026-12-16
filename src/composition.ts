import { promises as fs } from "node:fs";
import { join } from "node:path";

type FunctionLabel = { reference_id: string; title: string };
type Section = "architecture_allocation" | "specification_reuse";
export type CapturedRow = { id: string; title: string; refs: string[]; reference_id?: string; source_specification_title?: string; source_hierarchy_id?: string; description?: string };
export type Capture = { state: "not_captured" | "unavailable" } | { state: "captured"; rows: CapturedRow[]; function_labels?: Record<string, FunctionLabel>; coverage?: { unallocated_function_ids: string[]; shared_function_ids: string[] } };
type Scope = { project: { identifier: string }; version: { identifier: string }; contents: Record<string, unknown> };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (v: unknown, limit = 180): v is string => typeof v === "string" && !!v.trim() && v.length <= limit && !/[\x00-\x1f\x7f-\x9f]/u.test(v);
export function decodeComposition(value: unknown, scope: Scope, section: Section): CapturedRow[] {
  if (!object(value) || value.schema_version !== "1" || value.project !== scope.project.identifier || value.version !== scope.version.identifier)
    throw Error("Composition does not match the selected snapshot.");
  const data = value[section === "architecture_allocation" ? "elements" : "placements"];
  if (!Array.isArray(data) || data.length > 5000) throw Error("Invalid composition collection.");
  const ids = new Set<string>();
  return data.map(row => {
    if (!object(row) || !text(row.id) || ids.has(row.id)) throw Error("Invalid composition identity.");
    ids.add(row.id);
    if (section === "architecture_allocation") {
      if (!text(row.title, 500) || !Array.isArray(row.function_ids) || row.function_ids.length > 500 || !row.function_ids.every(x => text(x)) || new Set(row.function_ids).size !== row.function_ids.length)
        throw Error("Invalid architecture allocation.");
      const description = typeof row.description === "string" ? row.description.replace(/\s+/gu," ").trim() : "";
      return { id: row.id, title: row.title, refs: row.function_ids, ...(text(description, 4000) ? {description} : {}) };
    }
    if (!text(row.item_id) || !text(row.source_specification_id) || !text(row.target_specification_id) || row.source_specification_id === row.target_specification_id)
      throw Error("Invalid specification reuse placement.");
    return {
      id: row.id, title: row.item_id, refs: [row.source_specification_id, row.target_specification_id],
      ...(text(row.reference_id) ? { reference_id: row.reference_id } : {}),
      ...(text(row.source_hierarchy_id) ? { source_hierarchy_id: row.source_hierarchy_id } : {}),
      ...(text(row.source_specification_title, 500) ? { source_specification_title: row.source_specification_title } : {}),
    };
  });
}
export async function readComposition(dir: string, scope: Scope, section: Section): Promise<Capture> {
  if (scope.contents[section] !== true) return { state: "not_captured" };
  const file = join(dir, section === "architecture_allocation" ? "architecture-allocation.json" : "specification-reuse.json");
  try {
    const stats = await fs.lstat(file);
    if (!stats.isFile() || stats.isSymbolicLink() || stats.size > 2 * 1024 * 1024 || await fs.realpath(file) !== file) throw Error("Invalid sidecar file.");
    const raw = await fs.readFile(file);
    if (raw.length > 2 * 1024 * 1024) throw Error("Oversized sidecar.");
    const value: unknown = JSON.parse(raw.toString("utf8"));
    const rows = decodeComposition(value, scope, section);
    let coverage: Extract<Capture, { state: "captured" }>["coverage"];
    if (section === "architecture_allocation" && object(value) && "unallocated_function_ids" in value) {
      const unallocated = value.unallocated_function_ids;
      const counts = new Map<string, number>();
      for (const row of rows) for (const ref of row.refs) counts.set(ref, (counts.get(ref) ?? 0) + 1);
      if (!Array.isArray(unallocated) || unallocated.length > 25000 || !unallocated.every(x => text(x) && !counts.has(x)) || new Set(unallocated).size !== unallocated.length)
        throw Error("Invalid allocation coverage.");
      coverage = { unallocated_function_ids: unallocated, shared_function_ids: [...counts].filter(([, count]) => count > 1).map(([ref]) => ref) };
    }
    let function_labels: Record<string, FunctionLabel> | undefined;
    if (section === "architecture_allocation" && object(value) && object(value.function_labels)) {
      const known = new Set([...rows.flatMap(row => row.refs), ...(coverage?.unallocated_function_ids ?? [])]);
      const labels = [];
      for (const [key, entry] of Object.entries(value.function_labels)) {
        if (known.has(key) && object(entry) && text(entry.reference_id) && text(entry.title, 500))
          labels.push([key, { reference_id: entry.reference_id, title: entry.title }] as const);
      }
      function_labels = Object.fromEntries(labels);
    }
    return { state: "captured", rows, ...(coverage ? {coverage} : {}), ...(function_labels ? {function_labels} : {}) };
  } catch {
    return { state: "unavailable" };
  }
}

export function compositionFunctionLabel(capture: Extract<Capture, { state: "captured" }>, id: string): string {
  const label = capture.function_labels && Object.hasOwn(capture.function_labels, id) ? capture.function_labels[id] : undefined;
  if (!label) return id;
  return label.reference_id === label.title ? label.title : label.reference_id + " " + label.title;
}
