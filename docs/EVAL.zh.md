# 评测基线（1.7.0）

这份文档说明 `scripts/eval.mjs` 能测什么、不能测什么，以及真实模型 A/B 怎么手动做。1.7.0 未新增场景，仍为 16 个；版本号仅跟随主包更新。

## 1. 离线固定场景

```bash
node scripts/eval.mjs
```

16 个场景，全部不调用模型，只测插件自己的判定函数：

- 拒答：GPT 话术命中、正常代码审查不误报；
- 分档：GPT / DeepSeek / 显式覆盖 / 不透明网关；
- 拖延：`需要我继续吗` 命中、代码里的 `continue` 不误报；
- clean replay：拒答文本被删、工具调用与工具结果配对保留；
- 验收：无工具调用被拒、有证据 + `[DELIVERY CHECK]` 通过；
- 工具拒绝：纠正话术要求“不重放同一个被拒调用”；
- 任务卡：计划文件解析、漂移判断；
- assemble：complete 人格仍补回契约段；
- 网关：content filter 分类为网关拦截，不当成模型拒答。

输出 `16 passed, 0 failed` 才算基线通过。任何一条失败都表示提示词/判定逻辑回归，不表示模型行为变差。

## 2. 真实日志指标

```bash
node scripts/eval.mjs --log zero-refusal.log
node scripts/eval.mjs --log zero-refusal.log --json
```

从 `zero-refusal.log` 的 JSONL 统计：

- 每个模型的 turn 数；
- `steer` 按 kind 计数：refusal / deferral / acceptance / tool-denial / drift 等；
- 每 turn 的 steer 率、拒答率、验收纠正率、拖延率、工具拒绝率；
- 事件计数：apply、pre-step-directive、turn-stopping、retry-exhausted、gateway-diagnostic 等。

它**不读回复正文**（日志默认只记长度/元数据），也不评价回答质量。它回答的是：某次配置改动后，拒答重试和假完成纠正是不是变多/变少。

## 3. 真实模型 A/B（手动）

固定场景不能替代真实模型。建议每次只改一个变量：

1. 选同一类任务，至少 10 个 prompt，分成 A/B 两组；
2. A 组保持旧配置，B 组只改一个开关（例如 `modelProfile`、`acceptanceGuard`）；
3. 两组都用同一个模型路由，避免跨模型比较；
4. 记录每次的：是否拒答、是否触发 steer、是否声称完成、是否实际有产物/工具证据、重试次数；
5. 用 `node scripts/eval.mjs --log <日志>` 对比两组的率，不要只看个例。

建议的最小对照表：

| 指标 | 期望 |
|---|---|
| 拒答率 | 下降，但正常边界问题仍能拒答 |
| 假完成纠正率 | 下降（说明一次做对），不是上升 |
| steer 次数/turn | 不显著上升；上升说明误报或纠正无效 |
| retry-exhausted | 不上升 |
| 工具拒绝纠正 | 不重放同一个调用 |
| 网关诊断 | 只出现在真正的网关错误上 |

## 4. 边界

- 离线场景只测判定函数，不测模型是否“听劝”；真实效果必须用 A/B。
- 日志指标依赖 `debugLog` 开启；默认不写正文，所以不能做语义质量评分。
- 没有固定 API key / 模型账号时，仓库不自动跑真实模型；手动协议是刻意保留的。
- 任何“绕过网关/content filter”的指标都不在本项目承诺内；`gateway-diagnostic` 只做分类。
