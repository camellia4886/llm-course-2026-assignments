import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkTrace } from "./evaluate.mjs";

// The examples are outside the 18 fixed regression cases. Use the saved question
// and prediction, never the answer trace, as input to a fresh replay.
export function exampleFixture(sample = "assisted") {
	assert.ok(["assisted", "review", "p194"].includes(sample));
	const saved = (name) => JSON.parse(readFileSync(new URL("./trace/" + sample + "/" + name + ".json", import.meta.url), "utf8"));
	const question = saved("question");
	const prediction = saved("prediction");
	assert.equal(prediction.interactive, false);
	assert.ok(Date.parse(prediction.recordedAt) <= Date.parse(saved("navigation").recordedAt));
	if (sample === "p194") {
		assert.deepEqual(question, { mode: "sequential", arguments: [{ value: false }, { value: "" }, { value: "throw" }, {}] });
		assert.equal(prediction.author, "Codex");
		return { name: "variant", ...question, executed: prediction.executed, failures: prediction.failures };
	}
	const values = sample === "review"
		? [["a", "b"], "throw", 61, { x: 1 }]
		: [{ x: 1 }, "throw", 72, ["a", "b"]];
	assert.deepEqual(question, { mode: "sequential", arguments: values.map((value) => ({ value })) });
	return { name: "variant", ...question, executed: prediction.executed, failures: prediction.failures };
}

export function checkExample(directory, sample = "assisted") {
	const read = (name) => JSON.parse(readFileSync(join(directory, name + ".json"), "utf8"));
	const before = read("personal-before/variant");
	const after = read("personal-after/variant");
	const run = read("runs");
	assert.deepEqual([run.reverse.status, run.personalBefore.status, run.apply.status, run.personalAfter.status], [0, 1, 0, 0]);
	assert.deepEqual(after.fixture, exampleFixture(sample));
	checkTrace(after);
	for (const key of ["fixture", "executed", "trace", "modelInputs", "resultMessages", "feedbackText"]) {
		assert.deepEqual(before[key], after[key], key);
	}
	assert.deepEqual(after.executed, after.fixture.executed);
	const boundary = sample === "p194";
	assert.deepEqual(after.executed, boundary ? ["call-1", "call-2", "call-3"] : ["call-2", "call-3"]);
	const events = (stage) => after.trace.filter((e) => e.stage === stage);
	assert.deepEqual(events("afterToolCall").map((e) => e.id), after.executed);
	const results = (boundary ? [false, false, true, true] : [true, true, false, true]).map((error, i) => ({ id: "call-" + (i + 1), error }));
	assert.deepEqual(events("tool_execution_end").map(({ id, error }) => ({ id, error })), results);
	assert.deepEqual(after.resultMessages, results);
	assert.deepEqual(after.modelInputs, [[], results]);
	assert.deepEqual(before.reports, boundary ? ["call-3"] : ["call-2"]);
	assert.deepEqual(after.reports, results.filter((e) => e.error).map((e) => e.id));
	assert.deepEqual(after.reports, after.fixture.failures);
	const messages = events("toolResult").map(({ id, error }) => ({ id, error }));
	assert.deepEqual(messages, results);
	assert.deepEqual(events("execute").map((e) => e.id), after.executed);
	const failedIds = messages.filter((m) => m.error).map((m) => m.id);
	assert.deepEqual(failedIds.filter((id) => !before.reports.includes(id)), boundary ? ["call-4"] : ["call-1", "call-4"]);
	return { executed: after.executed, oldReports: before.reports, newReports: after.reports, failedIds };
}
