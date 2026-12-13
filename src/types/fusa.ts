import { ApiError } from "../errors/EllygentError.js";

export const FUSA_TYPES = ["item", "hazard", "assessment", "goal", "requirement"] as const;
export type FuSaNodeType = (typeof FUSA_TYPES)[number];
type Datum = string | null | Readonly<Record<string, string>>;

export interface FuSaNode {
  id: string;
  type: FuSaNodeType;
  object_id: string;
  reference_id: string | null;
  title: string;
  [key: string]: Datum;
}

const edgeEndpoints = {
  contains_hazard: ["item", "hazard"],
  has_assessment: ["hazard", "assessment"],
  mitigated_by: ["hazard", "goal"],
  specified_by: ["goal", "requirement"]
} as const;
type EdgeType = keyof typeof edgeEndpoints;

export interface FuSaEdge {
  id: string;
  type: EdgeType;
  source: string;
  target: string;
  revision?: string;
}

export interface FuSaGraph {
  schema_version: 1;
  project_id: string;
  version_id: string | null;
  scope: "live" | "baseline";
  state: "available" | "not_captured";
  safety_standard: string | null;
  nodes: FuSaNode[];
  edges: FuSaEdge[];
}

export const fusaUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const fusaDigest = /^[0-9a-f]{64}$/;
const assessmentFields = ["standard", "classification", "classification_kind", "rationale", "decision"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalid(code = "invalid_graph"): never {
  throw new ApiError(
    code === "scope_mismatch"
      ? "The server returned a different project or version. No Functional Safety data was displayed."
      : "The server returned an unsupported or incomplete Functional Safety graph.",
    200, { details: { code } }
  );
}

function requiredString(value: unknown): string {
  return typeof value === "string" && value.trim() !== "" ? value : invalid();
}

function nullableString(value: unknown): string | null {
  return value === null ? null : typeof value === "string" ? value : invalid();
}

function requiredUuid(value: unknown): string {
  return typeof value === "string" && fusaUuid.test(value) && value === value.toLowerCase() ? value : invalid();
}

function requiredDigest(value: unknown): string {
  return typeof value === "string" && fusaDigest.test(value) ? value : invalid();
}

function stringMap(value: unknown): Readonly<Record<string, string>> {
  if (!isRecord(value)) return invalid();
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
    if (typeof entry !== "string") return invalid();
    return [key, entry];
  }));
}

export function decodeFuSaGraph(value: unknown, project: string, version: string, includeTargets = false): FuSaGraph {
  if (!isRecord(value) || value.schema_version !== 1 ||
      (value.scope !== "live" && value.scope !== "baseline") ||
      (value.state !== "available" && value.state !== "not_captured") ||
      !Array.isArray(value.nodes) || !Array.isArray(value.edges)) return invalid();

  if (value.project_id !== project || (version === "live"
    ? value.scope !== "live" || value.version_id !== null
    : value.scope !== "baseline" || value.version_id !== version)) return invalid("scope_mismatch");

  if (value.state === "not_captured" && (version === "live" || value.safety_standard !== null || value.nodes.length || value.edges.length)) {
    return invalid();
  }

  const nodeTypes = new Map<string, FuSaNodeType>();
  const nodes = value.nodes.map((node): FuSaNode => {
    if (!isRecord(node) || !FUSA_TYPES.includes(node.type as FuSaNodeType)) return invalid();
    const id = requiredString(node.id);

    if (typeof node.title !== "string") return invalid();
    const out: FuSaNode = {
      id, type: node.type as FuSaNodeType, object_id: requiredUuid(node.object_id),
      reference_id: nullableString(node.reference_id), title: node.title
    };
    if (id !== `${out.type}:${out.object_id}` || nodeTypes.has(id)) return invalid();
    nodeTypes.set(id, out.type);
    if (Object.hasOwn(node, "description")) out.description = nullableString(node.description);
    if (out.type === "requirement") {
      out.spec_object_id = requiredUuid(node.spec_object_id);
      if (out.spec_object_id !== out.object_id) return invalid();
    }
    if (out.type === "assessment") {
      for (const field of assessmentFields) out[field] = nullableString(node[field]);
      out.status = requiredString(node.status);
      out.inputs = stringMap(node.inputs);
    }
    if (includeTargets) out.revision = requiredDigest(node.revision);
    return out;
  });
  const edgeIds = new Set<string>();
  const ownedHazards = new Set<string>();
  const edges = value.edges.map((edge): FuSaEdge => {
    if (!isRecord(edge)) return invalid();
    const id = requiredString(edge.id);
    if (typeof edge.type !== "string" || !Object.hasOwn(edgeEndpoints, edge.type)) return invalid();
    const type = edge.type as EdgeType;
    const [sourceType, targetType] = edgeEndpoints[type];
    const source = requiredString(edge.source), target = requiredString(edge.target);
    if (id !== `${type}:${source}:${target}` || edgeIds.has(id) ||
        nodeTypes.get(source) !== sourceType || nodeTypes.get(target) !== targetType) return invalid();
    if (type === "has_assessment" && source.slice("hazard:".length) !== target.slice("assessment:".length)) return invalid();
    if (type === "contains_hazard") {
      if (ownedHazards.has(target)) return invalid();
      ownedHazards.add(target);
    }
    edgeIds.add(id);
    return { id, type, source, target, ...(includeTargets ? { revision: requiredDigest(edge.revision) } : {}) };
  });
  if (nodes.some(node => node.type === "hazard" && !ownedHazards.has(node.id))) return invalid();
  return {
    schema_version: 1, project_id: project, version_id: version === "live" ? null : version,
    scope: value.scope, state: value.state, safety_standard: nullableString(value.safety_standard), nodes, edges
  };
}
