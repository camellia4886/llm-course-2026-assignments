import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "./evaluate.mjs";
import { exampleFixture, checkExample } from "./assisted-example.mjs";

const example = process.argv.length === 5 && process.argv[4] === "--example";
const personal = example || (process.argv.length === 5 && process.argv[4] === "--personal");
if (process.argv.length !== 4 && !personal) {
	throw new Error("Usage: node replay.mjs PI_SOURCE NEW_OUTPUT_DIRECTORY [--personal | --example]");
}
const pi = resolve(process.argv[2]);
const output = resolve(process.argv[3]);
const pkg = join(pi, "packages", "agent");
const lab = fileURLToPath(new URL(".", import.meta.url));
const manifest = JSON.parse(readFileSync(join(lab, "manifest.json"), "utf8"));
for (const [file, hash] of Object.entries(manifest.sourceSha256)) {
	const source = readFileSync(join(pi, file), "utf8").replaceAll("\r\n", "\n");
	const actual = createHash("sha256").update(source).digest("hex");
	if (actual !== hash) throw new Error("Unexpected Pi source file: " + file);
}
mkdirSync(output);
const session = example
	? { fixture: exampleFixture(), review: () => console.log(checkExample(output)) }
	: personal ? await (await import("./personal-check.mjs")).predict(output) : null;
const staged = mkdtempSync(join(pkg, "course-l6-"));
const inputs = ["fixtures.json", "feedback-fixtures.json", "personal-fixtures.json", "termination-fixtures.json",
	"observer.ts", "tool-failure.test.ts"];
const created = [];
try {
	for (const file of inputs) {
		const dest = join(staged, file);
		copyFileSync(join(lab, file), dest);
		created.push(dest);
	}
	const project = join(staged, "tsconfig.json");
	writeFileSync(project, JSON.stringify({
		extends: "../../../tsconfig.json",
		include: ["observer.ts", "tool-failure.test.ts"],
	}));
	created.push(project);
	if (session) writeFileSync(join(staged, "personal-fixtures.json"), JSON.stringify({ cases: [session.fixture] }));
	replay(project);
} finally {
	for (const path of created) unlinkSync(path);
	rmdirSync(staged);
}
if (session) await session.review();

function run(name, executable, args, cwd, extraEnv = {}) {
	const start = performance.now();
	const result = spawnSync(executable, args, {
		cwd, env: { ...process.env, FORCE_COLOR: "0", ...extraEnv }, encoding: "utf8",
	});
	const elapsedMs = Number((performance.now() - start).toFixed(2));
	const combined = (result.stdout ?? "") + (result.stderr ?? "");
	writeFileSync(join(output, name + ".log"), combined + (result.error?.message ?? ""));
	console.log(name + ": exit=" + result.status + ", " + elapsedMs + " ms");
	return { status: result.status, elapsedMs };
}

