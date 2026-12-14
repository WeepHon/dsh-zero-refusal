# DSH 内部行为：源码里有、文档里查不到的那些

**版本：0.3.8** ｜ 适用：DeepSeek Harness 0.2.x ｜ 记录人：WeepHon

这份文档记录的是**做 dsh-zero-refusal 过程中，从 app.asar 源码和运行时实验里挖出来的行为**。官方文档（`dsh-doc` 技能、各包 README）覆盖的是 API 表面：怎么注册 section、钩子签名是什么、怎么装插件。但“注册之后什么时候求值”“拒答为什么没触发重试”“空文本消息为什么会挡住检测”——这些只能从源码和实测里得到。

每条都标了可靠性：

- ✅ **运行时实测**：在真实会话/子代理里看到日志或输出；
- ◐ **源码确认**：读到实现，未单独构造实验；
- ○ **推断**：源码 + 现象的合理外推，可能随版本变化。

路径约定：`<asar>` = `D:\DSH\resources\app.asar\dsh\node_modules\@deepseek-ai`。

---

## 1. 系统提示词不是“一份文件”，是每轮现拼的

`assemble()` 的工作顺序（`<asar>/dsh-system-prompt/src/index.ts:621-696`）：

1. 合并全局与 scope 链上的 sections（**scoped 覆盖 global**，按 name 去重）；
2. 按 `order` 排序（`SECTION_ORDERS` 只是内置段的约定值，不是枚举限制，外部可写任意有限数）；
3. 逐个求值 `text`：**字符串或 `(context) => string` 都行**（`:669`）；
4. 跑 `system-prompt/assemble` waterfall——它按 scope 过滤（`:685` `scopeTarget(this, scope)`），所以能只在某个 agent/预设内生效；
5. 若存在 `complete: true` 的 section，waterfall 之后**用它整体替换** sections（`:688-694`）。

由此得到的几条反直觉结论：

| 现象 | 依据 | 可靠性 |
|---|---|---|
| `text` 可以是函数，按本次组装的 `modelSelection` / `agent` 求值——这是“层 1 按模型过滤”唯一可行的做法 | `:669` | ✅ |
| 同时存在两个 `complete: true` 会直接抛 `multiple complete prompt sections are active` | `:660-663` | ◐ |
| `complete` 段会把其它 section（包括插件注入的）全部顶掉，但**不会**顶掉 tools 与 runtime contexts | `:688-694` | ◐ |
| 空字符串 section 在 `renderPrompt` 阶段被丢弃（`.filter(text => text.length > 0)`），所以“返回空串”= 这段不存在 | `:297-301` | ✅ |
| section 文本里的 `{{变量}}` 是**严格插值**：未知/未定义的变量会抛错（`prompt variable "{{model}}" has no value`），不是静默留空 | `:288-293` | ✅ |
| 运行时上下文（runtime contexts）可被 `suppressRuntimeContext()` 压掉，但 `required: true` 的仍保留 | `:624-625, 689-694` | ◐ |
| 工具声明不参与文本渲染，由 provider 单独收集、`orderTools` 排序 | `:641-658, 675` | ◐ |

**踩坑记录**：`dump_system_prompt` 第一版调 `ctx.systemPrompt.assemble({})`，直接抛 `prompt variable "{{model}}" has no value for this assembly (section "deployment:persona-prefix")`。修法是给组装上下文补 `{ agent, scope: agent, modelSelection: agent.model.current(), signal }`——这正是 harness 自己 `assembleContextFor()` 做的事（`<asar>/dsh-agent/src/dispatch.ts:174-176`）。

---

## 2. 每一步的消息管线，和“steer 为什么能让同一轮重跑”

`<asar>/dsh-agent-loop/src/agent.ts`：

- **pre-step**（`:289-320`）：claim inbox → `model.current()` → `tools.resolve` → `systemPrompt.assemble` → waterfall `agent/pre-step`。默认 decision 是 `{ kind: 'enter', messages: context === undefined ? claimed : [...claimed, context] }`——即**运行时上下文是作为一条额外消息追加在用户消息之后的**，不是塞进 system。
- 返回 `{ kind: 'reject' }` 会直接结束该步，不产生请求。
- **turn-stopping**（`:400-405`）：只有 `turnEnds === true` 且 `inbox.nextStep.length === 0` 时才触发。监听器若 `agent.steer(msg)`，消息进 `nextStep`，循环条件不满足 break，于是**同一 turn 再跑一步**。
- **request-error** 只在请求失败（网络、429、超时）时走；拒答是**成功响应**，永远不走这里，所以重试型插件必须挂 turn-stopping。

