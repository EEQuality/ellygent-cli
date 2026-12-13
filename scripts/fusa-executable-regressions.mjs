import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const uuid = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const project = uuid(1), baseline = uuid(2), token = "elly_pat_fusa_fixture_123456789";
const item = { id: "item:" + uuid(10), object_id: uuid(10), type: "item", reference_id: "ITEM-1", title: "Water circuit" };
const hazard = { id: "hazard:" + uuid(11), object_id: uuid(11), type: "hazard", reference_id: "HAZ-1", title: "Pressure\x1b[2J rise\n\u202e", description: "During startup" };
const hazard2 = { id: "hazard:" + uuid(12), object_id: uuid(12), type: "hazard", reference_id: "HAZ-2", title: "Sensor fault" };
const assessment = { id: "assessment:" + uuid(11), object_id: uuid(11), type: "assessment", reference_id: null, title: "Risk assessment", standard: "ISO 25119-2:2019", inputs: { severity: "S2", exposure: "E3", controllability: "C2" }, classification: "AgPLr c", classification_kind: "AgPLr", rationale: "Saved engineering rationale", decision: "mitigation_required", status: "saved" };
const goal = { id: "goal:" + uuid(13), object_id: uuid(13), type: "goal", reference_id: "SG-1", title: "Control pressure" };
const req = { id: "requirement:" + uuid(14), object_id: uuid(14), type: "requirement", reference_id: "FSR-1", title: "Monitor pressure", spec_object_id: uuid(14) };
const edge = (type, source, target) => ({ id: [type, source.id, target.id].join(":"), type, source: source.id, target: target.id });
const edges = [
  edge("contains_hazard", item, hazard), edge("contains_hazard", item, hazard2),
  edge("has_assessment", hazard, assessment), edge("mitigated_by", hazard, goal),
  edge("mitigated_by", hazard2, goal), edge("specified_by", goal, req)
];

