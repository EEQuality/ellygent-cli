import type { Command } from "commander";
import { joinApiUrl } from "../api/baseUrl.js";
import { getEffectiveOptions, type CommandContext } from "./shared.js";
import { fusaJson } from "../output/fusaGraph.js";
import { fusaDigest, fusaUuid } from "../types/fusa.js";

type Obj = Record<string, unknown>;
type Selection = {
  project: string; version: string; item: string; target: string; revision: string; itemRevision: string;
};
type Client = { apiUrl: string; token: string };
const root = "v1/ProjectCollaboration/";
const changes = { "X-Ellygent-Client": "cli" };
const uuidString = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const entity = `(?:item|hazard|assessment|goal|requirement):${uuidString}`;
const canonicalTarget = new RegExp(`^(?:${entity}|(?:contains_hazard|has_assessment|mitigated_by|specified_by):${entity}:${entity})$`);
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

class Problem extends Error {
  constructor(readonly code: string, message: string, readonly exitCode = 5) { super(message); }
}
const invalid = (message: string): never => { throw new Problem("INVALID_INPUT", message, 3); };
const uncertain = (): never => { throw new Problem("SUBMISSION_UNCONFIRMED",
  "Ellygent could not confirm submission. Retry the exact same input with the same idempotency key; do not create a new key."); };
const invalidResponse = (): never => { throw new Problem("INVALID_RESPONSE", "Ellygent returned an invalid or mismatched Functional Safety response."); };

function obj(value: unknown): Obj | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Obj : undefined;
}

function uuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !fusaUuid.test(value)) return invalid(`${label} must be an exact UUID.`);
  return value.toLowerCase();
}

function version(value: unknown): string {
  return value === "live" ? value : uuid(value, "--version (or use live)");
}

function digest(value: unknown, label: string): string {
  if (typeof value !== "string" || !fusaDigest.test(value)) {
    return invalid(`${label} must be the exact SHA-256 revision from 'fusa tree --include-targets --json'.`);
  }
  return value;
}

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || [...value].length > max || controls.test(value)) {
    return invalid(`${label} must contain 1–${max} characters of plain text.`);
  }
  return value.trim().replace(/\r\n?/g, "\n");
}

function inputObject(value: unknown, keys: string[]): Obj {
  const input = obj(value);
  if (!input || Object.keys(input).some(key => !keys.includes(key))) {
    return invalid("Provide only the documented prose fields. Schemas, patches, and extra fields are not accepted.");
  }
  return input;
}

async function boundedJson(stream: AsyncIterable<Uint8Array | string>, max: number): Promise<unknown> {
  const parts: Buffer[] = [];
  let count = 0;
  for await (const chunk of stream) {
    const part = Buffer.from(chunk);
    count += part.length;
    if (count > max) throw Error("size");
    parts.push(part);
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts))) as unknown;
}

async function readInput(): Promise<unknown> {
  if (process.stdin.isTTY) return invalid("Pipe JSON to stdin. Use --help for the supported fields.");
  try { return await boundedJson(process.stdin, 96 * 1024); }
  catch { return invalid("Provide valid UTF-8 JSON on stdin (at most 96 KiB)."); }
}

async function client(context: CommandContext): Promise<Client> {
  const config = await context.configStore.load();
  if (!config.apiUrl) return invalid("No Ellygent server configured. Run 'ellygent auth login' first.");
  const url = new URL(config.apiUrl);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))) {
    return invalid("Use HTTPS for the Ellygent server, or an explicit HTTP loopback URL for local testing.");
  }
  if (!config.accessToken || !/^elly_pat_[A-Za-z0-9_-]{16,256}$/.test(config.accessToken)) {
    throw new Problem("PAT_REQUIRED", "Sign in with a project-scoped Ellygent PAT. Writes require collaboration:write.", 2);
  }
  return { apiUrl: config.apiUrl, token: config.accessToken };
}

function locate(base: string, options: Record<string, string>): string {
  return `${base}?${new URLSearchParams(options)}`;
}

