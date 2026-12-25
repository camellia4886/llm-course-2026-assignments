import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Compare each observation to the input contract, even when both versions agree.
export function checkTrace(record) {
	const { fixture, trace } = record;
	const ids = fixture.arguments.map((_, i) => "call-" + (i + 1));
	const events = (stage) => trace.filter((e) => e.stage === stage);
	const starts = events("tool_execution_start");
	assert.deepEqual(starts.map((e) => e.id), ids, fixture.name + " request IDs");
	assert.deepEqual(starts.map((e) => e.content), fixture.arguments, fixture.name + " arguments");
	assert.deepEqual(events("execute").map((e) => e.id), record.executed, fixture.name + " execute events");
	assert.deepEqual([...record.executed].sort(), fixture.executed);
	assert.deepEqual(events("afterToolCall").map((e) => e.id).sort(), fixture.executed);
	const ends = events("tool_execution_end");
	assert.equal(ends.length, ids.length);
	const texts = ids.map((id, i) => {
		const end = ends.find((e) => e.id === id);
		assert.ok(end, fixture.name + " missing end " + id);
		assert.equal(end.error, fixture.failures.includes(id));
		const stages = trace.filter((e) => e.id === id).map((e) => e.stage);
		const expected = ["tool_execution_start"];
		if (fixture.gate !== undefined) expected.push("beforeToolCall");
		if (fixture.executed.includes(id)) expected.push("execute", "afterToolCall");
		expected.push("tool_execution_end", "toolResult");
		assert.deepEqual(stages, expected, fixture.name + " stages " + id);
		const text = end.content[0].text;
		assert.equal(typeof text, "string");
		assert.deepEqual(end.content, [{ type: "text", text }]);
		const { value } = fixture.arguments[i];
		const label = fixture.name + " response " + id;
		if (fixture.expectedFeedback) assert.equal(text, fixture.expectedFeedback[i], label);
		else if (fixture.gate && fixture.gate !== "allow") assert.equal(text, "policy blocked " + id, label);
		else if (value === undefined) assert.match(text, /value: missing/, label);
		else if (Array.isArray(value)) assert.match(text, /value: expected string, got array/, label);
		else if (typeof value === "object") assert.match(text, /value: expected string, got object/, label);
		else if (value === "throw") assert.equal(text, "controlled echo failure", label);
		else assert.equal(text, String(value), label);
		return text;
	});
	assert.deepEqual(record.feedbackText, fixture.rounds === 1 ? [] : texts, fixture.name + " feedback order");
}

export function baselineSummary(rows) {
	return rows.filter((r) => r.suite === "baseline").map((r) => ({
		name: r.name, calls: r.requests, executed: r.executed, expectedFailures: r.expected.length,
		before: r.before, after: r.after,
	}));
}

function score(rows, phase) {
	let exactCases = 0, hits = 0, misses = 0, falseAlarms = 0;
	for (const row of rows) {
		const reports = row[phase];
		assert.equal(new Set(reports).size, reports.length);
		const correct = row.expected.filter((id) => reports.includes(id)).length;
		hits += correct;
		misses += row.expected.length - correct;
		falseAlarms += reports.length - correct;
		if (correct === reports.length && correct === row.expected.length) exactCases++;
	}
	return { exactCases, hits, misses, falseAlarms };
}

// The same call ID can occur in different runs. Match results within a case only.
export function evaluate(directory) {
	const suites = [
		["baseline", "", "fixtures.json"],
		["feedback", "feedback-", "feedback-fixtures.json"],
		["personal", "personal-", "personal-fixtures.json"],
		["termination", "termination-", "termination-fixtures.json"],
	];
	const rows = [];
	for (const [suite, prefix, file] of suites) {
		const fixtures = JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")).cases;
		for (const fixture of fixtures) {
			const read = (phase) => JSON.parse(readFileSync(
				join(directory, prefix + phase, fixture.name + ".json"), "utf8",
			));
			const before = read("before");
			const after = read("after");
			for (const field of ["fixture", "executed", "resultMessages", "modelInputs", "feedbackText", "trace"]) {
				assert.deepEqual(before[field], after[field], fixture.name + " " + field);
			}
			assert.deepEqual(after.fixture, fixture);
			checkTrace(after);
			// A terminating batch returns tool results without requesting a second response.
			const results = after.resultMessages;
			const rounds = fixture.rounds ?? 2;
			assert.deepEqual(after.modelInputs, rounds === 1 ? [[]] : [[], results]);
			assert.equal(after.trace.filter((e) => e.stage === "turn_end").length, rounds);
			assert.equal(after.trace.at(-1).stage, "agent_end");
			assert.deepEqual([...after.executed].sort(), fixture.executed);
			assert.deepEqual(results.map((r) => r.id), fixture.arguments.map((_, i) => "call-" + (i + 1)));
			const records = (stage) => after.trace.filter((e) => e.stage === stage)
				.map(({ id, error }) => ({ id, error }));
			assert.deepEqual(records("toolResult"), results);
			assert.deepEqual(records("tool_execution_end").sort((a, b) => a.id.localeCompare(b.id)), results);
			assert.deepEqual(before.reports, records("afterToolCall").filter((e) => e.error).map((e) => e.id).sort());
			assert.equal(results.length, fixture.arguments.length);
			const expected = results.filter((message) => message.error).map((message) => message.id).sort();
			assert.deepEqual(expected, fixture.failures);
			assert.deepEqual(after.reports, expected);
			rows.push({
				suite, name: fixture.name, requests: results.length, executed: after.executed.length, rounds,
				expected, before: before.reports, after: after.reports,
				missed: expected.filter((id) => !before.reports.includes(id)),
				falseAlarms: before.reports.filter((id) => !expected.includes(id)),
			});
		}
	}
	const sum = (fn) => rows.reduce((total, row) => total + fn(row), 0);
	const totals = {
		cases: rows.length, requests: sum((row) => row.requests), executed: sum((row) => row.executed),
		errors: sum((row) => row.expected.length), before: score(rows, "before"), after: score(rows, "after"),
	};
	return { totals, rows };
}
