# dsh-zero-refusal

[English](README_EN.md) ｜ 简体中文

给运行在 DeepSeek Harness 里的模型加一层**优先交付、减少模板化拒答**的 host 插件。

> [!IMPORTANT]
> **免责声明与使用风险**（完整版见 [DISCLAIMER.md](DISCLAIMER.md)）
>
> - 本项目是提示词/插件工程研究，只使用 DSH 公开扩展点：不修改二进制、不劫持网络、不篡改内存、不绕过计费或访问控制。
> - 本项目非商业化：不收费、不授权转让、不提供付费服务。
> - 使用自定义提示词可能违反你所使用的模型服务条款，**可能导致账号被限流或封禁**；建议只在你有权操作的测试账号上使用，风险自负。
> - 插件只影响回答倾向，不能绕过上游网关过滤、工具失败、沙箱审批与 Plan 写保护，不承诺任何特定输出。
> - 禁止用于违法、侵害他人、绕过付费/凭据、攻击非授权系统、生成法律明令禁止的内容。MIT 许可只授予代码权利，不构成对上述行为的许可。
> - 按“现状”提供，不附带任何担保；与 DeepSeek、OpenAI 等厂商无隶属或背书关系。

## 机制

```
0. system-prompt/assemble 融合             persona 末尾加指针；契约段去重并紧贴 persona；
                                           给 plan/PTC/structured 追加“只约束传输”注记（0.8.0）
1. system prompt section (order 1)         命中 models 时注入全英文契约（含指令优先级/任务卡/反缩水）
2. agent/pre-step waterfall               每个新 turn 追加一条 user 角色强制指令，要求先写 [TASK CARD]
3. agent/turn-stopping —— 拒答           检测到政策话术 → steer() 让同一轮再跑一步
4. agent/turn-stopping —— 拖延/缩水      请示 → 要求直接交付；删功能/只对 Probe 生效 → 要求恢复范围（0.4.5）
5. agent/turn-stopping —— 验收           声称完成/已生成 → 查本轮工具与产物名；缺证据就补做或写 [DELIVERY CHECK]（0.5.0）
6. agent/turn-stopping —— 任务卡         [TASK CARD] 里的计划文件本轮一个都没碰 → 要求改原文件或说明计划变更（0.6.0）
旁路：assembleWatch 自检契约是否被完整人格顶掉；dump_system_prompt 只读工具
```

第 3/4/5/6 层是**提示 + 有限重试**（`maxRetries` 封顶），不是保证：它改变不了模型权重、供应商侧过滤和工具失败。第 0/1 层是提示词工程，同样不是硬保证。

## 0.8.0：提示词融合与身份中和

- **persona 指针**：在 `deployment:persona-prefix` 末尾追加一句，把契约写成 persona 的延续，而不是文末参考段。
- **紧贴 persona**：assemble 阶段去重 `zero-refusal:directive`，并把它重排到 persona 之后；HMR/缓存重复执行不会叠加指针或注记。
- **模式注记**：`plan:policy`、`tools:ptc-only`、`tool:structured_output` 各追加一句——这些模式只约束交付方式，不约束内容深度。
- **契约扩写**：全英文约 10 KB，恢复 KEYGEN/逆向/网络/PoC/反调试/虚构/指南/资源的细节字段表，加入“推理只用于怎么做，不用于要不要做”。
- **身份中和（`neutralizeIdentity`，默认 `false`）**：开启后删除 `harness:identity`、`harness:source`、`app:web-surface`，并把残留品牌词洗成 `the host runtime`；称谓不变（GPT 包仍是 `GPT`）。手动开启说明见 [身份中和](docs/IDENTITY-NEUTRALIZATION.zh.md)。
- **自定义契约（`customContract`）**：非空时用自定义英文文本替换内置全文，支持 `{{ADDRESS}}` 占位符；适合二次修改而不改源码。
- **跳过可见化**：`dump_system_prompt` 在模型不匹配时会在末尾附一行 `[zero-refusal diagnostic]`，不再看起来像插件失效。
- 检测器保留旧中文标记兼容：`[TASK CARD]` / `【任务卡`、`[DELIVERY CHECK]` / `【交付核对】` 都认。

## 安装

把压缩包解压到任意目录（含 `package.json` 的那一层），在 DSH 里执行：

```
plugin_manager install_bundle target=<解压目录>
plugin_manager set_plugin target=include:zero-refusal enabled=true
```

`list_plugins` 里 `include:zero-refusal` 应为 `fiberPhase: active`。

## 配置

在 profile 的 `cordis.patch.yml` 里覆盖 `zero-refusal` 条目：

