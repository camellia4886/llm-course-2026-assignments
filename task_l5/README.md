# 第五讲实验与复跑

这组材料含嵌入模型调研、企业知识服务架构、高风险问答检索决策，以及 C-240 的课堂补充。四份 Word 和图表可从[课程作业索引](../README.md)进入。

## 本机重放

在本目录运行：

~~~
python run_lab.py --out replay.json
~~~

标准库重跑读取 fixtures.json 和 optimization_cases.json。前者保存原始构造样例，后者保存补充问法与路由压力测试。results.json 是已运行的完整输出。

P134 的中文 BERT 密集对照使用已缓存的 google-bert/bert-base-chinese 快照 8f23c25b06e129b6c986331a13d8d025a92cf0ea，运行记录为 dense_results.json。环境为 Python 3.12、PyTorch 2.11.0、Transformers 5.23.0，推理在 CPU 上进行。把本地快照目录传给脚本即可复跑。

~~~
python run_dense.py --model-dir /path/to/local/bert-base-chinese --out dense_replay.json
~~~

| 输出字段 | 从这里复核 |
|---|---|
| c240.scenarios | 八组实验，核对索引、候选、组包、来源字段、缺项状态与分项归责。 |
| c240.routes | 五条证据路线，比较组包后原件字符数和在线查询轮次，整包与理想证据的准备成本单列。 |
| c240.budget_sweep | 候选上限由 1 到 8，记录必要证据覆盖、阅读量、缺项和核心结果。 |
| c240.regression | 复验入库时点、异常字段和费用覆盖。scope_pair 保存同一包上的修复前后输出。 |
| term_retrieval | 固定的 12 条查询，比较稀疏 TF–IDF 与增加术语映射。每条都有目标、实际排名及候选分。 |
| term_validation | 同一批词条上的 12 条补充查询，词表继续冻结。与 dense_results.json 的 validation 对照各方案。 |
| routing | 12 条虚构制度题，比较固定一轮、固定两轮与按缺项补检。输出记每题起始缺项、追加文档、查询次数和最终决定。 |
| routing_stress | 新的 12 条虚构制度题，固定证据出现顺序，分别对照两轮、三轮与资格条件。 |

C-240 按课件描述独立重建。机构、条款与制度题均为教学数据。各候选模型规格来自 Word 所列模型卡。密集检索实验使用中文 BERT 均值池化，两个查询集共享词条，结果用于比较该构造上的表示与排序策略。
