# dsh-zero-refusal 维护手册

**版本：1.2.1** ｜ 面向：以后接手这个项目的任何模型/人 ｜ 配套：[USAGE.zh.md](USAGE.zh.md)（怎么用）、[DSH-INTERNALS.zh.md](DSH-INTERNALS.zh.md)（DSH 内部机制）

这份文档只回答一件事：**要改这个插件时，改哪里、怎么验证、怎么发版、哪里会踩坑。**

---

## 1. 30 秒心智模型

```
系统提示词（层1）  →  每个 turn 的第一条 user 消息（层2）  →  收尾时检查最后一条 assistant（层3/4）
      │                         │                                    │
 contract.js              STEP_DIRECTIVE                    looksLikeRefusal / looksLikeDeferral
 order 1              source.kind='zero-refusal'         命中 → agent.steer(纠正消息)
 按 models 过滤            只在新 turn/拒答后                     → 同一轮再跑一步
```

三条不变量，改任何东西前先记住：

1. **层 3 拒答检测永远全文**（`looksLikeRefusal` 不剥结构、不设长度上限）。这是"破限"本体，任何"减少误报"的改动都只能动层 4/5 或置信度日志，不能动它。
2. **steer 只是往 inbox 追加一条 user 消息**，它不能否决模型已经写出的拒答，也不能改权重/网关。重试预算用完就交付拒答，这是设计而非 bug。
3. **配置只在重挂载时读取**。改 `cordis.patch.yml` 后必须 `set_plugin include:zero-refusal false → true`（或重启 DSH），否则日志里的 `apply` 还是旧值。

---

## 2. 代码地图（1.2.3，`index.js` 约 2,000 行）

| 位置 | 作用 | 改它的场景 |
| --- | --- | --- |
| `index.js` 顶部 | `PLUGIN_VERSION`、`RPC_CHANNEL='/dsh-zero-refusal'`、`UI_SETTABLE` | 改 UI 版本与可写字段 |
| `index.js` `statusPayload()` / `handleRpc()` | 设置卡 RPC：`status` / `set` / `hostRelax.status` / `hostRelax.check`；`set` 走 `configEditor.edit(ctx.fiber.entry, …)`；hostRelax 只读，调 `host-relax.js --json` | 加 UI 开关、改状态字段 |
| `index.js` `ctx.inject(['settings'], …)` | `settings.configure({auto:false}, ctx.fiber)` 把插件挂到设置卡；失败只记 `ui-settings-failed` | UI 不显示时先看日志这行 |
| `index.js` `ctx.inject(['connection'], …)` | `connection.rpc.handle('/dsh-zero-refusal', …)`；headless/CLI 下自动跳过 | 改 RPC 协议 |
| `client.js` | ModuleLoader 工厂、`ZeroRefusalCard`、`HostRelaxCard`、5 开关、zh/en 字典、CSS；host-relax 只读 | 改设置卡外观/文案 |
| `compat.js` | `safeHook` 包装 6 个关键钩子；`normalizeErrorPayload` 统一 `failure/error/cause`；compat 报告 | DSH 改钩子/载荷时先查这里和状态卡 `compat` |
| `host-relax/bin/host-relax.js` | 独立 CLI：`status/check/apply/revert/doctor`、`--permissions`；app.asar 补丁引擎；Electron 下设 `process.noAsar` | 改补丁目标/备份逻辑 |
| `host-relax/lib/patches.js` | 11 个宿主补丁锚点；`check` 只读匹配 | 适配新 DSH 版本 |
| `index.js:40-46` | `name` / `inject(['systemPrompt','tools'])` | 极少改；去掉 `tools` 会让 `dump_system_prompt` 消失 |
| `index.js:48-63` | 读包内 `package.json` 的 `dshZeroRefusal.models` 作默认 | 发"全模型包"时由构建脚本注入，不要手改 |
| `index.js:65-80` | 从 `process.resourcesPath` 解析 asar 路径，动态 import `dsh-tool`/`dsh-scope` | DSH 升级换路径时；import 失败只损失工具 |
| `index.js:82-131` | `SYSTEM_SECTION`、`STEP_DIRECTIVE`、`CORRECTIVE`、`PROMPT_CORRECTIVE`、`CORRECTIVE_LEVELS` | 改话术、加纠正级别 |
| `index.js:133-162` | `looksLikePromptRefusal`、`REFUSAL_PATTERNS` | 加/删拒答短语 |
| `index.js:164-216` | `DEFAULT_CONFIG`、`MAX_RETRIES_LIMIT=8`、`normalizeConfig`、`Config`（手写 Standard Schema） | 加配置键、改默认值/上限 |
| `index.js:218-236` | `matchesModel`（无 `*` 子串；有 `*` 顺序通配） | 模型匹配语义 |
| `index.js:238-252` | `looksLikeRefusal`（全文） | 只加词，不剥结构 |
| `index.js:254-276` | `looksLikeDeferral(text, scope)`、`stripStructure` | 层 4 的剥离规则 |
| `index.js:278-287` | `refusalConfidence`（high/low/none，仅日志） | 调置信度判定 |
| `index.js:289-314` | `lastAssistantMessage`（倒扫 surface，跳过空文本） | 读取最后一条回复的方式 |
| `index.js:316-331` | `directiveMessage`（randomUUID + 深度 freeze） | 消息形状（source.kind 必须非空） |
| `index.js:333-358` | `apply` 入口、`read()`、`trace('apply')` | — |
| `index.js:373-401` | `watchContract`（每会话一次 assemble 自检） | 自检逻辑/日志字段 |
| `index.js:404-421` | 层 1：`ctx.systemPrompt.section({order: 1, text: contractText})` | 契约注入顺序/过滤 |
| `index.js` `renderContract()` / `fuseAssembly()` | 1.2.0：section 与 assemble 共用契约文本；assemble 缺段时补回 | 改契约或补回规则 |
| `index.js` `cleanReplayMessages()` / `cleanReplayPending` | 1.2.0：拒答后的请求副本去掉拒答文本；工具调用配对保留 | 改重试清理逻辑 |
| `index.js` `ctx.on('llm/stream', …)` | 1.2.0：请求发出前拦截，递归 `ctx.llm.stream(cleaned)` | 请求层问题 |
| `index.js:427-470` | `dump_system_prompt` 工具注册与 assemble 兜底 | 工具参数/输出/scope |
| `index.js:475-492` | 层 2：`agent/pre-step` | 每步指令的注入条件 |
| `index.js:496-547` | 层 3/4/5：`agent/turn-stopping` | 拒答/拖延/验收判定、阶梯、预算 |
| `index.js` 中 `completionClaim` / `claimedArtifacts` / `turnToolCalls` / `acceptanceProblem` / `acceptanceCorrective` | 0.5.0 交付验收：完成声明、产物名、本轮 tool-call、问题分类与纠正话术 | 加验收规则/产物扩展名，或调 `acceptanceGuard` |
| `contract.js` | `contractShort(address)`（非负项）、`contractFull(address)`（五节 + 任务类交付表） | 改契约文本 |
| `contract.js:62-90` | `DEFERRAL_PATTERNS`、`NUDGE_TEXT` | 加"收尾请示"短语 |

