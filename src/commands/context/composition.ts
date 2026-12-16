import { promises as fs } from "node:fs";
import { join, resolve } from "node:path";
import type { Command } from "commander";
import { compositionFunctionLabel, readComposition } from "../../composition.js";
import { getEffectiveOptions, withErrorHandling } from "../shared.js";
import { ValidationError } from "../../errors/EllygentError.js";

export function registerCompositionCommand(program: Command): void {
  program.command("composition")
    .description("Read recorded architecture allocation and specification reuse")
    .option("--workspace <path>", "Workspace with the selected .ellygent context", process.cwd())
    .action(withErrorHandling(async (options: { workspace: string }, command: Command) => {
      const dir = join(await fs.realpath(resolve(options.workspace)), ".ellygent");
      const directory = await fs.lstat(dir);
      if (!directory.isDirectory() || directory.isSymbolicLink())
        throw new ValidationError("The extracted .ellygent context must be a regular directory.");
      const file = join(dir, "manifest.json");
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > 128 * 1024 || await fs.realpath(file) !== file)
        throw new ValidationError("Invalid context manifest. Pull the intended context first.");
      const buf = await fs.readFile(file);
      if (buf.length > 128 * 1024) throw new ValidationError("Invalid context manifest.");
      const m = JSON.parse(buf.toString("utf8"));
      const valid = (v: unknown) => typeof v === "string" && v.trim() && v.length <= 255 && !/[\x00-\x1f\x7f-\x9f]/u.test(v);
      if (!m || !["1", "2.0"].includes(String(m.schema_version)) || !valid(m.project?.identifier) || !valid(m.version?.identifier) || !m.contents || typeof m.contents !== "object" || Array.isArray(m.contents))
        throw new ValidationError("Invalid context manifest. Pull the intended context first.");
      const [architecture_allocation, specification_reuse] = await Promise.all([
        readComposition(dir, m, "architecture_allocation"), readComposition(dir, m, "specification_reuse"),
      ]);
      const effective = getEffectiveOptions(command);
      if (effective.quiet) return;
      if (effective.json || effective.format === "json") {
        console.log(JSON.stringify({ project: m.project.identifier, version: m.version.identifier, architecture_allocation, specification_reuse }, null, 2));
        return;
      }
      console.log(`Context composition · ${m.project.identifier} @ ${m.version.identifier} (recorded snapshot)`);
      for (const [label, data] of [["Architecture allocation", architecture_allocation], ["Specification reuse", specification_reuse]] as const) {
        console.log(label);
        if (data.state !== "captured") console.log(data.state === "not_captured" ? "  Not included in this captured version." : "  Recorded data unavailable. No live data was loaded.");
        else if (!data.rows.length) console.log("  No records in this snapshot.");
        else for (const row of data.rows) console.log(`  ${row.id} · ${row.reference_id ? row.reference_id + " (" + row.title + ")" : row.title}${row.source_specification_title ? " · source: " + row.source_specification_title : ""}${row.source_hierarchy_id ? " · source placement: " + row.source_hierarchy_id : ""}${row.refs.length ? " · " + (label === "Architecture allocation" ? row.refs.map(ref => compositionFunctionLabel(data, ref)) : row.refs).join(" → ") : ""}`);
        if (label === "Architecture allocation" && data.state === "captured") {
          if (data.coverage) {
            console.log(`  Unallocated (${data.coverage.unallocated_function_ids.length}): ${data.coverage.unallocated_function_ids.map(ref => compositionFunctionLabel(data,ref)).join(", ") || "none"}`);
            console.log(`  Shared (${data.coverage.shared_function_ids.length}): ${data.coverage.shared_function_ids.map(ref => compositionFunctionLabel(data,ref)).join(", ") || "none"}`);
          } else console.log("  Allocation coverage not captured.");
        }
      }
    }));
}
