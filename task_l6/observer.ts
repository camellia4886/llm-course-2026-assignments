import type { ToolCallHooks } from "../src/agent-loop.ts";
import type { AgentEvent } from "../src/types.ts";

/** Keep the final failures of one agent loop, keyed by the model's tool-call ID. */
export function createToolFailureObserver() {
	const failures = new Map<string, string>();
	const hooks: ToolCallHooks = {};

	return {
		hooks,
		onEvent(event: AgentEvent) {
			if (event.type === "tool_execution_end" && event.isError) {
				failures.set(event.toolCallId, event.toolName);
			}
		},
		failures,
	};
}