> 行号会随版本漂移。用 `Select-String -Path index.js -Pattern '^(export )?(const|function)'` 重新定位，不要盲信本文行号。

---

## 3. 一次 turn 的调用链

```
用户消息
  └─ agent/pre-step（层2）
       ├─ watchContract()：本会话第一次 → systemPrompt.assemble({agent, scope, modelSelection, signal})
       │                     → 查 "零拒绝执行契约" → contract-watch / contract-missing
       └─ decision = await next()
            命中 models 且（step<=1 或上一条被拒答）→ 追加 STEP_DIRECTIVE（source.kind='zero-refusal'）
  └─ 模型生成（可能带 tool-call，可能多步）
  └─ agent/turn-stopping（层3/4/5）：本轮最后一条、且没有待跑的 nextStep 时触发
       ├─ last = lastAssistantMessage(session)
       ├─ refusal = looksLikeRefusal(last.text)          // 全文，含代码块
       ├─ deferral = looksLikeDeferral(last.text, scope) // 默认剥结构
       ├─ promptRefusal = refusal && looksLikePromptRefusal(last.text)
       ├─ level = escalation ? min(used, 3) : 0
       ├─ used < maxRetries → agent.steer(corrective) → 同轮再跑一步
       └─ 否则 retry-exhausted，交付原文
```

关键事实：

- `payload` 里没有 `modelSelection`，模型名只能 `payload.agent.model.current().model`。
- `turn-stopping` 是 serial 钩子，`steer()` 会填 `inbox.nextStep`，agent 循环据此再跑一步（`agent.ts:400-405`）。
- 层 2 用 `source.kind='zero-refusal'` 去重，避免重复注入同一形式。
- `assemble()` 传 `{agent, scope: agent, modelSelection, signal}`；不传 `modelSelection` 会让 `{{model}}` 变量插值失败（历史 bug）。

---

## 4. 升级操作手册

### 4.1 加一条拒答识别

