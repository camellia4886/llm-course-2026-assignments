import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const lab = fileURLToPath(new URL(".", import.meta.url));
function verify(path) {
	const result = spawnSync(process.execPath, [join(lab, "verify-evidence.mjs"), path], { encoding: "utf8" });
	assert.ifError(result.error);
	return result;
}
function copyRun(t) {
	const dir = mkdtempSync(join(tmpdir(), "L6 replay "));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	// A fresh replay has no archived hashes or auxiliary examples.
	cpSync(join(lab, "trace"), dir, { recursive: true,
		filter: (name) => !/[/\\](assisted|SHA256SUMS|exploration-number\.json|npm-ci\.log)$/.test(name) });
	return dir;
}
function change(dir, path, mutate) {
	const file = join(dir, path);
	const data = JSON.parse(readFileSync(file, "utf8"));
	mutate(data);
	writeFileSync(file, JSON.stringify(data));
}
function reject(path, message) {
	const result = verify(path);
	assert.equal(result.status, 1, result.stdout);
	assert.match(result.stderr, message);
}

test("accept a complete replay under a different directory", (t) => {
	const dir = copyRun(t);
	const result = verify(dir);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(JSON.parse(result.stdout).fixedCasesSource, dir);
});
test("reject an absent directory instead of falling back to archived evidence", (t) => {
	reject(join(copyRun(t), "missing"), /ENOENT/);
});
test("reject the same wrong successful response in both versions", (t) => {
	const dir = copyRun(t);
	for (const version of ["before", "after"]) {
		change(dir, version + "/normal.json", (r) => {
			r.feedbackText = ["wrong"];
			r.trace.find((e) => e.stage === "tool_execution_end").content[0].text = "wrong";
		});
	}
	reject(dir, /normal response call-1/);
});
test("reject an incorrect execution count in the baseline summary", (t) => {
	const dir = copyRun(t);
	change(dir, "summary.json", (rows) => { rows[0].executed = 99; });
	reject(dir, /summary.json differs/);
});
test("reject a missing execution event even when both counters agree", (t) => {
	const dir = copyRun(t);
	for (const version of ["before", "after"]) {
		change(dir, version + "/mixed-parallel.json", (r) => {
			r.trace = r.trace.filter((e) => e.stage !== "execute" || e.id !== "call-3");
		});
	}
	reject(dir, /mixed-parallel execute events/);
});
test("reject a sibling result copied into the selected branch despite equal call IDs", (t) => {
	const dir = copyRun(t);
	change(dir, "branches.json", (views) => {
		views.selected.messages[2] = views.reopened.messages[2];
	});
	reject(dir, /session branch selected/);
});