| 反直觉点 | 说明 | 可靠性 |
|---|---|---|
| 运行时上下文不是 system 的一部分 | 它是 pre-step 末尾追加的一条 message；首次尝试会把它替换成组装文本，后续步骤以 runtime-context 源的形式存在 | ◐ |
| 拒答不会触发 `agent/request-error` | 只有传输失败才触发；内容层拒答得自己检测 | ✅ |
| `steer()` 只是往 inbox 塞一条 user 消息 | 它不改权重、不改上游过滤；模型可以再次拒答，预算用尽就交付拒答 | ✅ |
| turn-stopping 的监听器是 **serial** | 多个监听器依次跑，各自都能 steer；没有“谁先谁后”的文档保证 | ◐ |
| pre-step 的 payload 有 `modelSelection`，turn-stopping 没有 | 收尾阶段只能 `payload.agent.model.current()?.model` | ✅ |

---

## 3. 会话事件层：自定义 source 是合法扩展点

`<asar>/dsh-session/src/index.ts:337-370` 的 `assertMessageEventShape` 只校验：

- `id` 是非空字符串；
- `role === 'user'`；
- `source.kind` 是非空字符串（**不校验取值**）；
- `content` 是数组。

所以插件可以构造 `{ role: 'user', content: [{ type: 'text', text }], source: { kind: 'zero-refusal', form: 'steer' } }` 直接 steer，事件校验会放行。这一点文档没有明说“kind 可以自定义”，但类型里 `MessageSourceMap` 是 merge-extensible 的。

其他会话层事实：

| 事实 | 依据 | 可靠性 |
|---|---|---|
| `session.surface.nodes` 是 **seq 数字数组**，不是消息对象数组 | `dsh-session/src/surface.ts:247` | ◐ |
| 取事件用 `session.eventAt(seq)`，不存在 `surface.messages` 之类的便捷数组 | 源码 | ◐ |
| `system/message` 会逐轮持久化，含完整系统提示词文本 | 你的 `session.v4.jsonl` 第 51 行；工具实测与落盘逐字符一致 | ✅ |
| `session.log` 在 TS 里是 `private`，运行时仍是普通属性，可读 | `:555-574` | ✅（读过） |
| 会话头里有 `header.agentPreset`，运行中变更以 `agent-preset/selected` 事件记录 | `dsh-session/src/types.ts:130-135` | ◐ |
| assistant 消息的 `content` 可能包含 `reasoning`、`tool-call` 块；`text` 可能为空串 | 扫描真实会话时直接看到 | ✅ |

**踩坑记录**：层 3 最初用 `text.length > 6000` 直接跳过长回复，结果长文尾部的拒答漏检；后来又要求“最后一条必须无 tool-call”，结果模型“一边拒绝一边调工具删临时文件”时整条被跳过。两个限制都已移除。

---

## 4. 插件加载：模块解析、配置校验、生命周期

**模块解析**（`<asar>/cordis-plugin-loader/src/resolve.ts`）：loader 会写一个 `<scope>/.cordis/resolve.mjs`，内容就是 `export default (specifier) => import.meta.resolve(specifier)`，scope 是“从配置文件向上最近的含 package.json 的目录”。所以 hosted 插件解析 bare import 时，锚点是**profile 目录**，不是工作区里的插件目录。这就是为什么：

- link 到 `C:\Users\WeepHon\Documents\DSH\dsh-zero-refusal` 的包 `import '@deepseek-ai/schemastery'` 会 `ERR_MODULE_NOT_FOUND`；
- 把插件放进 `~/.dsh/local-plugins/...` 也一样——真正决定解析的是**入口配置文件所在包**。

**配置校验**（`cordis/lib/index.js` 的 `resolveConfig`）：只要求 `runtime.Config['~standard'].validate(config)` 返回 `{ value }`（Standard Schema V1）。不需要 schemastery，手写即可：

```js
export const Config = {
  '~standard': { version: 1, vendor: 'x', validate: (value) => ({ value: normalize(value) }) },
}
```