function replay(project) {
	const vitest = join(pi, "node_modules", "vitest", "dist", "cli.js");
	const test = relative(pkg, join(staged, "tool-failure.test.ts")).replaceAll("\\", "/");
	const result = {};
	const runTests = (label, files, trace, suite = "original") => run(label, process.execPath,
		[vitest, "run", ...files, "--reporter=verbose"], pkg, { L6_TRACE_DIR: trace, L6_SUITE: suite });
	if (!personal) {
		result.focused = runTests("p188-upstream", ["test/agent-loop.test.ts", "-t", "should prepare tool arguments for validation"], "");
		if (result.focused.status !== 0) throw new Error("P188 reference test failed");
		result.upstream = runTests("upstream", ["test/agent-loop.test.ts"], "");
	}
	const observer = join(staged, "observer.ts");
	const fixed = readFileSync(observer, "utf8").replaceAll("\r\n", "\n");
	writeFileSync(observer, fixed);
	const gitEnv = { GIT_CEILING_DIRECTORIES: pkg };
	const patch = join(lab, "observer.patch");
	result.reverse = run("reverse", "git", ["apply", "--verbose", "--reverse", "--no-index", patch], staged, gitEnv);
	if (result.reverse.status !== 0 || readFileSync(observer, "utf8") === fixed) {
		throw new Error("Could not reconstruct before variant");
	}
	if (!personal) {
		result.before = runTests("before", [test], join(output, "before"));
		result.feedbackBefore = runTests("feedback-before", [test], join(output, "feedback-before"), "feedback");
		result.terminationBefore = runTests("termination-before", [test], join(output, "termination-before"), "termination");
	}
	result.personalBefore = runTests("personal-before", [test], join(output, "personal-before"), "personal");
	result.apply = run("apply", "git", ["apply", "--verbose", "--no-index", patch], staged, gitEnv);
	if (result.apply.status !== 0 || readFileSync(observer, "utf8").replaceAll("\r\n", "\n") !== fixed) {
		throw new Error("Could not apply observer patch");
	}
	result.personalAfter = runTests("personal-after", [test], join(output, "personal-after"), "personal");
	if (personal) {
		writeFileSync(join(output, "runs.json"), JSON.stringify(result, null, 2) + "\n");
		if (result.personalBefore.status !== 1 || result.personalAfter.status !== 0) {
			throw new Error("Unexpected personal test result. Inspect the logs.");
		}
		return;
	}
	result.after = runTests("after", [test], join(output, "after"));
	result.feedbackAfter = runTests("feedback-after", [test], join(output, "feedback-after"), "feedback");
	result.terminationAfter = runTests("termination-after", [test], join(output, "termination-after"), "termination");
	result.typecheck = run("scoped-typecheck", process.execPath,
		[join(pi, "node_modules", "typescript", "bin", "tsc"), "-p", project, "--noEmit", "--pretty", "false"], pi);
	if (result.typecheck.status === 0) {
		writeFileSync(join(output, "scoped-typecheck.log"),
			"tsc --noEmit --pretty false | observer.ts, tool-failure.test.ts | exit 0\n", { flag: "a" });
	}
	// Pi's Biome configuration only includes source and test trees in this package.
	const lintDir = mkdtempSync(join(pkg, "test", "course-l6-"));
	const lintFiles = [];
	try {
		for (const name of ["observer.ts", "tool-failure.test.ts"]) {
			const path = join(lintDir, name);
			copyFileSync(join(staged, name), path);
			lintFiles.push(path);
		}
		result.lint = run("scoped-lint", process.execPath, [
			join(pi, "node_modules", "@biomejs", "biome", "bin", "biome"), "lint",
			...lintFiles.map((path) => relative(pi, path)),
		], pi);
	} finally {
		for (const path of lintFiles) unlinkSync(path);
		rmdirSync(lintDir);
	}
	writeFileSync(join(output, "runs.json"), JSON.stringify(result, null, 2) + "\n");

	const fixtures = JSON.parse(readFileSync(join(lab, "fixtures.json"), "utf8")).cases;
	const summary = fixtures.map(({ name, failures }) => {
		const read = (phase) => JSON.parse(readFileSync(join(output, phase, name + ".json"), "utf8"));
		const before = read("before");
		const after = read("after");
		for (const key of ["executed", "resultMessages", "modelInputs", "trace", "feedbackText"]) {
			if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
				throw new Error(name + ": different underlying trace field " + key);
			}
		}
		return {
			name, calls: before.fixture.arguments.length, executed: before.executed.length,
			expectedFailures: failures.length, before: before.reports, after: after.reports,
		};
	});
	writeFileSync(join(output, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
	if (result.typecheck.status !== 0 || result.lint.status !== 0 || result.upstream.status !== 0 || result.before.status !== 1 || result.after.status !== 0 ||
		result.feedbackBefore.status !== 1 || result.feedbackAfter.status !== 0 ||
		result.personalBefore.status !== 1 || result.personalAfter.status !== 0 ||
		result.terminationBefore.status !== 1 || result.terminationAfter.status !== 0) {
		throw new Error("Unexpected test exit status. Inspect the logs.");
	}
	const evaluation = evaluate(output);
	writeFileSync(join(output, "all-results.json"), JSON.stringify(evaluation, null, 2) + "\n");
	console.log(JSON.stringify(evaluation.totals, null, 2));
}
