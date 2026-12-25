# L6 个人验证与技术取舍

单人项目覆盖 Pi 源码走读、受控失败、观测器补丁、回归、架构对读与报告。以下两项验证与其余实验共用真实 Pi 循环和同一重放入口。输入与预期见 [个人夹具](personal-fixtures.json)。四个用例计入[全部 18 个用例](trace/all-results.json)。模型辅助说明见报告第 7 页，个人自评建议见第 10 页。

## 参数类型改变后工具会执行吗

路径从 [prepareToolCall](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L708-L792) 到 validateToolArguments。保留工具名 echo、调用 ID call-1 和顺序模式。预测字符串进入执行体一次，双元素数组在校验阶段退出。

| value | 实际执行 | 后置回调 | 旧版登记 | 修复版登记 |
|---|---:|---:|---|---|
| `"hello,world"` | 1 | 1 | 无 | 无 |
| `["hello","world"]` | 0 | 0 | 无 | call-1 |

数组请求在开始事件后直接出现错误终态。模型下一轮收到 `expected string, got array`。该请求在工具执行前被拒绝。对照见 [字符串](trace/personal-after/scalar.json)、[数组原版](trace/personal-before/array.json)、[数组修复版](trace/personal-after/array.json)。

## 同一批请求重排会怎样

在 [executeToolCallsParallel](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L592-L655) 中准备调用。每批含缺字段、执行抛错、成功和对象类型错误。第二批把首项移动到末尾。两批均预测进入工具 2 次、失败 3 次，下一轮按原请求顺序接收结果。表内数字为 call- 的后缀。

| 条件 | 实际执行 ID | 终态到达顺序 | 旧版失败 ID | 修复版失败 ID | 下一轮消息顺序 |
|---|---|---|---|---|---|
| [order-one](trace/personal-after/order-one.json) | 2、3 | 1、4、2、3 | 2 | 1、2、4 | 1、2、3、4 |
| [order-two](trace/personal-after/order-two.json) | 1、2 | 3、4、1、2 | 1 | 1、3、4 | 1、2、3、4 |

旧版只记录进入执行体后抛错的请求，位置改变时 ID 从 call-2 移到 call-1。修复版在每批记录 3 个错误 ID。每个请求各有一条工具结束事件，返回给模型的四条消息都按请求顺序排列。

## 如果没有第二轮，还能查到失败吗

保持 [观测器](observer.ts) 不变，只在测试夹具中改变前置规则。输入是两条合法的并行请求 echo("A") 和 echo("B")。预期与终止标记见 [termination-fixtures.json](termination-fixtures.json)。下表中的 1 表示对应请求要求终止，0 表示继续。放行组不拒绝请求，其他四组均拒绝两条请求。

| 用例 | 预期轮数 | 实测轮数 | 执行次数 | 返回错误数 | 旧版登记 | 新版登记 |
|---|---:|---:|---:|---:|---:|---:|
| [放行](trace/termination-after/allow.json) | 2 | 2 | 2 | 0 | 0 | 0 |
| [00](trace/termination-after/block-00.json) | 2 | 2 | 0 | 2 | 0 | 2 |
| [10](trace/termination-after/block-10.json) | 2 | 2 | 0 | 2 | 0 | 2 |
| [01](trace/termination-after/block-01.json) | 2 | 2 | 0 | 2 | 0 | 2 |
| [11](trace/termination-after/block-11.json) | 1 | 1 | 0 | 2 | 0 | 2 |

### 怎样从日志回到源码

1. 先读 [prepareToolCall 第 754 行](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L754-L765)。参数合法时仍能被前置规则拒绝。拒绝会生成错误结果，并带上该请求的终止标记。
2. 比较 10 和 11。[shouldTerminateToolBatch 第 690 行](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L690-L692) 要求非空批次中的全部结果都标记终止。10 中只有第一条标记，因此仍有第二轮，01 检查位置是否影响结论。
3. 回到 [第 281 行](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L277-L288)。11 结束循环，仍向结果集写入两条消息。检查 modelInputs 只有一个空数组，resultMessages 中两个 ID 的 error 都为 true。对比 [旧版](trace/termination-before/block-11.json) 和 [修复版](trace/termination-after/block-11.json)，登记从空集合变成两个 ID。