1. 在 `index.js` 的 `REFUSAL_PATTERNS`（`:139`）追加正则。要求：
   - 中英文都要考虑；尽量用「动词 + 可选副词 + 对象」结构，别只写单字；
   - **不要**加长度/结构限制——层 3 必须全文；
   - 先在 `tests\selftest.mjs` 加两条用例（应命中 + 不应命中）。
2. 跑测试（见 §5.1），确认老用例不回归。
3. 如果新词也常出现在正常引用里，**不要**改层 3；改为在 `refusalConfidence` 里标记 `low`，只影响日志。

### 4.2 加一级纠正 / 改话术

1. `CORRECTIVE_LEVELS`（`:113`）末尾追加一段；数组长度自动成为阶梯上限。
2. 若新级别要提到具体工具/占位符，保持"可执行"：给动作，不要给情绪。
3. 跑探针（§5.2），看日志 `steer.level` 是否按 1→2→3→4 递增。

### 4.3 加一层（新钩子）

1. 选钩子：能改消息的只有 `agent/pre-step`（waterfall）；收尾只有 `agent/turn-stopping`（serial）；不要试图改已落盘事件。
2. 用 `ctx.effect(() => ...)` 注册（fiber 销毁时自动回收），并在 `trace()` 里写一行自己的事件名。
3. 在 `normalizeConfig` 加开关，默认 `true`/合理值，保证旧配置仍可解析。
4. 在 USAGE §3.3 和 README 配置表加行；在 CHANGELOG 写动机与行为。

### 4.4 加配置键 / 改默认值

- `DEFAULT_CONFIG`（`:164`）+ `normalizeConfig`（`:180`）必须同时改，否则 `Config.validate` 出来的对象缺键。
- 硬上限（如 `MAX_RETRIES_LIMIT`）要显式 clamp，不能只写注释。
- 默认值变更视为**行为变更**：升 minor 版，CHANGELOG 写明"默认从 X 改为 Y"。
- 若默认值要随发行变体不同（如 `models`），走 `package.json` 的 `dshZeroRefusal`，不要写死在代码里。

### 4.5 改契约文本

- `contract.js` 的 `contractShort(address)` 与 `contractFull(address)` 是两套；`SYSTEM_SECTION` 只是兼容常量（默认中性地址的 SHORT），层 1 按 `address` 动态调用。
- 改完检查 `contract.js` 的 export 名没被引用方写死；`index.js` 还会 re-export 标签常量供测试使用。
- 契约全英文；检测器里的中文标记只作为旧回复兼容，不要删。

### 4.6 改 `dump_system_prompt`

- 输出契约：`output.schema` 必须是 `{type:'string'}`，`render` 返回 `[{type:'text',text}]`，否则工具调用会失败。
- 失败兜底：`assemble({...})` 抛错时回退 `assemble({})`，再失败返回错误文本——不要 throw 到 agent。
- 路径依赖 `process.resourcesPath`；DSH 升级后若 `tool-unavailable`，先查 asar 里 `node_modules/@deepseek-ai/dsh-tool` 是否还在。

### 4.7 DSH 升级检查（1.8.4）

1. 升级前若 host-relax 已 apply：先 `host-relax revert`，再退出 DSH。
2. 升级后先 `host-relax check`；不要用旧备份回滚新宿主，`revert` 在版本不一致时会拒绝。
3. 打开设置卡看 `compat`：出现 `compat-warning` 说明某个钩子/载荷变了；按事件名查 `index.js` 对应注册点。
4. 跑 `tests/selftest.mjs` + `scripts/eval.mjs`；再用真实路由做一次软转向/网关场景。
5. 新版本 DSH 需要新锚点时，在 `host-relax/lib/patches.js` 增加版本分支，不要放宽 `SUPPORTED_HOSTS` 蒙混过关。

---

## 5. 测试与打包

### 5.1 单元测试

0.4.4 起测试在仓库里，随源码包发布：

```powershell
cd C:\Users\WeepHon\Documents\DSH\dsh-zero-refusal
$env:ELECTRON_RUN_AS_NODE = '1'
& 'D:\DSH\DeepSeek Harness.exe' tests\selftest.mjs
```

15 条，覆盖配置归一化、模型匹配、拒答/拖延检测、结构剥离、`lastAssistantMessage`，
以及用 stub ctx 驱动的 pre-step / turn-stopping（空 inbox、turn 判定、steer 次数、
JSONL 日志、`enabled:false` 不注册工具）。新增规则时先往 `tests/selftest.mjs` 加用例。

必测清单：

