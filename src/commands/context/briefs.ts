import type { Command } from "commander";
import { formatBuildBriefCollectionMarkdown, generateBuildBriefs } from "../../services/buildBriefsService.js";
import { getEffectiveOptions, withErrorHandling } from "../shared.js";

export function registerBriefsCommand(program: Command): void {
  program
    .command("briefs")
    .description("Prepare one draft Build Brief per saved requirement or use case in local context")
    .option("--workspace <path>", "Workspace containing a synced .ellygent directory", process.cwd())
    .option("--grouped", "Return only grouped Flow Briefs")
    .option("--flow-draft <path>", "Preview an explicitly selected Flow Brief JSON draft against the saved snapshot")
    .addHelpText("after", `
EXAMPLE
  $ ellygent context briefs --workspace ./engineering-context --json
  $ ellygent context briefs --workspace ./engineering-context --format markdown > BUILD-BRIEFS.md
  $ ellygent context briefs --workspace ./engineering-context --grouped --format markdown > FLOW-BRIEFS.md

Reads the exact project and version from the local Context package.
No credentials, network access, AI provider, or file changes are needed.
Default output is a single JSON object with project, version, briefs and optional flows and warnings.
Use --grouped for grouped Flow Briefs only; JSON includes an explicit empty flows array when none were found.
Use --flow-draft <path> to preview a portable Flow Brief draft. It implies --grouped.
Use --format markdown for a human-readable collection written to stdout.
`)
    .action(withErrorHandling(async (options: { workspace?: string; grouped?: boolean; flowDraft?: string }, command) => {
      const global = getEffectiveOptions(command);
      const format = global.json ? "json" : String(global.format || "json").toLowerCase();
      if (format !== "json" && format !== "markdown" && format !== "md") {
        throw new Error("Build Briefs support --format json or --format markdown.");
      }
      const grouped = Boolean(options.grouped || options.flowDraft);
      const result = await generateBuildBriefs(options.workspace, { flowDraft: options.flowDraft, groupedOnly: grouped });
      if (!global.quiet) {
        const { project, version, flows, warnings } = result;
        const payload = grouped ? { project, version, flows: flows ?? [], ...(warnings ? { warnings } : {}) } : result;
        process.stdout.write(format === "json" ? JSON.stringify(payload) + "\n" : formatBuildBriefCollectionMarkdown(result, grouped));
      }
    }));
}
