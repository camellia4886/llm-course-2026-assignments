import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const evidence = fileURLToPath(new URL("./trace/", import.meta.url));
const read = (file) => readFileSync(join(evidence, file));
const json = (file) => JSON.parse(read(file));
const entries = new Map();
for (const line of read("SHA256SUMS").toString().trim().split(/\r?\n/)) {
	const match = /^([a-f0-9]{64})  ([a-z0-9./-]+)$/.exec(line);
	assert.ok(match && !match[2].split("/").includes(".."), "Invalid SHA-256 entry");
	const [, hash, path] = match;
	assert.ok(!entries.has(path), "Duplicate evidence entry: " + path);
	entries.set(path, hash);
}
const files = readdirSync(evidence, { recursive: true, withFileTypes: true })
	.filter((file) => file.isFile())
	.map((file) => join(file.parentPath, file.name).slice(evidence.length).replaceAll("\\", "/"))
	.filter((path) => path !== "SHA256SUMS");
assert.deepEqual(files.sort(), [...entries.keys()].sort(), "Evidence inventory differs");
for (const [file, hash] of entries) {
	assert.equal(createHash("sha256").update(read(file)).digest("hex"), hash, file);
}

const run = json("runs.json");
assert.deepEqual([run.upstream.status, run.before.status, run.after.status], [0, 1, 0]);
const testCounts = ["upstream", "before", "after"].map((name) => {
	const line = read(name + ".log").toString().split("\n").find((row) => /Tests\s+\d/.test(row));
	assert.ok(line, name + " test count");
	return Number(line.match(/(\d+) passed/)?.[1]);
});
assert.deepEqual(testCounts, [40, 3, 7]);
const focused = read("p188-upstream.log").toString();
assert.match(focused, /^Exit: 0$/m);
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
console.log(JSON.stringify({ filesVerified: entries.size, testCounts, totals, feedbackCasesVerified: extra.length, firstDivergence: ["execute", "tool_execution_end"] }, null, 2));
