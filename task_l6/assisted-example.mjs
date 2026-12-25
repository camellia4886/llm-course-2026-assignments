import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkTrace } from "./evaluate.mjs";

// This case is outside the 18 fixed regression cases. Use the saved question
// and prediction, never the answer trace, as input to a fresh replay.
const saved = (name) => JSON.parse(readFileSync(new URL("./trace/assisted/" + name + ".json", import.meta.url), "utf8"));
export function exampleFixture() {
	const question = saved("question");
	const prediction = saved("prediction");
	assert.equal(prediction.interactive, false);
	assert.ok(Date.parse(prediction.recordedAt) <= Date.parse(saved("navigation").recordedAt));
	assert.deepEqual(question, { mode: "sequential", arguments: [
		{ value: { x: 1 } }, { value: "throw" }, { value: 72 }, { value: ["a", "b"] },
	] });
	return { name: "variant", ...question, executed: prediction.executed, failures: prediction.failures };
}

export function checkExample(directory) {
	const read = (name) => JSON.parse(readFileSync(join(directory, name + ".json"), "utf8"));
	const before = read("personal-before/variant");
	const after = read("personal-after/variant");
	const run = read("runs");
	assert.deepEqual([run.reverse.status, run.personalBefore.status, run.apply.status, run.personalAfter.status], [0, 1, 0, 0]);
	assert.deepEqual(after.fixture, exampleFixture());
	checkTrace(after);
	for (const key of ["fixture", "executed", "trace", "modelInputs", "resultMessages", "feedbackText"]) {
		assert.deepEqual(before[key], after[key], key);
	}
	assert.deepEqual(after.executed, after.fixture.executed);
	assert.deepEqual(after.executed, ["call-2", "call-3"]);
	const events = (stage) => after.trace.filter((e) => e.stage === stage);
	assert.deepEqual(events("afterToolCall").map((e) => e.id), after.executed);
	const results = [true, true, false, true].map((error, i) => ({ id: "call-" + (i + 1), error }));
	assert.deepEqual(events("tool_execution_end").map(({ id, error }) => ({ id, error })), results);
	assert.deepEqual(after.resultMessages, results);
	assert.deepEqual(after.modelInputs, [[], results]);
	assert.deepEqual(before.reports, ["call-2"]);
	assert.deepEqual(after.reports, results.filter((e) => e.error).map((e) => e.id));
	assert.deepEqual(after.reports, after.fixture.failures);
	assert.match(after.feedbackText[0], /expected string, got object/);
	assert.equal(after.feedbackText[1], "controlled echo failure");
	assert.equal(after.feedbackText[2], "72");
	assert.match(after.feedbackText[3], /expected string, got array/);
	return { executed: after.executed, oldReports: before.reports, newReports: after.reports };
}