const folder = await mkdtemp(join(tmpdir(), "fusa-cli-test-"));
const config = join(folder, "config.json");
const requests = [];
let mode = "ok";
const targetRevision = "a".repeat(64), itemRevision = "b".repeat(64), otherRevision = "c".repeat(64);
const submissions = new Map(), comments = new Map();
let writeCount = 0, commentCount = 0;
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const version = url.searchParams.get("version");
  requests.push({ method: request.method, path: url.pathname, project: url.searchParams.get("project"), version, auth: request.headers.authorization });
  response.setHeader("Content-Type", "application/json");
  if (url.pathname === "/api/context/orgs/test-lab/projects") {
    const exact = url.searchParams.get("include_identity") === "1";
    requests.at(-1).exact = exact;
    const row = { identifier: "water-circuit", name: "Water circuit", description: "" };
    response.end(JSON.stringify([exact && mode !== "no_discovery_ids" ? { ...row, project_id: project } : row]));
    return;
  }
  if (url.pathname === "/api/context/projects/" + project + "/versions" ||
      url.pathname === "/api/context/projects/water-circuit/versions") {
    const exact = url.searchParams.get("include_identity") === "1";
    requests.at(-1).exact = exact;
    const rows = [
      { identifier: "main", name: "Live", description: "", type: "live" },
      { identifier: "b1", name: "B1", description: "", type: "baseline" }
    ];
    response.end(JSON.stringify(exact ? rows.map(row => ({ ...row, version_id: row.type === "live" ? null : baseline })) : rows));
    return;
  }
  if (url.pathname === "/api/v1/FuSaGraph/target/") {
    if (mode === "denied_write") { response.writeHead(403).end(JSON.stringify({ detail: token })); return; }
    if (mode === "stale_target" || url.searchParams.get("revision") !== targetRevision ||
        url.searchParams.get("item_revision") !== itemRevision) {
      response.writeHead(409).end(JSON.stringify({ code: "FUSA_TARGET_STALE" })); return;
    }
    const target = url.searchParams.get("target"), itemId = url.searchParams.get("item");
    const scope = version === "live" ? "live" : "baseline";
    response.end(JSON.stringify({
      target_handle: "synthetic.handle",
      project_id: mode === "wrong_target_scope" ? uuid(80) : project,
      scope, version_id: scope === "live" ? null : baseline,
      item_id: itemId, target_id: target
    }));
    return;
  }
  if (url.pathname === "/api/v1/ProjectCollaboration/submission/" && request.method === "GET") {
    const record = submissions.get(request.headers["idempotency-key"]);
    if (!record || url.searchParams.get("project") !== project || url.searchParams.get("kind") !== "requests" ||
        request.headers.authorization !== "Bearer " + token) {
      response.writeHead(404).end("{}"); return;
    }
    response.end(JSON.stringify({ ...record.dto, duplicate: true }));
    return;
  }
  if (url.pathname.endsWith("/comments/") && request.method === "GET") {
    response.end(JSON.stringify({ next_offset: null, results: [...comments.values()].map(row => ({
      ...row.dto, author: "Fixture", channel: "cli", created_at: "2026-12-13T18:30:00Z", redacted_at: null
    })) }));
    return;
  }
  if (url.pathname.startsWith("/api/v1/ProjectCollaboration/") && request.method === "POST") {
    let body = "";
    for await (const chunk of request) body += chunk;
    const data = JSON.parse(body);
    const key = request.headers["idempotency-key"];
    const projectScope = url.searchParams.get("project") === project &&
      url.searchParams.get("kind") === "requests" && url.searchParams.get("version") === null &&
      url.searchParams.get("item") === null;
    if (!projectScope || request.headers["x-ellygent-client"] !== "cli" || request.headers.authorization !== "Bearer " + token ||
        mode === "denied_post") { response.writeHead(403).end(JSON.stringify({ detail: token })); return; }
    if (url.pathname.endsWith("/comments/")) {
      const previous = comments.get(key);
      if (previous && previous.body !== body) { response.writeHead(409).end("{}"); return; }
      if (!previous) {
        commentCount++;
        comments.set(key, { body, dto: { id: uuid(90), parent: data.parent ?? null, text: data.text } });
      }
      response.writeHead(previous ? 200 : 201).end(JSON.stringify(comments.get(key).dto));
      return;
    }
    if (data.target_handle !== "synthetic.handle" || Object.keys(data).sort().join(",") !== "description,target_handle,title") {
      response.writeHead(400).end("{}"); return;
    }
    const old = submissions.get(key);
    if (old && old.body !== body) {
      response.writeHead(409).end(JSON.stringify({ code: "CHANGE_REQUEST_IDEMPOTENCY_CONFLICT" })); return;
    }
    if (!old) {
      writeCount++;
      const dto = {
        id: uuid(55), status: "submitted", application_status: "not_applied", href: "/test/p/water-circuit/change-requests?request=" + uuid(55), target: { project_id: project,
          scope: mode === "submit_baseline" ? "baseline" : "live", version_id: mode === "submit_baseline" ? baseline : null,
          item_id: item.object_id, target_id: assessment.id, revision: targetRevision, item_revision: itemRevision }
      };
      submissions.set(key, { body, dto });
    }
    if (mode === "lost_receipt") { response.destroy(); return; }
    response.writeHead(old ? 200 : 201).end(JSON.stringify({ ...submissions.get(key).dto, duplicate: Boolean(old) }));
    return;
  }
  if (mode === "forbidden" || mode === "missing") {
    response.statusCode = mode === "missing" ? 404 : 403;
    response.end(JSON.stringify({ detail: "Must not print arbitrary server details " + token }));
    return;
  }
  const live = version === "live" || mode === "wrong_scope";
  const payload = {
    schema_version: 1, project_id: mode === "wrong_project" ? uuid(99) : project, version_id: live ? null : baseline,
    scope: live ? "live" : "baseline", state: "available", safety_standard: live ? "IEC 61508" : "ISO 25119",
    nodes: [item, hazard, hazard2, assessment, goal, req], edges,
    irrelevant_server_field: "Never surface raw API data"
  };
  if (mode === "not_captured" || mode === "empty") {
    payload.nodes = []; payload.edges = [];
    if (mode === "not_captured") { payload.state = "not_captured"; payload.safety_standard = null; }
  }
  if (mode === "bad_graph") payload.nodes = [item];
  if (mode === "bad_node_id") payload.nodes = [{ ...item, id: "arbitrary-id" }, ...payload.nodes.slice(1)];
  if (mode === "bad_edge_kind") payload.edges = [edge("unknown_edge", item, hazard), ...edges.slice(1)];
  if (mode === "backward_edge") payload.edges = [edge("contains_hazard", hazard, item), ...edges.slice(1)];
  if (mode === "bad_edge_id") payload.edges = [{ ...edges[0], id: "bad-edge-id" }, ...edges.slice(1)];
  if (mode === "wrong_assessment") payload.edges = edges.map(link => link.type === "has_assessment" ? edge("has_assessment", hazard2, assessment) : link);
  if (mode === "wrong_requirement") payload.nodes = payload.nodes.map(node => node === req ? { ...node, spec_object_id: uuid(30) } : node);
  if (mode === "orphan_hazard") payload.edges = edges.slice(1);
  if (mode === "duplicate_owner") {
    const item2 = { ...item, id: "item:" + uuid(30), object_id: uuid(30) };
    payload.nodes.push(item2);
    payload.edges = [...edges, edge("contains_hazard", item2, hazard)];
  }
  if (mode === "bad_not_captured") payload.state = "not_captured";
  if (mode === "duplicate_reference") payload.nodes = payload.nodes.map(node => node === hazard2 ? { ...node, reference_id: hazard.reference_id } : node);
  if (mode === "manual_sil") {
    payload.nodes = payload.nodes.map(node => node === assessment ? {
      ...node, standard: "IEC 61508", inputs: { determination_method: "Risk graph" },
      classification: "SIL 2", classification_kind: "SIL"
    } : node);
  }
  if (url.searchParams.get("include_targets") === "1" && mode !== "no_revisions") {
    payload.nodes = payload.nodes.map(node => ({ ...node, revision: node.type === "item" ? itemRevision : node.type === "assessment" ? targetRevision : otherRevision }));
    payload.edges = payload.edges.map(link => ({ ...link, revision: otherRevision }));
  }
  response.end(JSON.stringify(payload));
});

