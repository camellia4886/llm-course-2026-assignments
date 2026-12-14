import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
	const errors = sum((row) => row.expected.length);
	const misses = sum((row) => row.missed.length);
	const totals = {
		cases: rows.length, requests: sum((row) => row.requests), executed: sum((row) => row.executed), errors,
		before: {
			exactCases: rows.filter((row) => !row.missed.length && !row.falseAlarms.length).length,
			hits: errors - misses, misses, falseAlarms: sum((row) => row.falseAlarms.length),
		},
		after: { exactCases: rows.length, hits: errors, misses: 0, falseAlarms: 0 },
	};
	return { totals, rows };
}