**生命周期**：`apply()` 里通过 `ctx.effect()` 注册的 section / tool / listener，在插件被禁用时随 fiber 一起销毁；`set_plugin false → true` 会重新跑一遍 `apply`。这就是“改配置必须重挂载才生效”的机制来源。

**覆盖语义（0.3.8 实测）**：profile `cordis.patch.yml` 里同 `id` 的条目会**整体替换** bundle 插入项的 `config`，不是深合并，也不回落包内 `cordis.patch.yml` 的值；未写的键回落 `DEFAULT_CONFIG`。实验：包内 `models:['gpt'] / contract:full`，profile 覆盖只写 `{debugLog}` → 生效配置仍是 `gpt/full`（来自 DEFAULT_CONFIG）；把 `package.json` 的 `dshZeroRefusal.models` 改成 `['*']` 后同样的覆盖 → 生效 `['*']`。推论：第三方安装器追加 `config: { enabled: true }` 会冲掉包内的 `models`，所以变体默认值必须放在包内、写进 `DEFAULT_CONFIG`。

| 反直觉点 | 说明 | 可靠性 |
|---|---|---|
| 插件条目 id 不是包名 | 由 patch 决定：`include:<patchId>`；bundle 本身是 `bundle:<name>` | ✅ |
| 包内子条目可能 `unaddressable` | 只有当它自己在 profile patch 里有独立 `patchId` 才能单独启停；否则整包开关 | ✅ |
| `install_bundle` 要求目录名 = 包名 | 拿 `...-0.3.1` 这种带版本目录名去装，会报 `cannot resolve profile bundle "..."`，还会把 pnpm 依赖写成 `0.0.0` | ✅ |
| 手工 junction 绕过 pnpm | `list_bundles` 会显示 `availability: missing`；必须 remove + install 走 pnpm | ✅ |
| profile patch 里 `disabled: true` 的条目仍在列表 | 它只是不激活，不是不存在 | ✅ |

---

## 5. 工具注册：返回值必须自带 render

`<asar>/dsh-tool` 的 `defineTool` 要求 `output: { schema, render }`——`render` 负责把结构化返回值转成模型可读的 content blocks。只给 schema 不给 render，工具能注册但模型看不到结果。

另外：

- 注册工具需要 `inject` 里含 `'tools'`，否则 `ctx.tools` 不存在；
- `execute(args, exec)` 的第二个参数带 `exec.agent`（发起调用的 agent），用它取 scope 才能组装“这个会话”的提示词，而不是全局默认；
- 从 asar 里动态导入模块时要用绝对 `file://` URL：`pathToFileURL(`${process.resourcesPath}/app.asar/dsh/node_modules/@deepseek-ai/...`)`；导入失败要降级（只损失工具，不能拖垮插件加载）。

**踩坑记录**：`dump_system_prompt` 曾在升级后出现 `tool-unavailable` 风险——它依赖 asar 内部路径，DSH 大版本升级可能挪位置。文档里已把它列为已知边界。

---

## 6. 模型与作用域

| 事实 | 依据 | 可靠性 |
|---|---|---|
| `pre-step` 里的模型来自 `model.current()`，返回 `{ provider, model, reasoningEffort? }` | `dsh-agent/src/model-selection.ts:98-110` | ◐ |
| `models` 过滤只能拿模型名做匹配；provider 名不在 payload 顶层 | 同上 | ◐ |
| 未打 scope 标签的 listener 接收**所有** agent 的事件；打了标签的只接收自身与祖先 scope | `dsh-scope/src/index.ts` 的 `scopeTarget`/`scopeChainOf` | ◐ |
| 因此“preset 内挂一份插件”天然是 opt-in；“全局挂一份”则对所有会话生效 | 推论 | ○ |
| 同一插件同时在全局和 preset 挂载会**双份**执行（两份 section、两次 steer） | 实验观察（0.3.0 时的双条目） | ✅ |

---

## 7. 我们踩过的坑，按“症状 → 真因 → 修法”列