async function exchange(client: Client, path: string, key?: string, payload?: Obj): Promise<{ http: number; data: Obj }> {
  const posting = payload !== undefined;
  const headers = new Headers({ ...changes, Authorization: `Bearer ${client.token}`, Accept: "application/json" });
  if (key) headers.set("Idempotency-Key", key);
  if (posting) headers.set("Content-Type", "application/json");
  let result: Response;
  try {
    result = await fetch(joinApiUrl(client.apiUrl, path), {
      headers, method: posting ? "POST" : "GET", signal: AbortSignal.timeout(12_000),
      redirect: "error", cache: "no-store", ...(posting ? { body: JSON.stringify(payload) } : {})
    });
  } catch {
    if (posting) return uncertain();
    throw new Problem("NETWORK_FAILURE", "Could not reach the Ellygent server for Functional Safety collaboration.", 4);
  }
  const status = result.status;
  if (status === 401 || status === 403) throw new Problem("PERMISSION_DENIED", "This PAT is not authorized for the project or requested action.", 2);
  if (status === 404) throw new Problem("NOT_FOUND", "The request, target, or route was not found or is inaccessible.");
  if (posting && (status >= 500 || ![200, 201, 400, 409, 422].includes(status))) return uncertain();
  if (!posting && ![200, 409].includes(status)) {
    throw new Problem("READ_FAILED", "Ellygent could not load the requested Functional Safety evidence or collaboration record.");
  }
  if (status === 400 || status === 422) throw new Problem("SUBMISSION_REJECTED", "Ellygent rejected this submission. Check the input and selected scope.");
  let data: Obj | undefined;
  try {
    const stream = result.body as unknown as AsyncIterable<Uint8Array> | null;
    if (stream) data = obj(await boundedJson(stream, posting ? 96 * 1024 : 512 * 1024));
  } catch { /* Never show raw server payloads. */ }
  if (status === 409) {
    const code = data?.code ?? obj(data?.detail)?.code;
    if (code === "FUSA_TARGET_STALE" || !posting) {
      throw new Problem("FUSA_TARGET_STALE", "The item or target revision changed. Reload the exact graph and review it before proposing again.");
    }
    if (code === "CHANGE_REQUEST_IDEMPOTENCY_CONFLICT" || path.includes("/comments/")) {
      throw new Problem("IDEMPOTENCY_CONFLICT", "That idempotency key was already used for different input.");
    }
    throw new Problem("SUBMISSION_CONFLICT", "Ellygent rejected the selected revision or idempotency key. Inspect the request before retrying.");
  }
  if (!data) return posting ? uncertain() : invalidResponse();
  return { http: status, data };
}

function matchesScope(data: Obj, selection: Selection): boolean {
  return data.project_id === selection.project &&
    data.version_id === (selection.version === "live" ? null : selection.version) &&
    data.scope === (selection.version === "live" ? "live" : "baseline") &&
    data.item_id === selection.item && data.target_id === selection.target;
}

function requestLink(data: Obj): string | undefined {
  if (typeof data.href !== "string" || !data.href.startsWith("/") || data.href.startsWith("//") || controls.test(data.href)) return;
  const url = new URL(data.href, "https://local.invalid");
  if (url.origin === "https://local.invalid" && url.pathname.endsWith("/change-requests") &&
      url.searchParams.get("request") === data.id) return data.href;
}

function exactSavedSelection(data: Obj, project: string): Selection {
  const target = obj(data.target);
  if (!target || target.project_id !== project ||
      (target.scope === "live" ? target.version_id !== null
        : target.scope !== "baseline" || typeof target.version_id !== "string" || !fusaUuid.test(target.version_id)) ||
      typeof target.item_id !== "string" || !fusaUuid.test(target.item_id) ||
      typeof target.target_id !== "string" || !canonicalTarget.test(target.target_id) ||
      typeof target.revision !== "string" || !fusaDigest.test(target.revision) ||
      typeof target.item_revision !== "string" || !fusaDigest.test(target.item_revision)) return invalidResponse();
  return {
    project, version: target.scope === "live" ? "live" : target.version_id as string,
    item: target.item_id, target: target.target_id, revision: target.revision, itemRevision: target.item_revision
  };
}

