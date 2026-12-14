# L6 个人验证与技术取舍

单人项目覆盖 Pi 源码走读、受控失败、观测器补丁、回归、架构对读与报告。以下两项验证与其余实验共用真实 Pi 循环和同一重放入口。输入与预期见 [个人夹具](personal-fixtures.json)。四个用例计入[全部 13 个用例](trace/all-results.json)。模型辅助说明见报告第 7 页，个人自评见第 9 页。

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

## 三条技术取舍

1. 修正“类型不同就拒绝”的预判。数字 42 可转换，双元素数组触发拒绝。分别用执行计数和下一轮实际反馈判断转换结果。[数字反例](trace/exploration-number.json)
2. 用最终事件的 isError 统计失败。执行后回调缺少校验失败，还可能改写最终状态。比较两版对同一失败 ID 的登记。[最小补丁](observer.patch) · [状态改写对照](trace/feedback-after/revised-status.json)
3. 调用归属按 ID 核对，消息序列按请求顺序核对。并行下的终态到达顺序可变，断言逐 ID 的结束次数、错误集合和返回消息顺序。[测试断言](tool-failure.test.ts)

## 复验

在解压后的实验材料根目录执行 `node replay.mjs pi-l6 l6-replay`，其中 pi-l6 为按 README 安装好依赖的固定源码目录，输出目录使用新名称。运行 `node verify-evidence.mjs` 可离线核对交付包。原始日志见 [修复前 1/4](trace/personal-before.log)、[修复后 4/4](trace/personal-after.log)，完整哈希见 [SHA256SUMS](trace/SHA256SUMS)。