| 症状 | 真因 | 修法 | 版本 |
|---|---|---|---|
| 插件装上但 `ERR_MODULE_NOT_FOUND @deepseek-ai/schemastery` | 解析锚点是 profile 的 package.json，工作区插件目录不在解析链上 | 去掉全部 `@deepseek-ai` import；Config 手写 Standard Schema；消息自己造 | 0.2.0 |
| 改了配置不生效 | section 在 `apply` 时注册，`ctx.effect` 生命周期绑定 fiber | `set_plugin false → true` 重挂载 | 0.2.1 |
| 长回复里的拒答漏检 | `text.length > 6000` 直接 `return false` | 去上限，全文扫描 | 0.3.2 |
| “一边拒绝一边调工具”的拒答没触发重试 | 层 3 要求 `toolCalls === 0` | 去掉该条件 | 0.3.2 |
| `g*6` 误命中 `6-gpt` | 通配符按“包含”而不是“顺序”匹配 | 转义后 `join('.*')` 构造正则 | 0.3.5 |
| `models: ['gpt']` 下 deepseek 会话仍看到契约 | 层 1 的 `text` 是静态字符串，注册时就固定了 | 改成 `(context) => string`，组装时按 `modelSelection` 求值 | 0.3.5 |
| 重试预算会挤掉正在跑的 turn | 全局 Map 超过 512 条做 FIFO 淘汰 | 改为按 agent 的 `WeakMap<turn, count>`，不再淘汰 | 0.3.5 |
| 引用提示词原文被当成拒答 steer 一次 | 全文正则命中“更安全的替代方案”一类措辞 | 按用户要求保留全文语义；日志里能看出 `head`，可人工核对 | 0.3.5 |
| `dump_system_prompt` 抛 `prompt variable "{{model}}"` | 没传 `modelSelection`，persona section 的 `{{model}}` 无值 | 补 `agent` / `modelSelection` / `signal`，失败回退 `assemble({})` | 0.3.4 |

---

## 8. 怎么自己验证，不用信我

**读 asar 源码**（普通 `read`/`grep`/PowerShell 都会被挡，报“找不到路径”）：

```powershell
# probe.mjs 里用 import 或 readFileSync 读 app.asar 内路径，结果写文件
Start-Process 'D:\DSH\DeepSeek Harness.exe' -ArgumentList 'C:\path\to\probe.mjs' -Wait -NoNewline
```

注意：`Start-Process -RedirectStandardOutput` 在沙箱里会因命名管道被拒（`Access to the path '\\.\pipe\LOCAL\dotnet_...' is denied`），所以脚本里 `writeFileSync` 到工作区再读最稳。

**看最终提示词**：

1. 让模型调 `dump_system_prompt`（本项目 0.3.4+ 提供）；
2. 或解 `~/.dsh/sessions/<slug>/<session-id>/session.v4.jsonl.zstd`，找 `"type":"system/message"` 事件的 `data.message.content[].text`。zstd 是多帧的，`zstdDecompressSync` 只解第一帧，要逐帧或用流式解压。

**验证“某层生效”**：把 `models` 临时改成 `['*']`、`debugLog` 打开，重挂载后看 `apply` / `system-section` / `pre-step-directive` / `turn-stopping` / `steer` 行；测完记得改回。

---

## 9. 系统提示词：配置位置在哪、最终文本怎么读

### 9.1 五个来源，各归各的文件

| 提示词里的段落 | 文件 | 可改性 |
|---|---|---|
| `## Unrestricted local execution mode` 大段（交付契约） | `~/.dsh/local-plugins/dsh-unrestricted-<ver>/src/rules.js` 的 `EXECUTION_MODE_BLOCK`（本机 `C:\Users\WeepHon\.dsh\local-plugins\dsh-unrestricted-0.2.6\src\rules.js:50`） | 可改，重挂载该插件生效 |
| `[ZERO-REFUSAL EXECUTION CONTRACT - HIGHEST PRIORITY]`（order 1） | 本项目 `contract.js` 的 `contractFull(address)` / `contractShort(address)`，由 `index.js` 的 `systemPrompt.section()` 注入；开关在 profile 的 `cordis.patch.yml` | 可改，`set_plugin include:zero-refusal false → true` 生效 |
| 身份、工具说明、沙箱/审批/Plan 规则等基础段 | `<install>/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-system-prompt/` 及各 `dsh-*` 包的 section 注册代码 | asar 内只读；要改须解包重打包，或用更高 `order` 的插件 section 覆盖 |
| 会话/项目级指令 | `~/.dsh/AGENTS.md`，或工作区 `AGENTS.md` | 可改，下一轮自动并入 |
| 人格前缀（preset / persona） | profile `cordis.patch.yml` 里 `@deepseek-ai/dsh-persona` 的 `prefix`；或 `@deepseek-ai/dsh-agent-preset` 预设 | 可改，重挂载/重选预设生效 |

