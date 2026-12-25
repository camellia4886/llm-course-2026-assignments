import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { baselineSummary, evaluate } from "./evaluate.mjs";
import { checkExample } from "./assisted-example.mjs";

if (process.argv.length > 3) throw new Error("Usage: node verify-evidence.mjs [FULL_REPLAY_DIRECTORY]");
const archive = fileURLToPath(new URL("./trace/", import.meta.url));
const replay = process.argv[2] === undefined ? null : resolve(process.argv[2]);
const evidence = replay ?? archive;
const read = (file) => readFileSync(join(evidence, file));
const json = (file) => JSON.parse(read(file));
function verifyArchive(directory) {
	const entries = new Map();
	for (const line of readFileSync(join(directory, "SHA256SUMS")).toString().trim().split(/\r?\n/)) {
		const match = /^([a-f0-9]{64})  ([a-z0-9./-]+)$/.exec(line);
		assert.ok(match && !match[2].split("/").includes(".."), "Invalid SHA-256 entry");
		const [, hash, path] = match;
		assert.ok(!entries.has(path), "Duplicate evidence entry: " + path);
		entries.set(path, hash);
	}
	const files = readdirSync(directory, { recursive: true, withFileTypes: true })
		.filter((file) => file.isFile())
		.map((file) => join(file.parentPath, file.name).slice(directory.length).replaceAll("\\", "/"))
		.filter((path) => path !== "SHA256SUMS");
	assert.deepEqual(files.sort(), [...entries.keys()].sort(), "Evidence inventory differs");
	for (const [file, hash] of entries) {
		assert.equal(createHash("sha256").update(readFileSync(join(directory, file))).digest("hex"), hash, file);
	}
	return entries.size;
}
const filesVerified = verifyArchive(archive);
const run = json("runs.json");
assert.deepEqual([run.reverse.status, run.apply.status], [0, 0], "observer.patch");
for (const step of Object.values(run)) assert.ok(Number.isFinite(step.elapsedMs) && step.elapsedMs >= 0);
const exploration = JSON.parse(readFileSync(join(archive, "exploration-number.json"), "utf8"));
assert.deepEqual(exploration.fixture.arguments, [{ value: 42 }]);
assert.deepEqual(exploration.fixture.failures, ["call-1"]);
assert.deepEqual(exploration.executed, ["call-1"]);
assert.deepEqual(exploration.trace.find((e) => e.stage === "tool_execution_end").content, [{ type: "text", text: "42" }]);
assert.equal(run.typecheck.status, 0);
assert.match(read("scoped-typecheck.log").toString(), /tsc --noEmit .*exit 0/);
assert.equal(run.lint.status, 0);
assert.match(read("scoped-lint.log").toString(), /Checked 3 files/);
assert.deepEqual([run.upstream.status, run.before.status, run.after.status], [0, 1, 0]);
const testCounts = ["upstream", "before", "after"].map((name) => {
	const line = read(name + ".log").toString().split("\n").find((row) => /Tests\s+\d/.test(row));
	assert.ok(line, name + " test count");
	return Number(line.match(/(\d+) passed/)?.[1]);
});
assert.deepEqual(testCounts, [40, 3, 7]);
const focused = read("p188-upstream.log").toString();
assert.equal(run.focused.status, 0);
assert.match(focused, /should prepare tool arguments for validation/);
assert.match(focused, /Tests\s+1 passed \| 39 skipped/);
const fixtures = JSON.parse(readFileSync(new URL("./fixtures.json", import.meta.url))).cases;
const totals = { requests: 0, executed: 0, errors: 0, before: 0, after: 0 };
for (const fixture of fixtures) {
	const before = json(`before/${fixture.name}.json`);
	const after = json(`after/${fixture.name}.json`);
	assert.deepEqual(before.fixture, fixture);
	assert.deepEqual(after.fixture, fixture);
	for (const field of ["executed", "trace", "resultMessages", "modelInputs", "feedbackText"]) {
		assert.deepEqual(before[field], after[field], fixture.name + " " + field);
	}
	const errors = after.trace.filter((e) => e.stage === "tool_execution_end" && e.error).map((e) => e.id).sort();
	const hookErrors = before.trace.filter((e) => e.stage === "afterToolCall" && e.error).map((e) => e.id).sort();
	assert.deepEqual(errors, fixture.failures);
	assert.deepEqual(after.reports, errors);
	assert.deepEqual(before.reports, hookErrors);
	assert.deepEqual([...after.executed].sort(), fixture.executed);
	assert.deepEqual(after.modelInputs, [[], after.resultMessages]);
	totals.requests += fixture.arguments.length;
	totals.executed += after.executed.length;
	totals.errors += errors.length;
	totals.before += before.reports.length;
	totals.after += after.reports.length;
}
assert.deepEqual(totals, { requests: 13, executed: 9, errors: 7, before: 3, after: 7 });
const coerced = json("after/coerced-number.json");
assert.deepEqual(coerced.feedbackText, ["42"]);
assert.deepEqual(coerced.trace.find((e) => e.stage === "tool_execution_end").content, [{ type: "text", text: "42" }]);
const normal = json("before/normal.json");
const rejected = json("before/missing.json");
assert.deepEqual(normal.trace.slice(0, 2).map((e) => e.stage), ["tool_execution_start", "execute"]);
assert.deepEqual(rejected.trace.slice(0, 2).map((e) => e.stage), ["tool_execution_start", "tool_execution_end"]);
assert.equal(normal.trace[0].id, rejected.trace[0].id);
assert.match(rejected.trace[1].content[0].text, /value: missing/);
assert.deepEqual([run.feedbackBefore.status, run.feedbackAfter.status], [1, 0]);
const extra = JSON.parse(readFileSync(new URL("./feedback-fixtures.json", import.meta.url))).cases;
for (const fixture of extra) {
	const old = json(`feedback-before/${fixture.name}.json`);
	const fixed = json(`feedback-after/${fixture.name}.json`);
	for (const field of ["fixture", "executed", "trace", "resultMessages", "modelInputs", "feedbackText"]) {
		assert.deepEqual(old[field], fixed[field], fixture.name + " " + field);
	}
	assert.deepEqual(fixed.fixture, fixture);
	assert.deepEqual(fixed.executed, fixture.executed);
	assert.deepEqual(fixed.modelInputs, [[], fixed.resultMessages]);
	assert.deepEqual(fixed.modelInputs[1].filter((m) => m.error).map((m) => m.id), fixture.failures);
	assert.deepEqual(fixed.feedbackText, fixture.expectedFeedback);
	assert.deepEqual(old.reports, ["call-2"]);
	assert.deepEqual(fixed.reports, fixture.failures);
}
assert.deepEqual([run.personalBefore.status, run.personalAfter.status], [1, 0]);
const personal = JSON.parse(readFileSync(new URL("./personal-fixtures.json", import.meta.url))).cases;
assert.deepEqual(personal.map((test) => test.name), ["scalar", "array", "order-one", "order-two"]);
for (const fixture of personal) {
	const before = json(`personal-before/${fixture.name}.json`);
	const after = json(`personal-after/${fixture.name}.json`);
	for (const field of ["fixture", "executed", "trace", "resultMessages", "modelInputs", "feedbackText"]) {
		assert.deepEqual(before[field], after[field], fixture.name + " " + field);
	}
	assert.deepEqual(after.fixture, fixture);
	assert.deepEqual(after.executed, fixture.executed);
	const callbacks = before.trace.filter((event) => event.stage === "afterToolCall");
	assert.deepEqual(callbacks.map((event) => event.id).sort(), fixture.executed);
	assert.deepEqual(before.reports, callbacks.filter((event) => event.error).map((event) => event.id).sort());
	const requests = fixture.arguments.map((_, index) => `call-${index + 1}`);
	const ends = after.trace.filter((event) => event.stage === "tool_execution_end");
	assert.deepEqual(ends.map((event) => event.id).sort(), requests);
	assert.deepEqual(ends.filter((event) => event.error).map((event) => event.id).sort(), fixture.failures);
	assert.deepEqual(after.reports, fixture.failures);
	assert.deepEqual(after.resultMessages, requests.map((id) => ({ id, error: fixture.failures.includes(id) })));
	assert.deepEqual(after.modelInputs, [[], after.resultMessages]);
}
assert.match(json("personal-after/array.json").feedbackText[0], /expected string, got array/);
assert.deepEqual(json("personal-after/scalar.json").feedbackText, ["hello,world"]);
const complete = evaluate(evidence);
assert.deepEqual(complete, json("all-results.json"), "all-results.json differs from the actual traces");
assert.deepEqual(baselineSummary(complete.rows), json("summary.json"), "summary.json differs from the actual traces");
if (replay) {
	assert.deepEqual(complete, JSON.parse(readFileSync(join(archive, "all-results.json"), "utf8")),
		"Fresh results differ from the submitted results");
}
assert.deepEqual([run.terminationBefore.status, run.terminationAfter.status], [1, 0]);
for (const [prefix, count, correct] of [["", 7, 3], ["feedback-", 2, 1], ["personal-", 4, 1], ["termination-", 5, 1]]) {
	const normalized = (phase) => read(prefix + phase + ".log").toString().replace(/\s+/g, " ");
	assert.ok(normalized("before").includes(`Tests ${count - correct} failed | ${correct} passed (${count})`));
	assert.ok(normalized("after").includes(`Tests ${count} passed (${count})`));
}
for (const gate of ["allow", "00", "10", "01", "11"]) {
	const name = gate === "allow" ? gate : "block-" + gate;
	const result = json("termination-after/" + name + ".json");
	assert.equal(result.fixture.gate, gate);
	assert.deepEqual(result.fixture.arguments, [{ value: "A" }, { value: "B" }]);
	assert.equal(result.fixture.mode, "parallel");
	const ids = ["call-1", "call-2"];
	const blocked = gate !== "allow";
	assert.deepEqual(result.executed, blocked ? [] : ids);
	assert.deepEqual(result.reports, blocked ? ids : []);
	assert.equal(result.modelInputs.length, gate === "11" ? 1 : 2);
	assert.deepEqual(result.trace.filter((e) => e.stage === "beforeToolCall"), ids.map((id, index) => ({
		stage: "beforeToolCall", id, content: { blocked, terminate: gate[index] === "1" },
	})));
	const text = blocked ? ids.map((id) => "policy blocked " + id) : ["A", "B"];
	assert.deepEqual(result.trace.filter((e) => e.stage === "tool_execution_end").map((e) => e.content[0].text), text);
	assert.deepEqual(result.feedbackText, gate === "11" ? [] : text);
}
assert.deepEqual(complete.totals, {
	cases: 18, requests: 37, executed: 20, errors: 24,
	before: { exactCases: 6, hits: 6, misses: 18, falseAlarms: 1 },
	after: { exactCases: 18, hits: 24, misses: 0, falseAlarms: 0 },
});
assert.equal(run.session.status, 0);
assert.match(read("session.log").toString(), /Tests\s+1 passed/);
const entries = read("session.jsonl").toString().trim().split(/\r?\n/).map((s) => JSON.parse(s));
assert.equal(entries.length, 5);
assert.equal(new Set(entries.map((e) => e.id)).size, 5);
const views = json("branches.json");
for (const [i, parent] of [null, 0, 1, 0, 3].entries()) {
	assert.equal(entries[i].type, "message");
	assert.ok(typeof entries[i].id === "string" && entries[i].id.length > 0);
	assert.equal(entries[i].parentId, parent === null ? null : entries[parent].id, "session parent at " + i);
}
assert.equal(entries[0].message.role, "user");
assert.equal(entries[0].message.content, "Run the echo fixture");
for (const [view, index, fixture] of [["reopened", 3, "missing"], ["selected", 1, "normal"], ["reloaded", 3, "missing"]]) {
	const path = [entries[0], entries[index], entries[index + 1]];
	const source = json("after/" + fixture + ".json");
	const request = path[1].message;
	const result = path[2].message;
	assert.equal(request.role, "assistant");
	assert.deepEqual(request.content, [{ type: "toolCall", id: "call-1", name: "echo", arguments: source.fixture.arguments[0] }]);
	assert.equal(result.role, "toolResult");
	assert.equal(result.toolName, "echo");
	assert.equal(result.toolCallId, "call-1");
	assert.equal(result.isError, fixture === "missing");
	assert.deepEqual(result.content, [{ type: "text", text: source.feedbackText[0] }]);
	assert.deepEqual(views[view], {
		leaf: path[2].id, ids: path.map((e) => e.id), messages: path.map((e) => e.message),
	}, "session branch " + view);
}
console.log(JSON.stringify({ filesVerified, sessionEntries: entries.length, checkedContexts: 3, fixedCasesSource: replay ?? "archive", testCounts, baseline: totals, allCases: complete.totals, feedbackCasesVerified: extra.length,
	personalCasesVerified: personal.length, archivedExample: checkExample(join(archive, "assisted")),
	reportReview: checkExample(join(archive, "review"), "review"),
	p194: checkExample(join(archive, "p194"), "p194"),
	firstDivergence: ["execute", "tool_execution_end"] }, null, 2));