function run(args, input = "") {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [resolve(process.env.CLI_ENTRY ?? "dist/index.js"), "--config", config, ...args],
      { env: { ...process.env, ELLYGENT_API_URL: "", ELLYGENT_TOKEN: "" }, stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    let stdout = "", stderr = "";
    child.stdout.on("data", data => stdout += data);
    child.stderr.on("data", data => stderr += data);
    child.on("error", reject);
    const timeout = setTimeout(() => child.kill("SIGKILL"), 8000);
    child.on("close", code => { clearTimeout(timeout); resolveRun({ code, stdout, stderr }); });
  });
}

const args = (view, selector, version = baseline) => [
  "fusa", view, ...(selector ? [selector] : []), "--project", project, "--version", version,
];
function ok(result) {
  assert.equal(result.code, 0, JSON.stringify(result));
  assert.equal(result.stderr, "");
  return result.stdout;
}

try {
  await new Promise((resolveListen, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolveListen); });
  const apiUrl = "http://127.0.0.1:" + server.address().port + "/api";
  await writeFile(config, JSON.stringify({ apiUrl, accessToken: token }), { mode: 0o600 });
  const legacyProjectRun = await run(["context", "projects", "--org", "test-lab", "--json"]);
  assert.equal(legacyProjectRun.code, 0);
  assert.match(legacyProjectRun.stderr, /Loading projects/);
  const legacyProjects = JSON.parse(legacyProjectRun.stdout);
  assert.deepEqual(legacyProjects, [{ identifier: "water-circuit", name: "Water circuit", description: "" }]);
  assert.equal(requests.at(-1).exact, false);
  const scopedProjects = JSON.parse(ok(await run(["context", "projects", "--org", "test-lab", "--show-ids", "--json"])));
  assert.deepEqual(scopedProjects, [{ ...legacyProjects[0], project_id: project }]);
  assert.equal(requests.at(-1).exact, true);
  const legacyVersionRun = await run(["context", "versions", "--project", "water-circuit", "--json"]);
  assert.equal(legacyVersionRun.code, 0);
  assert.match(legacyVersionRun.stderr, /Loading versions/);
  const legacyVersions = JSON.parse(legacyVersionRun.stdout);
  assert.equal(legacyVersions[0].version_id, undefined);
  assert.equal(requests.at(-1).exact, false);
  const scopedVersions = JSON.parse(ok(await run(["context", "versions", "--project", scopedProjects[0].project_id, "--show-ids", "--json"])));
  assert.deepEqual(scopedVersions, legacyVersions.map(row => ({ ...row, version_id: row.type === "live" ? null : baseline })));
  assert.equal(requests.at(-1).exact, true);
  assert.match(ok(await run(["fusa", "tree", "--project", scopedProjects[0].project_id, "--version", scopedVersions[1].version_id])), /Baseline/);
  const discoveryCount = requests.length;
  const inexactVersionDiscovery = await run(["context", "versions", "--project", "water-circuit", "--show-ids", "--json"]);
  assert.equal(inexactVersionDiscovery.code, 3);
  assert.match(inexactVersionDiscovery.stdout + inexactVersionDiscovery.stderr, /provide a project UUID/);
  assert.equal(requests.length, discoveryCount);
  mode = "no_discovery_ids";
  const oldBackend = await run(["context", "projects", "--org", "test-lab", "--show-ids", "--json"]);
  assert.equal(oldBackend.code, 5);
  assert.match(oldBackend.stdout + oldBackend.stderr, /No aliases were substituted/);
  mode = "ok";
  const tree = ok(await run(args("tree")));
  assert.match(tree, /Baseline.*ISO 25119/s);
  assert.match(tree, /SG-1.*\[shared reference\]/);
  assert.match(tree, /HAZ-2.*\[no saved assessment\]/);
  assert.doesNotMatch(tree, /[\x1b\u202e]/);
  assert.deepEqual(requests.at(-1), { method: "GET", path: "/api/v1/FuSaGraph/", project, version: baseline, auth: "Bearer " + token });
  const json = ok(await run([...args("tree"), "--json"]));
  assert.doesNotMatch(json, /[\x1b\u202e]/);
  assert.equal(JSON.parse(json).nodes.find(node => node.id === hazard.id).title, hazard.title);
  assert.equal(JSON.parse(json).irrelevant_server_field, undefined);
  const show = JSON.parse(ok(await run(["--format", "json", ...args("show", assessment.id)])));
  assert.equal(show.view, "show");
  assert.equal(show.focus_id, assessment.id);
  assert.deepEqual(show.nodes.find(node => node.id === assessment.id).inputs, assessment.inputs);
  assert.equal(show.nodes.length, 2);
  assert.match(ok(await run(args("show", assessment.id))), /Saved classification: AgPLr c[\s\S]*Saved engineering rationale/);
  const trace = JSON.parse(ok(await run([...args("trace", "SG-1", "live"), "--json"])));
  assert.equal(trace.version_id, null);
  assert.equal(trace.scope, "live");
  assert.equal(trace.focus_id, goal.id);
  assert.equal(trace.nodes.filter(node => node.id === goal.id).length, 1);
  assert.deepEqual(trace.nodes.map(node => node.type), ["item", "hazard", "hazard", "assessment", "goal", "requirement"]);
  assert.equal(trace.edges.filter(edge => edge.target === goal.id).length, 2);
  const evidence = JSON.parse(ok(await run([...args("trace", assessment.id), "--json"])));
  assert.ok(evidence.nodes.some(node => node.id === req.id));
  assert.ok(!evidence.nodes.some(node => node.id === hazard2.id));
  assert.match(ok(await run(["fusa", "tree", "--project", project, "--version=" + baseline])), /Baseline/);
  mode = "manual_sil";
  assert.match(ok(await run(args("show", assessment.id, "live"))), /Risk graph[\s\S]*SIL 2/);
  mode = "not_captured";
  const before = requests.length;
  assert.match(ok(await run(args("show", "HAZ-1"))), /not captured.*No Live data/);
  assert.equal(requests.length, before + 1);
  assert.equal(requests.at(-1).version, baseline);
  assert.equal(JSON.parse(ok(await run([...args("tree"), "--json"]))).state, "not_captured");
  mode = "empty";
  assert.match(ok(await run(args("tree"))), /No Functional Safety elements/);
  for (const problem of ["wrong_scope", "wrong_project", "bad_graph", "bad_node_id", "bad_edge_kind", "backward_edge", "bad_edge_id", "wrong_assessment", "wrong_requirement", "orphan_hazard", "duplicate_owner", "bad_not_captured", "forbidden", "missing"]) {
    mode = problem;
    const failure = await run([...args("tree"), "--json"]);
    assert.equal(failure.code, problem === "forbidden" ? 2 : 5);
    assert.equal(failure.stdout, "");
    assert.doesNotMatch(failure.stderr, /Must not print|elly_pat_fusa_fixture_123456789/);
    assert.ok(JSON.parse(failure.stderr).error);
  }
  mode = "duplicate_reference";
  const ambiguous = await run(args("show", "HAZ-1"));
  assert.equal(ambiguous.code, 3);
  assert.match(ambiguous.stderr, /Multiple elements/);
  mode = "ok";
  assert.equal(ok(await run([...args("tree"), "--quiet"])), "");
  const reviewGraph = JSON.parse(ok(await run([...args("tree", null, "live"), "--include-targets", "--json"])));
  assert.equal(JSON.parse(ok(await run([...args("tree", null, "live"), "--json"]))).nodes[0].revision, undefined);
  assert.equal(reviewGraph.nodes.find(node => node.id === assessment.id).revision, targetRevision);
  assert.equal(reviewGraph.nodes.find(node => node.id === item.id).revision, itemRevision);
  assert.equal(reviewGraph.edges[0].revision, otherRevision);
  mode = "no_revisions";
  const unready = await run([...args("tree", null, "live"), "--include-targets", "--json"]);
  assert.equal(unready.code, 5);
  assert.equal(unready.stdout, "");
  mode = "ok";
  const requestArgs = (key = uuid(50), selectedVersion = "live") => ["fusa", "propose", assessment.id,
    "--project", project, "--version", selectedVersion, "--item", item.object_id,
    "--revision", targetRevision, "--item-revision", itemRevision, "--idempotency-key", key];
  const proposal = JSON.stringify({ title: "Review exposure rating", description: "Evidence for startup",
    intent: { content: "Re-evaluate exposure.", reason: "New verified duty cycle." } });
  const receipt = JSON.parse(ok(await run(requestArgs(), proposal)));
  assert.equal(receipt.status, "submitted");
  assert.equal(receipt.duplicate, false);
  assert.equal(receipt.application_status, undefined); // Legacy workflow metadata never leaks into the simplified receipt.
  assert.match(receipt.href, /change-requests/);
  assert.equal(receipt.target.target_id, assessment.id);
  const repeated = JSON.parse(ok(await run(requestArgs(), proposal)));
  assert.equal(repeated.id, receipt.id);
  assert.equal(repeated.duplicate, true);
  assert.equal(writeCount, 1);
  assert.match(submissions.get(uuid(50)).body, /Proposed wording|New verified duty cycle/);
  const changed = await run(requestArgs(), JSON.stringify({ title: "Different", description: "Different" }));
  assert.equal(JSON.parse(changed.stderr).error, "IDEMPOTENCY_CONFLICT");
  assert.equal(writeCount, 1);
  mode = "submit_baseline";
  const historical = JSON.parse(ok(await run(requestArgs(uuid(51), baseline), proposal)));
  assert.equal(historical.target.version_id, baseline);
  assert.equal(historical.target.scope, "baseline");
  mode = "lost_receipt";
  const lost = await run(requestArgs(uuid(52)), proposal);
  assert.equal(lost.stdout, "");
  assert.equal(JSON.parse(lost.stderr).error, "SUBMISSION_UNCONFIRMED");
  mode = "stale_target";
  assert.equal(JSON.parse((await run(requestArgs(uuid(52)), proposal)).stderr).error, "FUSA_TARGET_STALE");
  const recovered = JSON.parse(ok(await run(["fusa", "receipt", uuid(52), "--project", project])));
  assert.equal(recovered.id, submissions.get(uuid(52)).dto.id);
  assert.equal(recovered.duplicate, true);
  mode = "ok";
  assert.equal(JSON.parse(ok(await run(requestArgs(uuid(52)), proposal))).duplicate, true);
  const beforeRejects = writeCount;
  for (const [state, code] of [["stale_target", "FUSA_TARGET_STALE"], ["denied_write", "PERMISSION_DENIED"],
    ["denied_post", "PERMISSION_DENIED"], ["wrong_target_scope", "INVALID_RESPONSE"]]) {
    mode = state;
    const failure = await run(requestArgs(uuid(53)), proposal);
    assert.equal(failure.stdout, "");
    assert.equal(JSON.parse(failure.stderr).error, code);
    assert.doesNotMatch(failure.stderr, new RegExp(token));
  }
  mode = "ok";
  assert.equal(writeCount, beforeRejects);
  const originalRequests = requests.length;
  const schema = await run(requestArgs(uuid(53)), JSON.stringify({ title: "bad", description: "bad", patch: {} }));
  assert.equal(JSON.parse(schema.stderr).error, "INVALID_INPUT");
  const oversized = await run(requestArgs(uuid(53)), "A".repeat(96 * 1024 + 1));
  assert.equal(JSON.parse(oversized.stderr).error, "INVALID_INPUT");
  assert.equal(originalRequests, requests.length);
  const commentArgs = ["fusa", "comment", receipt.id, "--project", project, "--idempotency-key", uuid(54)];
  const message = JSON.stringify({ text: "Please include the startup evidence." });
  assert.equal(JSON.parse(ok(await run(commentArgs, message))).duplicate, false);
  assert.equal(JSON.parse(ok(await run(commentArgs, message))).duplicate, true);
  assert.equal(commentCount, 1);
  const discussion = JSON.parse(ok(await run(["fusa", "comments", receipt.id, "--project", project])));
  assert.equal(discussion.request_id, receipt.id);
  assert.equal(discussion.comments.length, 1);
  assert.equal(discussion.comments[0].text, JSON.parse(message).text);
  assert.equal(JSON.parse((await run(commentArgs, JSON.stringify({ text: "Different" }))).stderr).error, "IDEMPOTENCY_CONFLICT");
  const reqCount = requests.length;
  const noVersion = await run(["fusa", "tree", "--project", project, "--json"]);
  assert.equal(noVersion.code, 3);
  assert.equal(noVersion.stdout, "");
  assert.equal(requests.length, reqCount);
  await writeFile(config, JSON.stringify({ apiUrl }));
  const noPat = await run(args("tree"));
  assert.equal(noPat.code, 2);
  assert.equal(noPat.stdout, "");
  assert.equal(requests.length, reqCount);
  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(ok(await run(["--version"])).trim(), version);
  console.log("Functional Safety executable regression checks passed.");
} finally {
  await new Promise(resolveClose => server.close(resolveClose));
  await rm(folder, { recursive: true, force: true });
}
