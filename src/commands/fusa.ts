import { ContextApiClient } from "../api/contextApiClient.js";
import type { Command } from "commander";
import { ApiError, AuthenticationError, EllygentError, NetworkError, ValidationError } from "../errors/EllygentError.js";
import { formatFuSaGraph, fusaJson, fusaView, type FuSaView } from "../output/fusaGraph.js";
import { decodeFuSaGraph, fusaUuid } from "../types/fusa.js";
import { registerFuSaCollaboration } from "./fusaCollaboration.js";
import { getEffectiveOptions, type CommandContext } from "./shared.js";

function explicitlySet(command: Command, key: string): boolean {
  for (let current: Command | null = command; current; current = current.parent) {
    if (current.getOptionValueSource(key) === "cli") return true;
  }
  return false;
}

function safeError(error: unknown): EllygentError {
  if (error instanceof AuthenticationError) return new AuthenticationError(
    "A valid Ellygent PAT with context read permission is required. Confirm your token and project access."
  );
  if (error instanceof NetworkError) return new NetworkError("Could not reach the configured Ellygent server.");
  if (error instanceof ApiError) {
    const code = error.details?.code;
    if (code === "scope_mismatch" || code === "invalid_graph") return error;
    const status = error.statusCode;
    if (status === 404) return new ApiError(
      "The project or version was not found or is inaccessible. Also check that the server supports Functional Safety traceability.",
      status, { details: { code: "scope_unavailable" } }
    );
    return new ApiError("Ellygent could not load Functional Safety traceability.", status, { details: { code: "server_error" } });
  }
  if (error instanceof ValidationError) return error;
  return new EllygentError("Could not load Functional Safety traceability. Check your CLI configuration.");
}

export function registerFuSaCommands(program: Command, context: CommandContext): void {
  const fusa = program.command("fusa").description("Read Functional Safety traceability and submit change requests");
  registerFuSaCollaboration(fusa, context);

  for (const view of ["tree", "show", "trace"] as const) {
    const command = fusa.command(view)
      .description({
        tree: "List Item Definitions, hazardous events, assessments, safety goals and FSRs",
        show: "Inspect an element and its immediate links",
        trace: "Trace upstream and downstream links from an element"
      }[view])
      .option("--project <uuid>", "Ellygent project UUID (required)")
      .option("--version <selector>", "Explicit live or baseline UUID (required)")
      .option("--include-targets", "Include saved target and item revisions for exact proposals; requires --json")
      .addHelpText("after", "\nDefault output is plain text. Use --json for structured output.\nBaseline reads never fall back to Live.");
    if (view === "tree") command.action((_options, leaf) => run(view, context, leaf));
    else command.argument("<element>", "Canonical node ID or unique reference ID")
      .action((selector: string, _options, leaf) => run(view, context, leaf, selector));
  }
}

async function run(view: FuSaView, context: CommandContext, command: Command, selector?: string): Promise<void> {
  const options = getEffectiveOptions(command) as {
    format?: string; json?: boolean; quiet?: boolean; project?: string; version?: string; includeTargets?: boolean;
  };
  const json = options.json === true || (options.format === "json" && explicitlySet(command, "format"));
  try {
    if (!options.json && explicitlySet(command, "format") && options.format !== "json") {
      throw new ValidationError("Use the default plain text output or --json for Functional Safety commands.");
    }
    if (options.includeTargets && !json) throw new ValidationError("--include-targets requires --json.");
    const project = options.project?.trim().toLowerCase();
    const version = options.version?.trim().toLowerCase();
    if (!project || !fusaUuid.test(project)) {
      throw new ValidationError("Provide an explicit project UUID with --project.");
    }
    if (!version || (version !== "live" && !fusaUuid.test(version))) {
      throw new ValidationError("Provide --version live or an exact baseline UUID.");
    }
    if (view !== "tree" && (!selector?.trim() || selector.length > 512 || /[\x00-\x1f\x7f-\x9f]/u.test(selector))) {
      throw new ValidationError("Provide the element ID displayed by 'ellygent fusa tree'.");
    }
    const config = await context.configStore.load();
    if (!config.apiUrl) throw new ValidationError("No server URL configured. Run 'ellygent auth login' first.");
    if (!config.accessToken) throw new AuthenticationError("No Ellygent PAT configured.");
    const client = new ContextApiClient(config.apiUrl, config.accessToken);
    const data = await client.getFuSaGraph(project, version, options.includeTargets);
    const graph = fusaView(decodeFuSaGraph(data, project, version, options.includeTargets), view, selector?.trim());
    if (!options.quiet) console.log(json ? fusaJson(graph) : formatFuSaGraph(graph));
  } catch (error) {
    const failure = safeError(error);
    process.exitCode = failure.exitCode;
    // Unlike a successful result, an error is diagnostics only. No server bodies or tokens.
    console.error(json ? fusaJson(failure.toJSON()) : `Error: ${failure.message}`);
  }
}