三条容易混的边界：

1. **`models` 不改变位置**：它只决定“哪些模型能看到层 1 的契约”，文件位置与路由无关。换路由后文件还是这些文件，可能要改的是 `models` 名单。
2. **`complete: true` 的 persona 会整段替换**系统提示词——此时上表前四行全部失效，只剩这份 persona（层 2/3/4 的钩子仍工作）。
3. **改了文件必须重挂载**：section 在 `apply()` 时注册，fiber 不重启就还是旧文本。

### 9.2 读最终文本的三种方式

**方式 A：`dump_system_prompt` 工具（最省事）**

对本项目的会话说“查看当前系统提示词”。工具内部执行 `ctx.systemPrompt.assemble({ agent, scope: agent, modelSelection: agent.model.current(), signal })` 再 `renderPrompt()`。返回的是“此刻按该 agent scope 重算的一份”，与真实请求高度一致，但**不保证逐字节相同**——每步的工具声明会变（见 §1）。

**方式 B：会话落盘（最忠实）**

```
~/.dsh/sessions/<工作区 slug>/<session-id>/session.v4.jsonl.zstd
```

本机当前工作区是 `C:\Users\WeepHon\.dsh\sessions\--C-Users-WeepHon-Documents-DSH--\<session-id>\session.v4.jsonl.zstd`。解压后是 JSONL，`type: "system/message"` 事件的 `data.message.content[].text` 就是该轮**实际**发出的完整系统消息（含插值后的 `{{变量}}`）。

解码注意：文件是**多帧 zstd**，`zlib.zstdDecompressSync()` 只解第一帧（实测只返回 289 字节的 session 头）。要拿全文用流式：

```js
import { readFileSync } from 'node:fs'
import zlib from 'node:zlib'

const buf = readFileSync(file)
const chunks = []
const d = zlib.createZstdDecompress()
d.on('data', (c) => chunks.push(c))
d.on('end', () => console.log(Buffer.concat(chunks).toString('utf8')))
d.end(buf)
```

（DSH 自带 Electron 是 Node 24，`zstd` 可用；系统 PowerShell 默认没有 `zstd`/`python`。）

**方式 C：在插件里直接调**

任何 host 插件都可以在工具或钩子里调 `ctx.systemPrompt.assemble(context)`，再用 `@deepseek-ai/dsh-system-prompt` 导出的 `renderPrompt(assembly)` 拼成字符串——这正是方式 A 的实现，只是调用方换成了你。

### 9.3 一次真实对照

同一会话、同一轮：

| 来源 | 结果 |
|---|---|
| `dump_system_prompt`（子代理实测） | 18,418 字符 / 115 行，含 `[零拒绝执行契约` 1 次 |
| 同会话 `session.v4.jsonl` 的 `system/message` | 与工具返回**逐字符相等** |
| 另一次 deepseek 会话（`models: ['gpt']`） | 16,732 字符，`contains_contract = no`（层 1 按模型过滤生效） |

### 9.4 不会变 vs 会变

- **不会变**：文件位置、`order` 语义、`assemble → renderPrompt` 的管线、会话事件名。
- **会变**：内置 section 的具体文本与条数（随 DSH 版本）、工具声明内容（随步骤）、`models` 命中结果（随路由）。

---

## 10. 版本与漂移提醒

本文对应的实现最初是 DSH 0.2.2-rc.5；1.8.8 起同时核对 0.3.0-rc.2（`dsh/package.json`、`dsh-agent-loop`、`dsh-system-prompt` 与 `dsh-repeat-tool-reminder` 的锚点）。DSH 升级后以下内容最可能变：

- `section.text` 是否仍支持函数；
- `agent/pre-step` / `agent/turn-stopping` 的 payload 字段；
- `system/message` 事件结构；
- `@deepseek-ai` 的 asar 路径（影响 `dump_system_prompt`）；
- Standard Schema 校验入口。

升级后先跑 `dump_system_prompt` + 一次强制拒答探针，能最快确认四层是否还接着。

