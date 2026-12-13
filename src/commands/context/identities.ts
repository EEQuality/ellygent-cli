import { ApiError, ValidationError } from "../../errors/EllygentError.js";
import { fusaJson } from "../../output/fusaGraph.js";
import { fusaUuid } from "../../types/fusa.js";
import type { ProjectSummary, VersionSummary } from "../../types/context.js";

function isCanonicalUuid(value: unknown): value is string {
  return typeof value === "string" && fusaUuid.test(value) && value === value.toLowerCase();
}

export function exactProjectId(value: string): string {
  if (!fusaUuid.test(value)) throw new ValidationError(
    "With --show-ids, provide a project UUID from 'ellygent context projects --show-ids --org <slug> --json'."
  );
  return value.toLowerCase();
}

function unsupported(): never {
  throw new ApiError(
    "The server did not return exact UUIDs. Check that it supports --show-ids. No aliases were substituted.",
    200, { details: { code: "identity_unavailable" } }
  );
}

export function printProjectIds(rows: ProjectSummary[]): void {
  if (!Array.isArray(rows)) return unsupported();
  const entries = rows.map(row => {
    if (!row || typeof row.identifier !== "string" || typeof row.name !== "string" || typeof row.description !== "string" ||
        !isCanonicalUuid(row.project_id)) return unsupported();
    return { identifier: row.identifier, name: row.name, description: row.description, project_id: row.project_id };
  });
  console.log(fusaJson(entries));
}

export function printVersionIds(rows: VersionSummary[]): void {
  if (!Array.isArray(rows)) return unsupported();
  const entries = rows.map(row => {
    if (!row || typeof row.identifier !== "string" || typeof row.name !== "string" || typeof row.description !== "string" ||
        (row.type === "live" ? row.version_id !== null : row.type !== "baseline" || !isCanonicalUuid(row.version_id))) {
      return unsupported();
    }
    return { identifier: row.identifier, name: row.name, description: row.description, type: row.type, version_id: row.version_id };
  });
  console.log(fusaJson(entries));
}
