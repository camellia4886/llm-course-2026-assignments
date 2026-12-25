# 同一工具请求的失败怎样留下记录

比较问题为「工具请求在执行前被拒绝时，哪层生成终态，观察者怎样关联调用，后续模型能看到什么」。Pi 由实跑验证，其余三份材料按对应版本静态阅读。

| 系统 | 校验或拒绝入口 | 终态和关联 | 设计含义 |
|---|---|---|---|
| Pi | `prepareToolCall` 在 `validateToolArguments` 失败时返回 `immediate` | 两种调度都发出 `tool_execution_end`，随后按调用 ID 生成错误结果并反馈给下一轮 | 只监听 `afterToolCall` 会漏掉未进入执行体的请求。并发下按 ID 关联可避免将完成顺序误当为请求顺序。 |
| OpenClaw | `validateToolCallForBatchAdmission` 捕获参数错误后调用 `immediateToolArgumentValidationError` | `prepareToolCall` 可使用批次缓存。并发调度按 `errorKind === "argument-validation"` 将未开始的拒绝以 `toolCallId` 向批次生命周期提交 | 执行资格、实现是否启动及批次记录都有对应边界，观测需保留它们的含义。 |
| DeepSeek Harness | `ToolExecutionPipeline.prepare` 装配执行上下文并检查取消及门禁，可能直接返回 `final-result` 或 `post-result` | `BatchSettlement` 在提供日志上下文时把 `tool/result` 与 `tool/call` 的 Session 序号关联，并提交模型结果中的 `callId` 和 `isError` | 插件执行与批次结算分开。带 Session 的路径能同时按调用 ID 和原事件序号追踪。这里比较调度前结算，没有把 DSH 的预处理规则等同于 Pi 的 schema 类型转换。 |
| Claude Code | 课件 P189 指定的 Wang Yanshu《工具系统》§1.2–1.3 分列 `inputSchema`、`validateInput` 和 `call`。Liu 等 §4.2 追踪流式工具分派和结果回传 | Anthropic 的 Hooks reference 给出 `PreToolUse`、`PostToolUseFailure` 与 `PermissionDenied` 的公开边界。执行失败 hook 包含工具输入、错误与 `tool_use_id` | 回调按阶段表达事件。针对本题，应像 Pi 一样用指定参数拒绝用例先核对监听覆盖。历史分析和官方文档各自支持架构和接口判断。 |

## 用同一次失败检验取舍

缺少 value 时，Pi 的 [实际请求](trace/after/missing.json) 有开始和结束事件，执行数为零。只问“最终有无失败”，复用终态即可。若要回答“是否允许重试”，还需查明执行是否开始。OpenClaw 的批次准入记录能在这一步提供区分，代价是维护批次状态。若问题变成“重开后这个失败属于哪一条历史”，[两条分支](trace/branches.json)共享 call-1，单独按调用号合并会把另一分支的失败带入当前路径。Pi 此时要沿 parentId 回溯，DSH 的事件序号能提供另一种来源定位，依赖配套的日志上下文。Claude Code 的历史材料支持区分参数校验与执行阶段，不能由此推定某个运行版本一定发出参数失败通知。

## 固定位置

- Pi [参数准备](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L708-L792)、[终态和结果消息](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L922-L953)、[参数转换](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/ai/src/utils/validation.ts)。
- OpenClaw v2026.11.7 [校验入口](https://github.com/openclaw/openclaw/blob/e31bbf056de321127988ec5c1a36ff1b59297de0/packages/agent-core/src/agent-loop.ts#L985-L1065)、[并发拒绝提交](https://github.com/openclaw/openclaw/blob/e31bbf056de321127988ec5c1a36ff1b59297de0/packages/agent-core/src/agent-loop-tool-execution.ts#L330-L357)。
- DeepSeek Harness dsh-v0.2.3-alpha.2 [原生执行插件](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/core/tool-executor-native/src/index.ts)、[流水线准备阶段](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/core/tools/src/pipeline.ts#L191-L234)、[批次结算](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/core/tools/src/batch.ts#L237-L277)。
- Claude Code [Wang Yanshu 第 3 章《工具系统》固定提交](https://raw.githubusercontent.com/catyans/claude-code-source-analysis/80caeac20d00885688cda5b953310da579ac37cb/03%20%E5%B7%A5%E5%85%B7%E7%B3%BB%E7%BB%9F.md)、[Liu 等《Dive into Claude Code》§4.2 和 §16](https://arxiv.org/html/2604.14228v1#S4.SS2)、[Anthropic Hooks reference](https://code.claude.com/docs/en/hooks#posttoolusefailure)。历史材料的快照为 CLI v2.1.88，官方文档用于核对公开契约。任意 schema 拒绝是否触发失败 hook 需要单独实测。