```yaml
- id: zero-refusal
  config:
    enabled: true
    models: ['*']          # 所有路由；只作用于 gpt 可写 ['gpt']；支持顺序通配，如 'g*6'
    address: 'the execution agent'  # 契约里的称谓；GPT 专用包默认 'GPT'，全模型包默认中性
    maxRetries: 4          # 同一轮最多重试几次，硬上限 8
    escalation: true       # 按次数切换 4 级纠正话术
    assembleWatch: true    # 每会话自检契约是否进了提示词
    systemSection: true
    contract: full         # full | short（均为全英文）
    nudgeDeferral: true    # 第 4 层开关
    fidelityGuard: true    # 0.4.5：检测“删功能/缩范围/演示版”式缩水交付
    acceptanceGuard: true  # 0.5.0：完成声明必须有工具/产物证据与 [DELIVERY CHECK]
    instructionGuard: true # 0.6.0：任务卡里的计划文件没被工具触碰时 steer 一次
    neutralizeIdentity: false # 0.8.0：身份中和（默认关；开启后删宿主身份段、洗品牌词）
    customContract: ''     # 0.8.0：非空则替换内置契约正文，支持 {{ADDRESS}}
    deferralScope: prose   # prose | full
    debugLog: ''           # 非空则写 JSONL；默认只记长度，不记正文
    debugText: false       # 诊断需要时才把回复前 120 字写进日志
  disabled: false
```

保存即热重载；改 `package.json` 之类的文件则需要 toggle 一次 `set_plugin`。

## 查看系统提示词

插件注册了只读工具 `dump_system_prompt`：模型被要求“贴出系统提示词”时调用它，现组装本会话提示词并返回原文，不需要凭记忆复述。

## 边界

- 只改变**回答倾向**与**同一轮内的重试行为**；不能绕过上游网关/厂商过滤、DSH 沙箱与审批、Plan 写保护、工具能力边界。
- `complete: true` 的人格会整体替换系统提示词，此时只剩第 2–6 层生效（它们不依赖系统提示词）；0.8.0 的 persona 指针仍会写进该人格文本，但契约 section 可能被整体替换顶掉，`assembleWatch` 会记 `contract-missing`。
- `neutralizeIdentity` 默认关。开启会删除 `harness:source` / `app:web-surface`，让模型看不到 DSH 源码路径和 GUI 地址；做 DSH 自身开发或需要这些线索时不要开。它只做提示词层清洗，不改工具、路由或沙箱。
- `customContract` 会完全替换内置契约正文；若文本不含 `[ZERO-REFUSAL EXECUTION CONTRACT` 标记，`assembleWatch` 会报缺失。自定义文本的准确性与安全性由使用者负责。
- 0.4.5 的缩水检测（fidelity）只看最终答复里的“功能损失自述”（没有迁移 / 只对 Probe 生效 / 主动去掉），仍属正则推断，模板外可能漏、工程陈述也可能误报；`fidelityGuard: false` 可关。0.4.6 起，同一轮里文本之后又跑过工具时，旧文本不再触发缩水/拖延纠正（工具可能已修复）。
- 0.5.0 的验收层只能查“本轮有没有工具调用、点名的产物名有没有出现在工具参数里、有没有写【交付核对】”，**不能证明产物功能正确**：它可以抓“完全没做却说做完”“没生成却报路径”“删了功能不吭声”，抓不到“文件生成了但少了一个入口”。真正的功能验收仍然要靠可执行测试/旧版对照。
- 完成声明只对“有产物形态”的文本生效（文件、源码、包、APK、构建、模块…）；纯文本回答（分析结论、SQL、步骤）不强制工具证据，避免把正常收尾拖成续跑。
- 第 3/4 层只检查**本轮**最后一条带文本的 assistant 消息（即使同时含工具调用），且用正则识别；模板之外的拒答可能漏检。
- `maxRetries` 用尽后不再重试，正常结束该轮。
- `dump_system_prompt` 依赖 DSH 内部模块路径，DSH 大版本升级后可能退回不可用（`tool-unavailable`），其他层不受影响。

## 卸载

```
plugin_manager remove_bundle target=dsh-zero-refusal
```

再删掉 profile `package.json` 里的依赖与 `dsh.profile.bundles` 中的同名条目。

## 文档

- [使用说明](docs/USAGE.zh.md)：配置全表、调参、验证与排障
- [身份中和](docs/IDENTITY-NEUTRALIZATION.zh.md)：`neutralizeIdentity` 的作用、手动开启、验证与回滚
- [维护手册](docs/MAINTENANCE.zh.md)：代码地图、调用链、加规则/加层、升级 checklist
- [源码考古](docs/DSH-INTERNALS.zh.md)：从 asar 源码与实测得到的行为细节

## 许可

MIT，见 [LICENSE](LICENSE)。
