import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage, type JsonValue, type Message, type Model } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import { expect, it } from "vitest";
import { runAgentLoop } from "../src/agent-loop.ts";
import type { AgentTool } from "../src/types.ts";
import fixtures from "./fixtures.json" with { type: "json" };
import feedbackFixtures from "./feedback-fixtures.json" with { type: "json" };
import personalFixtures from "./personal-fixtures.json" with { type: "json" };
import terminationFixtures from "./termination-fixtures.json" with { type: "json" };
import { createToolFailureObserver } from "./observer.ts";

const model: Model<"openai-responses"> = {
	id: "mock", name: "mock", api: "openai-responses", provider: "openai",
	baseUrl: "https://example.invalid", reasoning: false, input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 2048,
};
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { ...model.cost, total: 0 } };
const parameters = obj({ value: str() });

type Case = {
	name: string;
	mode: string;
	arguments: { value?: JsonValue }[];
	executed: string[];
	failures: string[];
	gate?: string;
	rounds?: number;
	expectedFeedback?: string[];
	flipFinalStatus?: boolean;
};

function selectCases(suite: string | undefined): Case[] {
	if (suite === "termination") return terminationFixtures.cases;
	if (suite === "personal") return personalFixtures.cases;
	if (suite === "feedback") return feedbackFixtures.cases;
	return fixtures.cases;
}
const cases = selectCases(process.env.L6_SUITE);
it.each(cases)("records final errors for $name", async (fixture) => {
	const observer = createToolFailureObserver();
	const gate = fixture.gate;
	const trace: Array<{ stage: string; id?: string; error?: boolean; content?: unknown }> = [];
	const executed: string[] = [];
	const modelInputs: Array<Array<{ id: string; error: boolean }>> = [];
	const feedbackText: string[] = [];
	const tool: AgentTool<typeof parameters> = {
		name: "echo",
		label: "Echo",
		description: "Echo a string in memory",
		parameters,
		async execute(id, { value }) {
			executed.push(id);
			trace.push({ stage: "execute", id });
			if (value === "throw") throw new Error("controlled echo failure");
			return { content: [{ type: "text", text: value }], details: {} };
		},
	};

	const clock = performance.now();
	const messages = await runAgentLoop(
		[{ role: "user", content: "Run the echo fixture", timestamp: 0 }],
		{ messages: [], tools: [tool] },
		{
			model,
			toolExecution: fixture.mode === "parallel" ? "parallel" : "sequential",
			convertToLlm: (messages) => messages as Message[],
			beforeToolCall: gate !== undefined ? async ({ toolCall }) => {
				const blocked = gate !== "allow";
				const terminate = blocked && gate[Number(toolCall.id.slice(5)) - 1] === "1";
				trace.push({ stage: "beforeToolCall", id: toolCall.id, content: { blocked, terminate } });
				if (blocked) return { block: true, reason: `policy blocked ${toolCall.id}`, terminate };
			} : undefined,
			async afterToolCall(context, signal) {
				trace.push({ stage: "afterToolCall", id: context.toolCall.id, error: context.isError });
				const observed = await observer.hooks.afterToolCall?.(context, signal);
				if ("flipFinalStatus" in fixture && fixture.flipFinalStatus === true) {
					const text = context.isError ? "recovered during review" : "rejected during review";
					return { isError: !context.isError, content: [{ type: "text", text }] };
				}
				return observed;
			},
		},
		(event) => {
			observer.onEvent(event);
			if (event.type === "tool_execution_start") {
				trace.push({ stage: event.type, id: event.toolCallId, content: event.args });
			} else if (event.type === "tool_execution_end") {
				trace.push({ stage: event.type, id: event.toolCallId, error: event.isError, content: event.result.content });
			} else if (event.type === "message_end" && event.message.role === "toolResult") {
				trace.push({ stage: "toolResult", id: event.message.toolCallId, error: event.message.isError });
			} else if (event.type === "turn_end" || event.type === "agent_end") {
				trace.push({ stage: event.type });
			}
		},
		undefined,
		(_model, context) => {
			const first = modelInputs.length === 0;
			for (const message of context.messages) {
				if (message.role === "toolResult") {
					for (const item of message.content) {
						if (item.type === "text") feedbackText.push(item.text);
					}
				}
			}
			modelInputs.push(context.messages.flatMap((message) => message.role === "toolResult"
				? [{ id: message.toolCallId, error: message.isError }] : []));
			const output = createAssistantMessageEventStream();
			const message: AssistantMessage = {
				role: "assistant", api: model.api, provider: model.provider, model: model.id, usage, timestamp: 0,
				content: first ? fixture.arguments.map((args, index) => ({
					type: "toolCall", id: `call-${index + 1}`, name: tool.name, arguments: args,
				})) : [{ type: "text", text: "done" }],
				stopReason: first ? "toolUse" : "stop",
			};
			output.push({ type: "done", reason: first ? "toolUse" : "stop", message });
			return output;
		},
	);

	const resultMessages = messages.flatMap((message) => message.role === "toolResult"
		? [{ id: message.toolCallId, error: message.isError }] : []);
	const capture = process.env.L6_SESSION_DIR;
	if (capture && ["normal", "missing"].includes(fixture.name)) {
		const batch = messages.filter((m) => ["user", "assistant", "toolResult"].includes(m.role)).slice(0, 3);
		expect(batch.map((m) => m.role)).toEqual(["user", "assistant", "toolResult"]);
		writeFileSync(join(capture, `${fixture.name}.json`), JSON.stringify(batch));
	}
	const reports = [...observer.failures.keys()].sort();
	const elapsedMs = Number((performance.now() - clock).toFixed(3));
	const traceDir = process.env.L6_TRACE_DIR;
	if (traceDir) {
		mkdirSync(traceDir, { recursive: true });
		const record = JSON.stringify({
			fixture, executed, reports, resultMessages, modelInputs, elapsedMs, trace, feedbackText,
		}, null, 2);
		writeFileSync(join(traceDir, `${fixture.name}.json`), `${record}\n`);
	}
	expect([...executed].sort()).toEqual(fixture.executed);
	expect(trace.filter((entry) => entry.stage === "tool_execution_end").map((entry) => entry.id).sort())
		.toEqual(fixture.arguments.map((_, index) => `call-${index + 1}`));
	expect(resultMessages).toEqual(fixture.arguments.map((_, index) => {
		const id = `call-${index + 1}`;
		return { id, error: fixture.failures.includes(id) };
	}));
	const rounds = fixture.rounds ?? 2;
	expect(modelInputs).toEqual(rounds === 1 ? [[]] : [[], resultMessages]);
	expect(trace.filter((e) => e.stage === "turn_end")).toHaveLength(rounds);
	expect(trace.at(-1)?.stage).toBe("agent_end");
	if ("gate" in fixture) {
		expect(trace.filter((e) => e.stage === "beforeToolCall").map((e) => e.id)).toEqual(["call-1", "call-2"]);
		expect(trace.filter((e) => e.stage === "afterToolCall").map((e) => e.id).sort()).toEqual(fixture.executed);
		const texts = fixture.gate === "allow" ? ["A", "B"] : ["policy blocked call-1", "policy blocked call-2"];
		expect(feedbackText).toEqual(rounds === 1 ? [] : texts);
	}
	if (process.env.L6_SUITE === "personal") {
		const callbacks = trace.filter((e) => e.stage === "afterToolCall").map((e) => e.id);
		expect(callbacks.sort()).toEqual(fixture.executed);
		if (fixture.name === "array") expect(feedbackText[0]).toContain("expected string, got array");
		if (fixture.name === "scalar") expect(feedbackText).toEqual(["hello,world"]);
	}
	if (fixture.name === "coerced-number") expect(feedbackText).toEqual(["42"]);
	if ("expectedFeedback" in fixture) expect(feedbackText).toEqual(fixture.expectedFeedback);
	expect(reports).toEqual(fixture.failures);
});
