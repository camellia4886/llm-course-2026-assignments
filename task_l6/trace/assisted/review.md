# L6 模型辅助复验记录

本例由 Codex 先写预测，再查源码和运行。它单独验证第 10 页的技术判断，不计入 18 个固定用例，也不作为学生本人独立作答的凭证。

运行模式　sequential
- call-1  {"value":{"x":1}}
- call-2  {"value":"throw"}
- call-3  {"value":72}
- call-4  {"value":["a","b"]}

预测依据　Codex 辅助预测。对象和双元素数组无法按此处的字符串约束转换，预期第 1、4 条在执行前被拒绝。第 2 条是合法字符串，进入 echo 后按约定抛错。第 3 条的数字 72 能转为字符串，预期返回文本“72”。按顺序模式，旧版只登记 2，修复版应登记 1、2、4，第二轮应收到按 1、2、3、4 排列的四条结果。

源码定位　Pi 的 packages/agent/src/agent-loop.ts 中，executeToolCallsSequential（L540）在 L561 分流即时结果。prepareToolCall（L708）于 L736 调用 validateToolArguments，转换配置见 packages/ai/src/utils/validation.ts L15。执行后的结果由 finalizeExecutedToolCall（L862）处理，两条路径经 emitToolExecutionEnd（L922）和 createToolResultMessage（L933）形成终态和反馈。校验对照点为 task_l6/observer.ts L12。

| 检查项 | 预测 | 实测 | 结果 |
|---|---|---|---|
| 执行体 | call-2、call-3 | call-2、call-3 | 一致 |
| 最终失败 | call-1、call-2、call-4 | call-1、call-2、call-4 | 一致 |

旧版登记　call-2

新版登记　call-1、call-2、call-4

逐步轨迹见 personal-before/variant.json 和 personal-after/variant.json。

结果解释　第 1、4 条在工具启动事件后直接进入错误终态，分别提示 got object 和 got array，均无 execute 或 afterToolCall。第 2 条进入执行体后抛出 controlled echo failure，后置回调能看到它。第 3 条返回文本“72”。旧观测器只见第 2 条，修复版按终态记下 1、2、4。两版的工具执行、反馈顺序和文本逐条相同，预测与实测一致。

## 如何重新核验

在实验材料根目录准备好 README 指定的 Pi 环境，运行 `node replay.mjs pi-l6 ../l6-example --example`。此命令读取 [原始题面](question.json) 和 [运行前预测](prediction.json)，仅将输入与预期传入新夹具。可对照 [源码定位](navigation.json)、[旧版轨迹](personal-before/variant.json) 与 [修复版轨迹](personal-after/variant.json)。重新运行不会覆盖保存的证据。

## 参考评分与局限

以下仅评价示例答案的完整性。独立预测与代码定位参考 9/10，预测正确且可定位到源码，但没有在运行前列出完整事件序列。辅助复验与结果解释参考 9/10，核对了错误归属、执行次数与反馈内容，范围限于一次顺序批次。学生的个人分数仍需根据本人表现核定。
