import type { Command } from "commander";
import type { CommandContext } from "../shared.js";
import { getFormatter, requireOption, spin, withErrorHandling } from "../shared.js";
import { ValidationError } from "../../errors/EllygentError.js";
import { printVersionIds, exactProjectId } from "./identities.js";
import { outputTable } from "../../utils/formatter.js";

interface VersionsOptions {
  project?: string;
  showIds?: boolean;
}

export function registerVersionsCommand(program: Command, context: CommandContext): void {
  program
    .command("versions")
    .description("List versions (live and baselines) for a project")
    .option("--project <identifier>", "Project identifier (alternate ID, or UUID with --show-ids)")
    .option("--show-ids", "Include exact UUIDs in JSON; for versions, --project must be a UUID")
    .addHelpText('after', `
EXAMPLES
  # List versions for a specific project
  $ ellygent context versions --project tractor_control

  # List using default project from config
  $ ellygent config set default-project tractor_control
  $ ellygent context versions

  # List as JSON
  $ ellygent context versions --project tractor_control --json

LEARN MORE
  Documentation: https://www.ellygent.com/cli/docs/commands
  Use 'ellygent context projects' to list available projects
`)
    .action(
      withErrorHandling(async (options: VersionsOptions, command) => {
        const formatter = getFormatter(command);
        if (options.showIds) {
          if (formatter.format !== "json") throw new ValidationError("--show-ids only supports JSON output.");
          const selector = exactProjectId(requireOption(options.project, "--project"));
          const client = await context.clientFactory.contextClient();
          printVersionIds(await client.listVersions(selector, true));
          return;
        }
        const config = await context.configStore.load();
        const project = requireOption(
          options.project || config.defaultProject,
          "--project",
          "`ellygent config set default-project <identifier>`"
        );
        const client = await context.clientFactory.contextClient();
        const versions = await spin("Loading versions", () => client.listVersions(project));
        outputTable(versions, ["identifier", "name", "description", "type"], formatter);
      })
    );
}