## 三条技术取舍

1. 修正“类型不同就拒绝”的预判。数字 42 可转换，双元素数组触发拒绝。分别用执行计数和下一轮实际反馈判断转换结果。[数字反例](trace/exploration-number.json)
2. 用最终事件的 isError 统计失败。执行后回调缺少校验失败，还可能改写最终状态。比较两版对同一失败 ID 的登记。[最小补丁](observer.patch) · [状态改写对照](trace/feedback-after/revised-status.json)
3. 调用归属按 ID 核对，消息序列按请求顺序核对。并行下的终态到达顺序可变，断言逐 ID 的结束次数、错误集合和返回消息顺序。[测试断言](tool-failure.test.ts)

## 复验

在解压后的实验材料根目录执行 `node replay.mjs pi-l6 l6-replay`，其中 pi-l6 为按 README 安装好依赖的固定源码目录，输出目录使用新名称。运行 `node verify-evidence.mjs` 可离线核对交付包。原始日志见 [修复前 1/4](trace/personal-before.log)、[修复后 4/4](trace/personal-after.log)，完整哈希见 [SHA256SUMS](trace/SHA256SUMS)。

## 独立变体验证

按 [README](README.md) 准备环境，用 `node replay.mjs pi-l6 ../l6-personal --personal` 从附件目录开始。建议预留 6–8 分钟。前 1–2 分钟独立预测并写下理由，随后查源码，重放、核对并解释。输出目录内按以下顺序保留证据。

| 阶段 | 记录 |
|---|---|
| 新输入及独立预测 | question.json、prediction.json |
| 代码定位 | navigation.json |
| 新旧结果 | personal-before/variant.json、personal-after/variant.json、comparison.md |
| 结果解释与两项自评 | review.md |

此项练习与固定回归分开。正式报告中的预设案例用于说明判断方法，独立作答需由本人完成。自评按独立预测与代码定位 10 分、辅助复验与结果解释 10 分汇总。

## 早期辅助复验（数字 72）

Codex 在看到实测结果前保存了[预测](trace/assisted/prediction.json)，再定位代码和运行。此例不计入固定回归。四条请求均按顺序处理。

| 请求 | value | 预期执行 | 实测执行 | 最终反馈 | 旧版登记失败 | 新版登记失败 |
|---|---|---|---|---|---|---|
| call-1 | `{"x":1}` | 否 | 否 | 对象被拒绝 | 否 | 是 |
| call-2 | `"throw"` | 是 | 是 | 执行体抛错 | 是 | 是 |
| call-3 | `72` | 是 | 是 | 文本 `"72"` | 否 | 否 |
| call-4 | `["a","b"]` | 否 | 否 | 数组被拒绝 | 否 | 是 |

第 1、4 条仅有工具开始和结束事件，没有执行后回调。第 2 条已经进入工具，旧版因此能看到错误。修复后登记 3 个失败 ID，下一轮收到的结果与原版一致。详见[实测记录、源码与重放命令](trace/assisted/review.md)。

## 报告第 10 页的验证与自评

[完整记录](trace/review/review.md)包含运行前预测、源码定位、两版轨迹及分项理由。使用 `--review` 重放数字 61 这一组。实际执行的请求是 2、3，失败的是 1、2、4。旧观测器漏掉两个校验错误，修复版完整登记。复核时先用 toolResult 重建失败集合，再与登记编号比对。两条辅助记录的输入顺序和数字不同，失败位置恰好相同，未据此增加固定测试的通过数。

报告列明预测与代码定位 9/10、复验与结果解释 9/10，合计 18/20。由 Codex 协助拟写和运行，分数仍须本人核定。独立作答时可用 `--personal` 生成新条件。
