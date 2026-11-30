import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { formatBuildBriefCollectionMarkdown, generateBuildBriefs } from "./buildBriefsService.js";

const project = "project-one";
const version = "baseline-v1";
const at = "2026-11-30T12:00:00Z";
const directories: string[] = [];
const active = "When a user completes an exercise during a workout, the workout application shall advance the workout to the next exercise in the workout.";
const complete = "The app advances to the next exercise when the last set is recorded.";
const localIdentity = ["saved-item-1", "private-uuid-1"];

function row(id: string, internal: string, fields: Array<[string, string]>) {
  return { identifier: id, internal_identifier: internal, alternative_identifier: id,
    fields: fields.map(([label, value]) => ({ label, value })) };
}

function section(id: string, ref: string, title: string, type: string, body = "", system = false) {
  return `${system ? "###" : "##"} ${system ? title : `${id} — ${title}`}

<!-- Identifier: ${id} -->

**Reference ID:** ${ref}

**Location:** Project → Specification → ${title}

*${type}*

${body}

---

`;
}

async function setup(options?: { version?: string; relationProject?: string; includeCase?: boolean; explicit?: string; settle?: boolean; mismatchedSummary?: boolean; progression?: boolean; }) {
  const root = await mkdtemp(join(tmpdir(), "ellygent-build-brief-test-"));
  directories.push(root);
  const dir = join(root, ".ellygent");
  await mkdir(join(dir, "requirements"), { recursive: true });
  const all = [
    row(...localIdentity as [string, string], [["Title", "Advance the exercise"], ["Description", options?.explicit || active],
      ["Acceptance criteria", "Exercise B is highlighted."], ["Status", "Draft"]]),
    row("test-ten", "test-private", [["Title", "No test brief"], ["Description", "Test details"], ["Requirement Type", "FUNCTIONAL"]]),
    row("parent-two", "parent-private", [["Title", "Do not include the folder"]]),
    row("unlinked", "unlinked-private", [["Title", "Another requirement"], ["Description", "Saved unrelated description"]]),
  ];
  const relations = [{
    source: "cap-system", source_title: "Track completed sets", source_type: "system_capability", source_reference_code: "CAP-001",
    target: "saved-item-1", target_title: "Advance the exercise", target_type: "requirement_type", target_reference_code: "REQ-002",
    target_internal_identifier: localIdentity[1], relation: "derives", relation_identifier: "saved-relation-id",
  }];
  let spec = "# System Specification\n\n<!-- Identifier: studio-system-spec -->\n\n" +
    section("saved-item-1", "REQ-002", "Advance the exercise", "System Requirement · Draft") +
    section("test-ten", "TEST-002", "No test brief", "Test Case · Draft") +
    section("parent-two", "DIR-001", "Do not include folder", "Folder") +
    section("unlinked", "REQ-001", "Another requirement", "Requirement Type · Draft");
  if (options?.includeCase) {
    all.push(row("scenario", "scenario-private", [["Title", "Follow a workout"], ["Main flow", "1. Open the plan\n2. Start the workout"]]));
    spec += section("scenario", "UC-001", "Follow a workout", "Use Case Type · Draft");
    relations.push({ ...relations[0], source: "scenario", source_title: "Follow a workout", source_type: "use_case_type", source_reference_code: "UC-001" });
  }
  if (options?.progression) {
    all.push(row("terminal-id", "terminal-private", [["Title", "Mark workout complete"], ["Description",
      "When the user completes the final exercise in the workout, the application shall mark the workout complete."]]));
    spec += section("terminal-id", "REQ-003", "Mark workout complete", "System Requirement · Draft");
    relations.push({ ...relations[0], target: "terminal-id", target_reference_code: "REQ-003", target_internal_identifier: "terminal-private" });
  }
  const write = (name: string, content: string | object) => writeFile(join(dir, name), typeof content === "string" ? content : JSON.stringify(content));
  await Promise.all([
    write("manifest.json", {
      schema_version: "2.0", export_layout: "hierarchy_documents", generated_at: at,
      project: { identifier: project, name: "Example Project" }, version: { identifier: version, type: "baseline" },
      relation_count: relations.length,
    }),
    write("work-items.json", { schema_version: "1", project, version: options?.version || version, version_type: "baseline", items: all }),
    write("relations.json", { schema_version: 1, project: options?.relationProject || project, relations }),
    write("requirements/System Spec.md", spec),
    write("system-definition.md", "# System Definition\n\n" +
      section("cap-system", "CAP-001", "Track completed sets", "System Capability",
        options?.settle ? complete : "Track completed sets in the active workout.", true)),
    write("project-summary.md", `# Example Project

- Project: ${options?.mismatchedSummary ? "different" : project}
- Version: ${version} (baseline)
- Generated: ${at}

## Description

Self-directed gym workouts.

## Documents

- More details
`),
  ]);
  return { root, dir };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

describe("offline build briefs", () => {
  it("adds flow drafts for exact saved groups and preserves individual-only Markdown by default", async () => {
    const { root } = await setup({ progression: true });
    const result = await generateBuildBriefs(root);
    expect(result.briefs).toHaveLength(3);
    const flows = result.flows ?? [];
    expect(flows.length).toBeGreaterThan(0);
    const markdown = flows.map(flow => flow.markdown).join("\n");
    expect(markdown).toContain("REQ-002");
    expect(markdown).toContain("REQ-003");
    expect(markdown).toContain("CAP-001");
    expect(markdown).not.toContain("REQ-001");
    expect(markdown).not.toContain("No test brief");
    expect(formatBuildBriefCollectionMarkdown(result)).toMatch(/^# Build briefs\n/);
    expect(formatBuildBriefCollectionMarkdown(result, true)).toMatch(/^# Flow briefs\n/);
    expect(formatBuildBriefCollectionMarkdown(result, true)).not.toContain("Saved unrelated description");
    expect(await generateBuildBriefs(root)).toEqual(result);
  });

  it("does not combine unlinked items or emit singleton flows", async () => {
    const { root } = await setup();
    const result = await generateBuildBriefs(root);
    expect(result.briefs).toHaveLength(2);
    expect(result.flows ?? []).toEqual([]);
  });
  it("imports a portable draft without trusting external scope or replacing grounded checks", async () => {
    const { root, dir } = await setup({ progression: true });
    const path = join(root, "build-flow-brief.json");
    const item = JSON.parse(await readFile(join(dir, "work-items.json"), "utf8")).items.find((x: { identifier: string }) => x.identifier === "terminal-id");
    const terminal = item.fields.find((f: { label: string }) => f.label === "Description").value;
    const artifact = { schema: "ellygent-build-flow-v1", project: { identifier: project }, version: { identifier: version, type: "baseline" },
      draft: { title: "Exercise flow draft", sources: [
        { id: localIdentity[1], reference: "REQ-002", text: active, title: "Unverified title", href: "https://outside.invalid/" },
        { id: "terminal-private", reference: "REQ-003", text: terminal },
      ], context: [{ id: "bad-context", text: "Record from another project" }],
      checks: [{ given: "Alternative", when: "Wrong trigger", then: "Always skip everything", source_ids: [localIdentity[1]], depends_on: ["completion-trigger:"+localIdentity[1]] }],
      decisions: [{ id: "completion-trigger:"+localIdentity[1], source_ids: [localIdentity[1], "terminal-private"],
        question: "Unverified override", workingAnswer: "The user presses Complete." }], workflow: [{ text: "Injected workflow" }] } };
    await writeFile(path, JSON.stringify(artifact));
    const result = await generateBuildBriefs(root, { flowDraft: path });
    expect(result.briefs).toEqual([]);
    expect(result.flows).toHaveLength(1);
    const markdown = result.flows![0].markdown;
    expect(markdown).toContain("Imported draft");
    expect(markdown).toContain("REQ-002 · Advance the exercise");
    expect(markdown).toContain("Exercise B becomes current");
    expect(markdown).toContain("The user presses Complete.");
    expect(markdown).not.toMatch(/Unverified title|Unverified override|Always skip|outside.invalid|another project|Injected workflow/);
    artifact.version.identifier = "unrelated";
    await writeFile(path, JSON.stringify(artifact));
    await expect(generateBuildBriefs(root, {flowDraft:path})).rejects.toThrow("does not match this project's active snapshot");
    artifact.version.identifier = version;
    artifact.draft.sources[0].text = "Modified since this snapshot";
    await writeFile(path, JSON.stringify(artifact));
    await expect(generateBuildBriefs(root, {flowDraft:path})).rejects.toThrow("sources do not match");
    artifact.draft.sources[0].text = active;
    artifact.draft.checks[0].source_ids = ["unlinked-private"];
    await writeFile(path, JSON.stringify(artifact));
    await expect(generateBuildBriefs(root, {flowDraft:path})).rejects.toThrow("invalid scoped review data");
  });

  it("generates one stable brief per saved requirement from the exact baseline; excludes the test and folder", async () => {
    const { root, dir } = await setup();
    const inputs = await readFile(join(dir, "work-items.json"), "utf8");
    const result = await generateBuildBriefs(root);
    expect(result.project).toEqual({ identifier: project, name: "Example Project" });
    expect(result.version).toEqual({ identifier: version, type: "baseline" });
    expect(result.briefs.map(brief => brief.reference)).toEqual(["REQ-001", "REQ-002"]);
    expect(result).toEqual(await generateBuildBriefs(root));
    expect(await readFile(join(dir, "work-items.json"), "utf8")).toBe(inputs);
    const markdown = result.briefs[1].markdown;
    expect(result.briefs[1].key).toMatch(/^work-item-[a-f0-9]{32}$/);
    expect(markdown).toContain("baseline-v1 (baseline)");
    expect(markdown).toContain(at);
    expect(markdown).toContain("CAP-001 · Track completed sets");
    expect(markdown).toContain("Self-directed gym workouts.");
    expect(markdown).toContain(".ellygent/requirements/System Spec.md");
    expect(markdown).toContain("Open. No answer assumed.");
    expect(markdown).toContain("Exercise A is recorded as complete, then Exercise B becomes the active exercise. (source: REQ-002) · Depends on the open decision");
    expect(markdown).toContain("**Saved criterion:** Exercise B is highlighted. (source: REQ-002)");
    expect(markdown).not.toMatch(/private-uuid-1|saved-item-1|saved-relation-id|Draft workflow|No test brief|Saved unrelated description|## Documents/);
    expect(result.briefs[0].markdown).toContain("No acceptance example was inferred");
  });

  it("writes a single human-readable Markdown collection with per-brief sections", async () => {
    const { root } = await setup();
    const result = await generateBuildBriefs(root);
    const markdown = formatBuildBriefCollectionMarkdown(result);
    expect(markdown.match(/^# /gm)).toEqual(["# "]);
    expect(markdown).toContain("**Drafts:** 2");
    expect(markdown).toContain("## Build brief: Another requirement");
    expect(markdown).toContain("## Build brief: Advance the exercise");
    expect(markdown).toContain("### Draft acceptance examples");
  });

  it("includes actual saved Use Case flow and exposes that Use Case as its own brief", async () => {
    const { root } = await setup({ includeCase: true });
    const { briefs } = await generateBuildBriefs(root);
    expect(briefs.map(brief => brief.reference)).toEqual(["REQ-001", "REQ-002", "UC-001"]);
    expect(briefs[1].markdown).toContain("Saved Use Case: UC-001.");
    expect(briefs[1].markdown).toContain("1. Open the plan (source: UC-001)\n2. Start the workout (source: UC-001)");
    expect(briefs[2].markdown).toContain("This work item is a saved Use Case");
  });

  it("does not ask for a settled trigger and retains at most one saved open decision", async () => {
    const settled = await setup({ settle: true });
    expect((await generateBuildBriefs(settled.root)).briefs[1].markdown).not.toContain("## Open decision");
    const explicit = await setup({ explicit: "The system shall advance. TBD: How does it continue? TBD: Can it retry?" });
    const markdown = (await generateBuildBriefs(explicit.root)).briefs[1].markdown;
    expect(markdown.match(/## Open decision\n\n([^\n]+)/)?.[1]).toBe("TBD: How does it continue?");
  });

  it("fails closed when required JSON is from a different version or project", async () => {
    const versionMismatch = await setup({ version: "other" });
    await expect(generateBuildBriefs(versionMismatch.root)).rejects.toThrow("work-items.json does not match");
    const projectMismatch = await setup({ relationProject: "other-project" });
    await expect(generateBuildBriefs(projectMismatch.root)).rejects.toThrow("relations.json does not match");
  });

  it("skips a mismatched summary without pulling unrelated project text", async () => {
    const { root } = await setup({ mismatchedSummary: true });
    const result = await generateBuildBriefs(root);
    expect(result.warnings).toContain("Skipped a project summary that does not match the context project and version.");
    expect(result.briefs[1].markdown).not.toContain("Self-directed gym workouts.");
  });

  it("does not read a symlink in place of the private context's work-item file", async () => {
    const { root, dir } = await setup();
    await rm(join(dir, "work-items.json"));
    const outside = join(root, "outside.json");
    await writeFile(outside, "{}");
    await symlink(outside, join(dir, "work-items.json"));
    await expect(generateBuildBriefs(root)).rejects.toThrow("not a regular file");
  });
});