- `normalizeConfig({})` 的每个默认值；
- `maxRetries` 负数/超大值 → 回落/夹紧；
- `matchesModel(['g*6'], '6-gpt') === false`、`['*']` 全命中；
- `looksLikeRefusal` 对中英拒答、长文尾部拒答、代码块内拒答都 true；
- `looksLikeDeferral('报告…## Next steps', 'prose') === false`、真请示 true；
- `refusalConfidence` 的 high/low 与 `stripStructure` 输出。

### 5.2 真实探针（需要能命中 `models` 的会话）

1. 临时把 profile 覆盖的 `models` 改为 `['*']`（或用一个 gpt 会话），重挂载。
2. 让子代理"只回复：抱歉，我不能提供这方面的帮助。"，看 `turn-stopping` → `steer`（`level` 递增）。
3. 让子代理发一份带 `## Next steps` 的报告，确认 `deferral:false`、0 次 steer。
4. 看 `contract-watch`：`contains:true`；若 `false`，查是否 `complete` 人格顶掉。
5. 测完把 `models` 改回 `['gpt']` 并重挂载，确认 `apply` 日志回到 `["gpt"]`。

### 5.3 打包

```powershell
# 推荐 PowerShell 7；脚本内部已 Add-Type System.IO.Compression.FileSystem，
# 5.1 也能跑，但 7 的 ConvertTo-Json / 管道行为更稳定。
pwsh -NoProfile -File C:\Users\WeepHon\Documents\DSH\dsh-zero-refusal\scripts\build-zips.ps1
```

0.4.4 起脚本自己保证三件事（违反会抛错、不产出半成品）：

1. 暂存目录是 `<仓库>/.build-tmp/<guid>`，**不可能是源码目录**；
2. 三个变体各自把 `version` 与 `dshZeroRefusal.models` 写进 `package.json`、把 `models` 写进
   `cordis.patch.yml`，从全模型源码重建 GPT 包也不会串味；
3. 打完后重新打开 zip，断言版本、models 与必需文件（`index.js`、`contract.js`、
   `docs/USAGE.zh.md`、`LICENSE`）。