function readReceipt(data: Obj, selection: Selection, http: number) {
  const target = obj(data.target);
  if (!target || !matchesScope(target, selection) || target.revision !== selection.revision ||
      target.item_revision !== selection.itemRevision || typeof data.id !== "string" || !fusaUuid.test(data.id) ||
      typeof data.status !== "string" || !/^[a-z_]{1,32}$/.test(data.status) ||
      data.duplicate !== (http === 200)) return uncertain();
  return {
    id: data.id, status: data.status, duplicate: data.duplicate,
    ...(requestLink(data) ? { href: requestLink(data) } : {}),
    target: {
      project_id: target.project_id, scope: target.scope, version_id: target.version_id,
      item_id: target.item_id, target_id: target.target_id,
      revision: target.revision, item_revision: target.item_revision
    }
  };
}

function withOptions(fusa: Command, name: string, description: string): Command {
  return fusa.command(name).description(description).option("--project <uuid>", "Exact Ellygent project UUID");
}

function commandOutput(command: Command, action: (options: Obj) => Promise<unknown>): void {
  command.action(async (element: string, _options, leaf: Command) => {
    const options = getEffectiveOptions(leaf);
    try {
      if (options.format !== "json" && !options.json) return invalid("Collaboration commands produce JSON.");
      const result = await action({ ...options, element });
      if (!options.quiet) process.stdout.write(fusaJson(result) + "\n");
    } catch (error) {
      const failure = error instanceof Problem ? error : new Problem("CLI_ERROR", "Unable to use Ellygent Functional Safety collaboration. Check your CLI configuration.", 1);
      process.exitCode = failure.exitCode;
      process.stderr.write(fusaJson({ error: failure.code, message: failure.message, exitCode: failure.exitCode }) + "\n");
    }
  });
}

