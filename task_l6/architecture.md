# 同一工具请求的失败怎样留下记录

比较问题为「工具请求在执行前被拒绝时，哪层生成终态，观察者怎样关联调用，后续模型能看到什么」。Pi 由实跑验证，其余三份材料按对应版本静态阅读。

| 系统 | 校验或拒绝入口 | 终态和关联 | 设计含义 |
|---|---|---|---|
| Pi | `prepareToolCall` 在 `validateToolArguments` 失败时返回 `immediate` | 两种调度都发出 `tool_execution_end`，随后按调用 ID 生成错误结果并反馈给下一轮 | 只监听 `afterToolCall` 会漏掉未进入执行体的请求。并发下按 ID 关联可避免将完成顺序误当为请求顺序。 |
| OpenClaw | `validateToolCallForBatchAdmission` 捕获参数错误后调用 `immediateToolArgumentValidationError` | `prepareToolCall` 可使用批次缓存。并发调度按 `errorKind === "argument-validation"` 将未开始的拒绝以 `toolCallId` 向批次生命周期提交 | 执行资格、实现是否启动及批次记录都有对应边界，观测需保留它们的含义。 |
| DeepSeek Harness | `ToolExecutionPipeline.prepare` 装配执行上下文并检查取消及门禁，可能直接返回 `final-result` 或 `post-result` | `BatchSettlement` 在提供日志上下文时把 `tool/result` 与 `tool/call` 的 Session 序号关联，并提交模型结果中的 `callId` 和 `isError` | 插件执行与批次结算分开。带 Session 的路径能同时按调用 ID 和原事件序号追踪。这里比较调度前结算，没有把 DSH 的预处理规则等同于 Pi 的 schema 类型转换。 |
| Claude Code | 课件 P189 所引的历史分析把请求定位到 `QueryEngine`、`query()` 和 `StreamingToolExecutor`，描述执行前校验和权限流程 | Anthropic 的 Hooks reference 给出 `PreToolUse`、`PostToolUseFailure` 与 `PermissionDenied` 的公开边界。执行失败 hook 包含工具输入、错误与 `tool_use_id` | 统计时先区分 hook 的事件范围。文档可核对事件契约，具体 schema 拒绝是否总触发失败 hook 仍需定向实测。 |

## 固定位置

- Pi [参数准备](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L708-L792)、[终态和结果消息](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L922-L953)、[参数转换](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/ai/src/utils/validation.ts)。
- OpenClaw v2026.11.7 [校验入口](https://github.com/openclaw/openclaw/blob/e31bbf056de321127988ec5c1a36ff1b59297de0/packages/agent-core/src/agent-loop.ts#L985-L1065)、[并发拒绝提交](https://github.com/openclaw/openclaw/blob/e31bbf056de321127988ec5c1a36ff1b59297de0/packages/agent-core/src/agent-loop-tool-execution.ts#L330-L357)。
- DeepSeek Harness dsh-v0.2.3-alpha.2 [原生执行插件](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/core/tool-executor-native/src/index.ts)、[流水线准备阶段](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/core/tools/src/pipeline.ts#L191-L234)、[批次结算](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/core/tools/src/batch.ts#L237-L277)。
- Claude Code [v2.1.88 公开历史分析与序列图](https://zhaifeiyue.github.io/papers/ZhaiFeiyue-claude-code-source-code/detail.html)、[Anthropic Hooks reference](https://code.claude.com/docs/en/hooks#posttoolusefailure)。两处材料的版本和可见范围各自标明。
