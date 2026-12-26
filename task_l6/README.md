# L6-P178 智能体系统的代码研读与改造

实验使用 Pi v1.6.0 的真实 `runAgentLoop`。替身模型发出固定的 `echo` 请求。Pi 负责参数准备、校验、工具执行、结束事件和下一轮上下文。补丁只修改课程观测器 `observer.ts`，将失败统计从 `afterToolCall` 移至 `tool_execution_end`。Pi 采用课件指定提交。架构对读见 `architecture.md`。

[Word 报告与图表](https://github.com/camellia4886/llm-course-2026-assignments/tree/main/报告/L6-P178%20智能体系统的代码研读与改造) · [按课件验收](验收索引.md)。离线作业包中的 Word 与实验材料 ZIP 并列存放。

## 个人项目实验总表

我负责源码走读、故障复现、补丁、全部验证和架构比较。Codex 辅助编写和执行测试、整理证据及起草报告。所有实验共用一次重放流程。

| 实验 | 每版请求 | 进入执行体 | 最终失败 | 旧版通过 | 修复版通过 |
|---|---:|---:|---:|---:|---:|
| 基础回归 | 13 | 9 | 7 | 3/7 | 7/7 |
| 反馈改写 | 4 | 4 | 2 | 1/2 | 2/2 |
| 参数边界及并行顺序 | 10 | 5 | 7 | 1/4 | 4/4 |
| 前置拒绝与批次终止 | 10 | 2 | 8 | 1/5 | 5/5 |
| 合计 | 37 | 20 | 24 | 6/18 | 18/18 |

[总表与逐例明细](trace/all-results.json)按实验组、用例和调用 ID 匹配。逐例核对夹具预期、工具终态和循环返回结果。存在下一轮时再核对模型输入。旧版正确记录 6 次，漏记 9 次参数拒绝、8 次前置拒绝和 1 次被回调改写的失败，另误报 1 次。修复版正确记录 24 次，漏报和误报均为 0。两版底层执行与反馈轨迹相同。上游测试另计，P188 单独筛选的用例已包含在 40 项中。另有 P187 会话重开 1 项，复用原先两条输出。

## 快速验收

解压实验材料，在含有 `replay.mjs` 的目录执行。仅核对随包材料或测试校验程序时，只需 Node.js。

| 目的 | 命令 | 成功标志 |
|---|---|---|
| 离线核对随包证据 | `node verify-evidence.mjs` | fixedCasesSource 为 archive，18 例通过，附加示例单列 |
| 重放全部固定用例 | `node replay.mjs pi-l6 l6-replay` | 按后文准备 Pi，指定新输出目录，整体退出码为 0 |
| 核对刚生成的结果 | `node verify-evidence.mjs l6-replay` | fixedCasesSource 显示实际目录，逐例结果与提交记录一致 |
| 检查校验程序 | `node --test verify-evidence.test.mjs` | 6 项通过，单独统计 |

指定目录后会读取该目录中的固定用例、日志和两份汇总。随包文件的哈希、探索反例及辅助示例仍从 trace 读取。计时和临时目录名允许变化。路径不存在、执行事件丢失、两版同时返回错误文本或基础汇总与轨迹不符都会导致校验失败。自测只修改临时副本，结果见 [测试日志](trace/verifier-tests.log)。

## P187 会话重开与分支选择

同一个 `node replay.mjs pi-l6 l6-replay` 入口会自动运行 [session.test.ts](session.test.ts)。它复用修复版 normal 与 missing 从 `runAgentLoop` 返回的用户消息、工具请求和工具结果。只截取到工具结果为止，省去最后的助手结束语。没有新增推理、请求或失败计数。测试在临时目录中调用真实的 SessionManager，材料保留 [5 条 JSONL 消息](trace/session.jsonl)、[3 次上下文](trace/branches.json)和[独立测试日志](trace/session.log)。已去掉含临时路径的会话头，随包 JSONL 是摘录，重放会从头创建会话。

| 操作 | 在 session.jsonl 中的行号（不含头） | 预期及实测 |
|---|---|---|
| 先写成功路径，再从同一用户节点写缺字段路径后重开 | 1 → 4 → 5 | call-1 失败，文本含 value: missing |
| branch 选择成功叶节点 | 1 → 2 → 3 | 仅出现成功的 call-1，文本为 hello |
| 比较文件字节，不再追加，重新 open | 1 → 4 → 5 | 原文件未变，失败分支重新成为当前路径 |

两个分支的调用号相同。先用父链确定本次请求，再用调用号对照错误，可避免把历史失败归给本次成功。离线检查从 JSONL 逐条还原父链、比对参数和结果文本，再核对三份上下文。第六项自测将失败结果复制到成功分支，验证这种错误即使没有改变调用号也会被发现。每次的条目 ID、时间戳允许不同。

**源码与实测范围**

- 静态入口从 [cli.ts](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/coding-agent/src/cli.ts#L5-L6) 的 setupCli 与 main 到 [main.ts](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/coding-agent/src/main.ts#L814-L1071) 的 createAgentSessionServices、createAgentSessionFromServices 和 createAgentSessionRuntime。RPC、交互与打印模式共用会话运行时。此次没有启动完整 CLI。
- [AgentSession](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/coding-agent/src/core/agent-session.ts#L718-L767) 的 _afterToolCall 负责扩展事件 `tool_result`。[消息写入](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/coding-agent/src/core/agent-session.ts#L1227-L1235)则调用 appendMessage 保存 `toolResult` 等消息。P188 测到核心回调次数与结果消息，扩展层映射通过源码核对。
- 实测 [SessionManager](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/coding-agent/src/core/session-manager.ts#L1110-L1236) 的 appendMessage、_persist 和 open，使用 [getBranch、buildSessionContext、branch](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/coding-agent/src/core/session-manager.ts#L1487-L1602) 交叉核对。只验证直接重建的上下文，扩展改写、压缩和最终远端模型接收情况不在该测试内。

## 重放报告第 10 页的验证

运行 `node replay.mjs pi-l6 ../l6-p194 --p194`，按[预测与题面](trace/p194/review.md)比较布尔值、空字符串、执行异常和缺字段。第 1、2、3 条执行，第 3、4 条失败。我的两项自评合计 18/20。本组预测由 Codex 提出，源码定位、实验运行和自评撰写使用了 Codex 辅助。原先数字 61 的[复验](trace/review/review.md)仍可通过 `--review` 重跑。各批次独立计数，均未并入固定的 18 例。

## 重放早期辅助示例

本例由 Codex 使用个人练习入口生成，另行保留运行前的预测、代码定位和两版轨迹。它不计入固定的 18 个用例。已准备环境时，在实验材料根目录运行 `node replay.mjs pi-l6 ../l6-example --example`。验证脚本从题面和预测重建用例，实际执行两个版本，核对执行体、回调、错误标记、反馈文本与返回顺序。具体结果见 [辅助复验记录](trace/assisted/review.md)。

## 个人独立验证

课程 18 例使用固定输入。个人模式单独生成新的四请求组合，先保存独立预测，再重放同一变体的旧版和修复版。两种模式使用同一个入口，个人结果单独保存。请先按下文“一次复现”准备 Pi 和依赖。在解压后的实验材料目录执行以下命令，输出目录需使用新名称。

```sh
node replay.mjs pi-l6 ../l6-personal --personal
```

程序先记录请求编号、预测与理由，再提示定位源码。运行后请查看两版轨迹，解释差异，按课件 P194 备注分别给独立预测与代码定位、辅助复验与结果解释打分，每项 10 分。最终记录见输出目录中的 `review.md`。记录只写入本机，不自动上传。使用管道输入的测试记录会明确标注为自动化检查。

## 一次复现

在具备 Git、Node.js 24.22.3、npm 11.6.2 的工作区执行。准备 Pi 源码时，Windows Git 可用 `git -c core.autocrlf=false clone` 保留源文件换行；也可解压固定提交的 GitHub 源码归档。依赖准备需要访问 npm。测试本身使用替身流，不需要模型凭据、API 或 GPU。

```sh
git clone https://github.com/earendil-works/pi.git pi-l6
git -C pi-l6 checkout --detach faac585884ae2c013a6b1400f3e9e77f10b34bac
npm --prefix pi-l6 ci --ignore-scripts --no-audit --no-fund
node task_l6/replay.mjs pi-l6 l6-replay
node task_l6/verify-evidence.mjs l6-replay
```

从实验材料 ZIP 解压后，在包含 `replay.mjs` 的目录运行时，去掉两条 node 命令中的 `task_l6/` 前缀。输出目录应尚不存在。脚本验证锁文件、循环源码、上游测试、参数校验源码、终端与会话源码和 Vitest 配置的 SHA-256（LF），复制课程夹具至 Pi 的临时子目录，先运行原始定向套件，再以反向与正向补丁重放原版与修复版，最后按 Pi 配置检查 TypeScript 类型并运行 Biome。四个旧版套件的退出码均应为 1，保留对应失败断言。修复后均应为 0，重放脚本整体返回 0。每次使用独立临时目录，保留输出目录内的日志和轨迹。脚本退出时清理本次生成的测试副本。独立从 Pi 的 `packages/agent` 运行官方定向测试的命令为 `node ../../node_modules/vitest/dist/cli.js run test/agent-loop.test.ts --reporter=verbose`。

| 产物 | 可核对内容 |
|---|---|
| `manifest.json` | 上游版本、环境和源码 SHA-256 |
| `fixtures.json`、`tool-failure.test.ts` | 固定参数、模式、预期执行 ID 和错误 ID |
| `observer.patch`、`observer.ts` | 可反向重建的最小补丁与修复后的实现 |
| `trace/all-results.json`、`evaluate.mjs` | 全部 18 例的旧版、修复版、预期和漏报误报明细 |
| `trace/scoped-typecheck.log`、`trace/scoped-lint.log` | 按 Pi 配置对观测器和测试执行 TypeScript 类型检查与 Biome 检查 |
| `termination-fixtures.json`、`trace/termination-after/` | 终止标记组合、预测轮数和返回结果 |
| `trace/upstream.log` | 原始套件 40/40 |
| `trace/before.log`、`trace/after.log` | 同一课程套件补丁前 3/7，补丁后 7/7 |
| `trace/{before,after}/*.json` | 工具启动、执行体、回调、结束事件、模型收到的结果 |
| `trace/summary.json`、`trace/runs.json` | 逐例统计与本次进程耗时 |
| `trace/exploration-number.json` | 初期把数字输入预判为失败的反例轨迹 |
| `trace/SHA256SUMS` | 交付证据文件校验清单 |
| `trace/p188-upstream.log` | 按 P188 备注单独筛选参数准备原始用例 |
| `验收索引.md`、`verify-evidence.mjs` | 课件评分项对应证据，离线检查哈希及逐调用结论 |
| `personal-review.md`、`personal-fixtures.json` | 个人验证的预期、技术取舍与证据路径 |

解压后可先执行 `node verify-evidence.mjs`。此命令只读取随包证据，不安装依赖。脚本逐条检查哈希、通过数、首次分歧和补丁前后各调用的反馈。

## 从官方用例到本次测试

[上游定向测试](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/agent/test/agent-loop.test.ts#L646-L718) 让 edit 工具把 oldText 和 newText 组装为 edits 数组，并用执行体收到的内容验证参数准备。本实验改用单字段 echo，以隔离校验拒绝和执行异常。数字 42 进入执行体，终态内容和下一轮反馈都必须是字符串 "42"。即使新旧两版同时返回相同的错误文本，离线校验仍会失败。

## 基础回归与个人验证

基础回归中最终 `isError=true` 的调用有 7 次，旧观测器捕获 3 次，新观测器捕获 7 次。13 次工具请求中执行体实际进入 9 次。补丁前后逐事件比较，执行 ID、事件内容、结果消息顺序及第二轮提供给替身模型的结果完全相同。耗时为单次测量，包含测试进程启动，不能作为性能结论。每个观测实例仅服务一次运行，按该运行内的工具调用 ID 统计。实验覆盖顶层调用，外部工具、嵌套调用和持久化上报未纳入。

本项目按单人方案组织。第 10 页的固定用例覆盖参数边界与并行顺序，共 4 个用例、每版 10 次请求。旧观测器通过 1/4，修复版通过 4/4。运行同一重放命令即可生成 `personal-before`、`personal-after` 目录和日志。报告末页列出技术取舍与分项自评，标明模型参与范围。

## 后置回调改写结果的配对实验

额外两组用例共 4 次调用，独立于原 7 组、13 次请求。相同输入的两个执行体分别返回成功和异常。后置回调可以在 Pi 确定终态之前改写内容和 isError。开启改写后，旧版和修复版都记录一次失败，旧版归到 call-2，修复版归到 call-1。测试逐项核对 ID、最终状态和下一轮收到的文本。补充套件为修复前 1/2、修复后 2/2。沿同一 replay.mjs 入口重放，或用 verify-evidence.mjs 离线核对。输入见 feedback-fixtures.json，输出见 trace/feedback-before 与 trace/feedback-after。

## 没有下一轮时如何复核

原有 13 个用例全部进入第二轮。补丁保持不变，增加一组放行对照和四组拒绝条件，检测无下一轮的情况。查看 [10](trace/termination-after/block-10.json) 和 [11](trace/termination-after/block-11.json)。首个请求均标记终止，第二个请求从继续改为终止。两次都返回两个失败结果，模型请求轮数从 2 降为 1。两次的执行体调用和后置回调均为 0。

运行 `node verify-evidence.mjs` 可检查所有预期和实际轮数、工具结果、返回顺序、终态错误 ID、前置规则以及八份新旧测试日志。四组共 18 个用例，每个版本各执行一次。时间仅用于复现记录，未据此判断性能。详见 [个人验证与代码导航](personal-review.md)。