export function registerFuSaCollaboration(fusa: Command, context: CommandContext): void {
  const propose = withOptions(fusa, "propose", "Submit a change request for an exact Functional Safety element")
    .argument("<target>", "Canonical graph node or relationship ID")
    .option("--version <selector>", "Explicit live or baseline UUID")
    .option("--item <uuid>", "Exact Item Definition UUID, required for shared elements")
    .option("--revision <sha256>", "Target revision from the reviewed graph")
    .option("--item-revision <sha256>", "Item revision from the reviewed graph")
    .option("--idempotency-key <uuid>", "Caller-generated UUID; retain for exact retries")
    .addHelpText("after", '\nPipe {"title":"Short title","description":"Requested change and rationale in plain prose"} on stdin. Optional intent:{content,reason} is folded into the prose.\nOutputs a JSON receipt. Does not edit the linked safety record.');
  commandOutput(propose, async opts => {
    const project = uuid(opts.project, "--project");
    const projectVersion = version(opts.version);
    const item = uuid(opts.item, "--item");
    const key = uuid(opts.idempotencyKey, "--idempotency-key");
    if (typeof opts.element !== "string" || !canonicalTarget.test(opts.element)) {
      return invalid("Use an exact canonical target ID from 'fusa tree --include-targets --json'.");
    }
    const selection: Selection = {
      project, version: projectVersion, item, target: opts.element,
      revision: digest(opts.revision, "--revision"), itemRevision: digest(opts.itemRevision, "--item-revision")
    };
    const input = inputObject(await readInput(), ["title", "description", "intent"]);
    const title = text(input.title, "Title", 160);
    let description = text(input.description, "Description", 5000);
    if (Object.hasOwn(input, "intent")) {
      const intent = inputObject(input.intent, ["content", "reason"]);
      description = text(`${description}\n\nProposed wording: ${text(intent.content, "Proposed wording", 5000)}\n\nReason: ${text(intent.reason, "Reason", 2000)}`, "Combined description", 5000);
    }
    const api = await client(context);
    const projection = await exchange(api, locate("v1/FuSaGraph/target/", {
      project, version: projectVersion, item, target: selection.target,
      revision: selection.revision, item_revision: selection.itemRevision
    }));
    const anchor = projection.data;
    if (!matchesScope(anchor, selection) || typeof anchor.target_handle !== "string" ||
        !/^[A-Za-z0-9_.:-]{1,8192}$/.test(anchor.target_handle)) return invalidResponse();
    const receipt = await exchange(api, locate(root, { kind: "requests", project }), key, {
      title, description, target_handle: anchor.target_handle
    });
    return readReceipt(receipt.data, selection, receipt.http);
  });

  const recover = withOptions(fusa, "receipt", "Recover your existing proposal receipt using its original key")
    .argument("<key>", "Original idempotency UUID");
  commandOutput(recover, async opts => {
    const project = uuid(opts.project, "--project");
    const key = uuid(opts.element, "<key>");
    const result = await exchange(await client(context), locate(`${root}submission/`, { kind: "requests", project }), key);
    return readReceipt(result.data, exactSavedSelection(result.data, project), 200);
  });

  const comment = withOptions(fusa, "comment", "Add a comment or reply on a project change request")
    .argument("<request>", "Exact change request UUID")
    .option("--idempotency-key <uuid>", "Caller-generated UUID; retain for exact retries")
    .addHelpText("after", '\nPipe {"text":"Comment","parent":"OPTIONAL_TOP_LEVEL_COMMENT_UUID"} on stdin. Outputs a JSON receipt.');
  commandOutput(comment, async opts => {
    const project = uuid(opts.project, "--project");
    const request = uuid(opts.element, "<request>");
    const key = uuid(opts.idempotencyKey, "--idempotency-key");
    const input = inputObject(await readInput(), ["text", "parent"]);
    const parent = Object.hasOwn(input, "parent") ? uuid(input.parent, "Parent") : undefined;
    const content = text(input.text, "Comment", 5000);
    const result = await exchange(await client(context), locate(`${root}${request}/comments/`, { kind: "requests", project }), key, {
      text: content, ...(parent ? { parent } : {})
    });
    if (typeof result.data.id !== "string" || !fusaUuid.test(result.data.id) ||
        result.data.parent !== (parent ?? null) || result.data.text !== content) return uncertain();
    return { id: result.data.id, request_id: request, parent: parent ?? null, duplicate: result.http === 200 };
  });

  const listComments = withOptions(fusa, "comments", "Read comments on a project change request")
    .argument("<request>", "Exact change request UUID")
    .option("--offset <number>", "Pagination offset returned as next_offset");
  commandOutput(listComments, async opts => {
    const project = uuid(opts.project, "--project");
    const request = uuid(opts.element, "<request>");
    const offset = opts.offset;
    if (offset !== undefined && (typeof offset !== "string" || !/^\d{1,5}$/.test(offset) || Number(offset) > 10000)) {
      return invalid("--offset must be an integer from 0 to 10000.");
    }
    const response = await exchange(await client(context), locate(`${root}${request}/comments/`, {
      kind: "requests", project, ...(offset ? { offset } : {})
    }));
    const { results, next_offset } = response.data;
    if (!Array.isArray(results) || (next_offset !== null &&
        (typeof next_offset !== "number" || !Number.isSafeInteger(next_offset) || next_offset <= Number(offset ?? 0) || next_offset > 10000))) {
      return invalidResponse();
    }
    return {
      request_id: request, next_offset,
      comments: results.map(result => {
        const row = obj(result);
        if (!row || typeof row.id !== "string" || !fusaUuid.test(row.id) ||
            (row.parent !== null && (typeof row.parent !== "string" || !fusaUuid.test(row.parent))) ||
            (row.text !== null && typeof row.text !== "string") ||
            typeof row.author !== "string" || typeof row.channel !== "string" || typeof row.created_at !== "string") {
          return invalidResponse();
        }
        return { id: row.id, parent: row.parent, text: row.text, author: row.author,
          channel: row.channel, created_at: row.created_at, redacted: Boolean(row.redacted_at) };
      })
    };
  });

}
