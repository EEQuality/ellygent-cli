import type { Command } from "commander";
import type { CommandContext } from "../shared.js";
import { getFormatter, requireOption, spin, withErrorHandling } from "../shared.js";
import { ValidationError } from "../../errors/EllygentError.js";
import { printProjectIds } from "./identities.js";
import { outputTable } from "../../utils/formatter.js";

interface ProjectsOptions {
  org?: string;
  showIds?: boolean;
}

export function registerProjectsCommand(program: Command, context: CommandContext): void {
  program
    .command("projects")
    .description("List projects in an organization")
    .option("--org <identifier>", "Organization identifier (slug)")
    .option("--show-ids", "Include exact project UUIDs in JSON")
    .addHelpText('after', `
EXAMPLES
  # List projects in a specific organization
  $ ellygent context projects --org acme-corp

  # List using default organization from config
  $ ellygent config set default-org acme-corp
  $ ellygent context projects

  # List as JSON
  $ ellygent context projects --org acme-corp --json

LEARN MORE
  Documentation: https://www.ellygent.com/cli/docs/commands
  Use 'ellygent context orgs' to list available organizations
`)
    .action(
      withErrorHandling(async (options: ProjectsOptions, command) => {
        const formatter = getFormatter(command);
        const config = await context.configStore.load();
        const org = requireOption(
          options.org || config.defaultOrg,
          "--org",
          "`ellygent config set default-org <identifier>`"
        );
        if (options.showIds) {
          if (formatter.format !== "json") throw new ValidationError("--show-ids only supports JSON output.");
          const selector = org;
          const client = await context.clientFactory.contextClient();
          printProjectIds(await client.listProjects(selector, true));
          return;
        }
        const client = await context.clientFactory.contextClient();
        const projects = await spin("Loading projects", () => client.listProjects(org));
        outputTable(projects, ["identifier", "name", "description"], formatter);
      })
    );
}
