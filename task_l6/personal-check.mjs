import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { checkTrace } from "./evaluate.mjs";

const pretty = (ids) => ids.join("、") || "无";
const id = (i) => "call-" + (i + 1);
const equals = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export async function predict(output) {
	const io = createInterface({ input: process.stdin, output: process.stdout, crlfDelay: Infinity });
	const answers = io[Symbol.asyncIterator]();
	const interactive = Boolean(process.stdin.isTTY);
	const save = (name, data) => writeFileSync(join(output, name), data, { flag: "wx" });
	const json = (name, data) => save(name, JSON.stringify(data, null, 2) + "\n");
	async function ask(prompt, parse = (s) => s || null) {
		for (;;) {
			process.stdout.write(prompt + " ");
			const line = await answers.next();
			if (line.done) throw new Error("输入已结束，未完成的回答不会计为个人验证。");
			const value = parse(line.value.trim());
			if (value !== null) return value;
			console.log("输入无效，请按提示重新填写。");
		}
	}

	const rejected = [{}, { value: { x: 1 } }, { value: ["a", "b"] }];
	const first = rejected.splice(randomInt(rejected.length), 1)[0];
	const args = [
		{ value: randomInt(10, 99) }, { value: "throw" }, first,
		randomInt(2) ? { value: "ok" } : rejected[randomInt(rejected.length)],
	];
	for (let i = args.length - 1; i > 0; i--) {
		const j = randomInt(i + 1);
		[args[i], args[j]] = [args[j], args[i]];
	}
	const mode = randomInt(2) ? "parallel" : "sequential";
	const parseIds = (s) => {
		if (s === "无" || s === "0") return [];
		const parts = s.split(/[、,，\s]+/);
		if (!parts.every((part) => /^[1-4]$/.test(part)) || new Set(parts).size !== parts.length) return null;
		return parts.sort().map((part) => "call-" + part);
	};
	const question = { mode, arguments: args };
	json("question.json", question);
	console.log("\nL6 个人验证  ·  " + (mode === "parallel" ? "并行" : "顺序") + "调用 echo");
	console.log("工具要求 value 为字符串，值为 throw 时执行体抛错。请先独立预测，再查源码。");
	console.log("输入调用编号即可，例如 1,3。没有符合项时填 0。记录仅保存到本机。");
	args.forEach((arg, i) => console.log(id(i), JSON.stringify(arg)));
	const prediction = {
		executed: await ask("哪些请求会进入执行体？", parseIds),
		failures: await ask("哪些请求最终会失败？", parseIds),
		reason: await ask("你的预测依据是什么？"),
		recordedAt: new Date().toISOString(),
		interactive,
	};
	json("prediction.json", prediction);
	console.log("预测已保存。现在可以打开 Pi 源码定位。记录保存在", output);
	const source = await ask("负责参数校验或结果反馈的文件和函数是什么？");
	json("navigation.json", { source, recordedAt: new Date().toISOString() });
	// Expected values describe the fixture contract. They are independent of student answers.
	const executed = args.flatMap((arg, i) => ["string", "number"].includes(typeof arg.value) ? [id(i)] : []);
	const failures = args.flatMap((arg, i) => !executed.includes(id(i)) || arg.value === "throw" ? [id(i)] : []);
	const fixture = { name: "variant", mode, arguments: args, executed, failures };

	async function review() {
		const read = (phase) => JSON.parse(readFileSync(join(output, "personal-" + phase, "variant.json"), "utf8"));
		const old = read("before");
		const fixed = read("after");
		assert.deepEqual(fixed.fixture, fixture);
		checkTrace(fixed);
		for (const key of ["fixture", "executed", "trace", "feedbackText", "resultMessages", "modelInputs"]) {
			assert.deepEqual(old[key], fixed[key]);
		}
		assert.deepEqual(old.reports, [id(args.findIndex((arg) => arg.value === "throw"))]);
		assert.deepEqual(fixed.reports, failures);
		const numeric = args.findIndex((arg) => typeof arg.value === "number");
		assert.equal(fixed.feedbackText[numeric], String(args[numeric].value));
		const actual = {
			executed: [...fixed.executed].sort(),
			failures: fixed.resultMessages.filter((r) => r.error).map((r) => r.id),
		};
		const rows = [
			["执行体", prediction.executed, actual.executed],
			["最终失败", prediction.failures, actual.failures],
		].map(([name, predicted, observed]) => [name, pretty(predicted), pretty(observed),
			equals(predicted, observed) ? "一致" : "有差异"]);
		const summary = [
			"# L6 个人验证记录", "",
			interactive ? "个人输入，分数由本人核定。" : "自动化检查记录，不作为个人作答。",
			"", "运行模式　" + mode, ...args.map((arg, i) => "- " + id(i) + "  " + JSON.stringify(arg)),
			"", "预测依据　" + prediction.reason, "", "源码定位　" + source, "",
			"| 检查项 | 预测 | 实测 | 结果 |", "|---|---|---|---|",
			...rows.map((row) => "| " + row.join(" | ") + " |"),
			"", "旧版登记　" + pretty(old.reports), "", "新版登记　" + pretty(fixed.reports),
			"", "逐步轨迹见 personal-before/variant.json 和 personal-after/variant.json。",
		];
		console.log("\n" + summary.join("\n"));
		console.log("请查看两版轨迹中的 execute、afterToolCall、tool_execution_end 及返回结果。");
		save("comparison.md", summary.join("\n") + "\n");
		const explanation = await ask("结合轨迹解释旧版漏记的位置，以及预测与实测的异同。");
		const score = (s) => /^(?:[0-9]|10)$/.test(s) ? Number(s) : null;
		const first = await ask("独立预测与代码定位自评（0–10 整数）", score);
		const second = await ask("辅助复验与结果解释自评（0–10 整数）", score);
		const reason = await ask("给出这两项分数的理由。");
		io.close();
		summary.push("", "结果解释　" + explanation, "", "独立预测与代码定位　" + first + "/10",
			"", "辅助复验与结果解释　" + second + "/10", "", "自评合计　" + (first + second) + "/20",
			"", "评分理由　" + reason);
		save("review.md", summary.join("\n") + "\n");
		console.log("已保存本次记录　" + join(output, "review.md"));
	}
	return { fixture, review };
}
