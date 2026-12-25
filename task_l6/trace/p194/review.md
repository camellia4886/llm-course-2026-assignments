# P194 个人演示的预测与自评稿

本次由 Codex 在运行前保存预测，随后查找代码并复验。个人独立预测能力尚未通过这次辅助实验验证。以下分数供本人核定。

## 先预测，再定位

[题面](question.json)固定顺序执行。预计第 1、2、3 条进入执行体，第 3、4 条失败。第 1 条可能通过类型转换得到文本，第 2 条已是字符串。第 3 条在执行时抛错，第 4 条缺少必填字段，应在校验时返回。预测旧版只记录第 3 条，修复版同时记录第 4 条。

[预测](prediction.json)与[源码记录](navigation.json)分开保存。Pi 固定提交的 [prepareToolCall](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L708-L792) 在第 736 行校验参数。[顺序调度](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/src/agent-loop.ts#L559-L580)在立即返回时跳过执行及执行后回调，两条路径都发出结束事件。

## 按调用号复验

| 编号 | 输入 | 执行预测／实测 | 实际反馈 | 旧版登记失败 | 新版登记失败 |
|---|---|---|---|---|---|
| 1 | 布尔值 false | 是／是 | 文本 "false" | 否 | 否 |
| 2 | 空字符串 | 是／是 | 长度为零的字符串 | 否 | 否 |
| 3 | "throw" | 是／是 | controlled echo failure | 是 | 是 |
| 4 | 缺少 value | 否／否 | value: missing | 否 | 是 |

[旧版断言](personal-before.log)只登记第 3 条，因漏掉第 4 条退出 1。[修复版断言](personal-after.log)通过，退出 0。对照[旧版轨迹](personal-before/variant.json)与[新版轨迹](personal-after/variant.json)，两版的执行、最终事件、结果消息和下一轮输入均相同。第 2 条与第 4 条说明用值的真假推测字段是否存在会误判。第 3 条与第 4 条说明失败可能发生在执行体内，也可能发生在准备阶段。

## 分项自评稿

- 独立预测与代码定位建议 9/10。预测覆盖了执行、终态和漏记位置，能追到两个分支及共同出口。此项是对答案内容的估分，模型代拟的预测无法证明本人独立作答。
- 辅助复验与解释建议 9/10。按调用号交叉核对回调、终态及下一轮输入，解释了修复前后的差异。本次仅验证顺序模式，未对这组新输入做并行复验。
- 建议合计 18/20。P194 只要求个人部分自评，前 80 分不在此估分范围。

在材料目录运行 `node replay.mjs pi-l6 ../p194-new --p194`。另可用 `--review` 核对[数字 61 的先前验证](../review/review.md)。两者均不计入 18 个固定用例。个人独立作答入口为 `--personal`。