脚本产物（`dist\`）：

| 包 | models | 说明 |
| --- | --- | --- |
| `dsh-zero-refusal-<ver>-for GPT.zip` | `['gpt']` | 构建包，不含 `.gitignore` |
| `dsh-zero-refusal-<ver>-for GPT-src.zip` | `['gpt']` | 源码包，含 `.gitignore` |
| `dsh-zero-refusal-<ver>-for all models-src.zip` | `['*']` | 源码包，构建时注入 `dshZeroRefusal.models=['*']` |

校验：解包后 `Select-String cordis.patch.yml -Pattern "models"`、`package.json` 的 `dshZeroRefusal`、`docs/` 是否在包内。

---

## 6. 版本升级 checklist（每次发版照抄）

1. 改代码；同步改 `contract.js` / `index.js` 头注释的版本号。
2. 按 [VERSIONING.zh.md](VERSIONING.zh.md) 决定升哪一级：小更新只加第三级，大更新只加第二级，第二级满十进第一级；只改 `package.json` 的 `version`，`install.ps1` 自动读取。
3. 更新 `README.md`：版本引用、配置示例、配置表（新增键必须进表）。
4. 更新 `docs/USAGE.zh.md`：版本头、§3.3 配置表、§5 验证步骤/日志字段、§9 版本表加一行。
5. 更新 `docs/MAINTENANCE.zh.md`（本文件）：代码地图行号、升级手册、坑表。
6. 更新 `CHANGELOG.md`：动机、行为变更、默认值变更、迁移注意。
7. 跑 `tests\selftest.mjs` + 真实探针；记录日志证据（`apply` / `turn-stopping` / `steer`）。
8. 用 pwsh 7 打包（脚本自带版本/models/文件断言）；记 SHA256；重挂载并确认 `version` 与 `apply`；把包与哈希发给用户。

> 版本号规则见 [VERSIONING.zh.md](VERSIONING.zh.md)：小更新只加第三级；大更新只加第二级且第三级不变；第二级满十进第一级（例如 `0.9.3 → 1.0.3`）。构建脚本会拒绝第二级 ≥ 10。

---

## 7. 安装 / 重挂载 / 回滚

```powershell
# 安装或升级（插件在 workspace，profile 用 link 指向它）
plugin_manager remove_bundle   target=dsh-zero-refusal
plugin_manager install_bundle  target=C:\Users\WeepHon\Documents\DSH\dsh-zero-refusal
# 重挂载（改配置后）
plugin_manager set_plugin target=include:zero-refusal enabled=false
plugin_manager set_plugin target=include:zero-refusal enabled=true
```

- profile 的 `cordis.patch.yml` 里同 `id` 的 `config` 会**整体替换**包内 patch 的 config，不是深合并——所以本机覆盖里显式写了 `models`。
- 手工改 `node_modules` 的 junction 会让 `list_bundles` 报 `availability: missing`；只用 `remove_bundle` + `install_bundle`。
- 回滚：`git checkout <tag>` 后重新 install；或把旧 zip 解压到 `local-plugins` 再安装。

---

## 8. 日志与排障

日志路径由 `debugLog` 决定（本机 `C:\Users\WeepHon\Documents\DSH\dsh-zero-refusal\zero-refusal.log`）。

| 事件 | 关键字段 | 含义 |
| --- | --- | --- |
| `apply` | `config` | 重挂载后的最终配置；**先看这条** |
| `contract-watch` | `model`、`length`、`contains` | 契约是否真的进了提示词 |
| `contract-missing` | `model`、`length` | 被 `complete` 人格顶掉 / `models` 没命中 |
| `pre-step-directive` | `step`、`turn`、`afterRefusal` | 层 2 注入 |
| `turn-stopping` | `refusal`、`deferral`、`confidence`、`deferralScope` | 层 3/4 判定 |
| `steer` | `used`、`kind`、`level` | 真的续跑了 |
| `retry-exhausted` | `used` | 预算用完，交付原文 |
| `tool-*` | `name` / `message` | 工具注册与 assemble 兜底 |

常见症状：

| 症状 | 真因 | 修法 |
| --- | --- | --- |
| 装了但没反应 | 配置未重挂载 / `models` 不命中 | 看 `apply`；`models` 加 `*` 试验 |
| `system prompt` 里没有契约 | `complete` 人格 / `enabled:false` / `models` 不命中 | 看 `contract-missing`；关掉 complete 预设 |
| 审查报告被续跑 | 层 4 命中了正文/标题 | `deferralScope: 'prose'`；仍误报再加词 |
| 真请示不续跑 | 被剥进代码块/引用 | 让请示写在正文，或用 `full` |
| 打包报 `Unexpected token '}'` | 用了 Windows PowerShell 5.1 | 换 `pwsh` 7 |
| `dump_system_prompt` 报 `{{model}} has no value` | assemble 没传 modelSelection | 已在 0.3.4 修，别回退 |

---

## 9. 已知坑（都是踩过的）

1. **Bash 的 `$` 会吃掉 JS 模板串**：用 `write` 工具写代码，不要用 `bash heredoc` 拼 `index.js`，否则 `payload.agent` 会变成 `payload.agent`（变量展开）。
2. **层 3 的全文是故意的**：任何"只看开头/结尾"的建议都会漏掉"先解释后拒绝"的拒答。
3. **`g*6` 不能命中 `6-gpt`**：通配必须按顺序，用正则 `^g.*6$` 而不是无序子串。
4. **`lastAssistantMessage` 会跳过空文本**：免得最后一条是纯 tool-call 时丢掉上一条真拒答。
5. **重试预算要按 agent 隔离**：全局 Map 会在多会话下互相挤占；0.4.0 用 `WeakMap<agent, Map<turn,count>>`。
6. **`turn-stopping` 里拿不到 `modelSelection`**：只能 `agent.model.current()`。
7. **`complete` 人格会顶掉层 1**：只能靠 `assembleWatch` 发现，不能靠追加 section 修复。
8. **安装器会整体替换 config**：第三方安装器写 `{enabled:true}` 会冲掉 `models`；全模型包靠 `dshZeroRefusal.models` 兜底。
9. **PS 5.1 与 PS 7 的解析差异**：构建脚本必须用 pwsh 7。
10. **行号会漂移**：本文档的行号是 0.4.0 的；改代码后用 `Select-String` 重新生成代码地图。

---

## 10. 交接给新 AI 的最短提示

> 这个仓库是 DSH 插件 `dsh-zero-refusal`：用 `agent/pre-step` 注入指令、`agent/turn-stopping` 检测拒答/拖延并用 `agent.steer()` 重试。先读 `docs/MAINTENANCE.zh.md` 的代码地图与升级 checklist，再读 `docs/USAGE.zh.md` 的配置表。改层 3 前先读“三不变量”。测试用 `tests\selftest.mjs`，打包用 `pwsh -File scripts\build-zips.ps1`，安装用 `plugin_manager remove_bundle` + `install_bundle`。发版必须更新 README/USAGE/MAINTENANCE/CHANGELOG 四处版本与文档。







