import type { FuSaEdge, FuSaGraph, FuSaNode } from "../types/fusa.js";
import { ValidationError } from "../errors/EllygentError.js";

const labels = { item: "Item", hazard: "Hazardous event", assessment: "Assessment", goal: "Safety goal", requirement: "Functional safety requirement" } as const;
const relations: Record<string, string> = { contains_hazard: "Event", has_assessment: "Assessment", mitigated_by: "Mitigated by", specified_by: "Specified by" };
const controls = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;
const jsonControls = /[\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

function safe(value: unknown): string {
  if (value == null || value === "") return "Not recorded";
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  return raw.replace(controls, " ").trim() || "Not recorded";
}

export function fusaJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(jsonControls, ch => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
}

function nodeLabel(node: FuSaNode): string {
  const name = node.title ? safe(node.title) : labels[node.type];
  const ref = node.reference_id ? `${safe(node.reference_id)} · ` : "";
  const classification = node.classification != null ? ` [${safe(node.classification)}]` : "";
  return `${ref}${name}${classification} (${safe(node.id)})`;
}

export type FuSaView = "tree" | "show" | "trace";
export type FuSaViewData = FuSaGraph & { view: FuSaView; focus_id: string | null };

function indexEdges(edges: FuSaEdge[], direction: "source" | "target"): Map<string, FuSaEdge[]> {
  const map = new Map<string, FuSaEdge[]>();
  for (const edge of edges) {
    const list = map.get(edge[direction]);
    if (list) list.push(edge);
    else map.set(edge[direction], [edge]);
  }
  return map;
}

export function fusaView(graph: FuSaGraph, view: FuSaView, selector?: string): FuSaViewData {
  if (view === "tree" || graph.state === "not_captured") return { ...graph, view, focus_id: null };
  // Prefer the canonical node ID. A reference ID is accepted only if unique in this graph.
  const exact = graph.nodes.find(node => node.id === selector);
  const matches = exact ? [exact] : graph.nodes.filter(node => node.reference_id === selector);
  if (matches.length !== 1) {
    throw new ValidationError(matches.length
      ? "Multiple elements have that reference ID. Use the node ID shown by 'ellygent fusa tree'."
      : "No element matches that ID in the requested project and version.");
  }
  const focus = matches[0].id;
  const ids = new Set([focus]);
  const edgeIds = new Set<string>();
  const outgoing = indexEdges(graph.edges, "source");
  const incoming = indexEdges(graph.edges, "target");
  const assessmentSources = matches[0].type === "assessment"
    ? (incoming.get(focus) ?? []).filter(edge => edge.type === "has_assessment").map(edge => edge.source)
    : [];
  for (const direction of ["source", "target"] as const) {
    const index = direction === "source" ? outgoing : incoming;
    const pending = direction === "source" && view === "trace" ? [focus, ...assessmentSources] : [focus];
    const visited = new Set<string>();
    while (pending.length) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      for (const edge of index.get(id) ?? []) {
        const next = direction === "source" ? edge.target : edge.source;
        ids.add(next);
        edgeIds.add(edge.id);
        if (view === "trace") pending.push(next);
      }
    }
  }
  // Assessment is a branch of an event, not a parent of its mitigation. Include
  // saved assessment evidence for hazards on the path without pulling sibling hazards.
  if (view === "trace") {
    for (const node of graph.nodes) {
      if (node.type !== "hazard" || !ids.has(node.id)) continue;
      for (const edge of outgoing.get(node.id) ?? []) {
        if (edge.type === "has_assessment") {
          ids.add(edge.target);
          edgeIds.add(edge.id);
        }
      }
    }
  }
  return {
    ...graph, view, focus_id: focus, nodes: graph.nodes.filter(node => ids.has(node.id)),
    edges: graph.edges.filter(edge => edgeIds.has(edge.id))
  };
}

function relationLabel(edge: FuSaEdge): string {
  return Object.hasOwn(relations, edge.type) ? relations[edge.type] : safe(edge.type);
}

export function formatFuSaGraph(graph: FuSaViewData): string {
  const lines = [`Functional Safety · ${graph.scope === "live" ? "Live" : `Baseline ${graph.version_id}`} · Project ${graph.project_id}`];
  if (graph.state === "not_captured") {
    return [...lines, "Functional Safety data was not captured in this baseline. No Live data was used."].join("\n");
  }
  if (graph.safety_standard) lines.push(`Project standard: ${safe(graph.safety_standard)}`);
  if (!graph.nodes.length) return [...lines, "No Functional Safety elements are recorded for this version."].join("\n");

  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  if (graph.view !== "tree" && graph.focus_id) {
    const focus = nodes.get(graph.focus_id)!;
    lines.push("", `${labels[focus.type]}: ${nodeLabel(focus)}`);
    const details = [
      ["Description", "description"], ["Saved standard", "standard"], ["Saved inputs", "inputs"],
      ["Saved classification", "classification"], ["Classification kind", "classification_kind"], ["Decision", "decision"], ["Status", "status"], ["Rationale", "rationale"]
    ];
    for (const [label, key] of details) {
      if (Object.hasOwn(focus, key)) lines.push(`${label}: ${safe(focus[key])}`);
    }
    if (focus.spec_object_id) lines.push(`Specification object: ${safe(focus.spec_object_id)}`);
    lines.push("", graph.view === "show" ? "Direct links" : "Traceability links");
    for (const edge of graph.edges) {
      lines.push(`  ${nodeLabel(nodes.get(edge.source)!)} -- ${relationLabel(edge)} → ${nodeLabel(nodes.get(edge.target)!)}`);
    }
    if (!graph.edges.length) lines.push("  None recorded");
    return lines.join("\n");
  }

  const children = indexEdges(graph.edges, "source");
  const seen = new Set<string>();
  function branch(root: string): void {
    const pending: { id: string; depth: number; edge?: FuSaEdge }[] = [{ id: root, depth: 0 }];
    while (pending.length) {
      const { id, depth, edge } = pending.pop()!;
      const shared = seen.has(id);
      const node = nodes.get(id)!;
      const noAssessment = node.type === "hazard" && !(children.get(id) ?? []).some(next => next.type === "has_assessment");
      lines.push(`${"  ".repeat(Math.min(depth, 8))}${edge ? `${relationLabel(edge)}: ` : ""}${nodeLabel(node)}${shared ? " [shared reference]" : ""}${noAssessment ? " [no saved assessment]" : ""}`);
      if (shared) continue;
      seen.add(id);
      const next = children.get(id) ?? [];
      for (let i = next.length - 1; i >= 0; i--) pending.push({ id: next[i].target, depth: depth + 1, edge: next[i] });
    }
  }
  lines.push("");
  for (const node of graph.nodes) if (node.type === "item" && !seen.has(node.id)) branch(node.id);
  if (seen.size < nodes.size) {
    lines.push("", "Other recorded elements");
    for (const node of graph.nodes) if (!seen.has(node.id)) branch(node.id);
  }
  return lines.join("\n");
}
