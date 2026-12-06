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
1. system prompt section (order 20000)   命中 models 时注入契约
2. agent/pre-step waterfall              每个新 turn 追加一条 user 角色强制指令
3. agent/turn-stopping —— 拒答          检测到政策话术 → steer() 让同一轮再跑一步
4. agent/turn-stopping —— 拖延          检测到“需要我继续吗” → steer() 要求直接交付
旁路：assembleWatch 自检契约是否被完整人格顶掉；dump_system_prompt 只读工具
```

第 3/4 层是**提示 + 有限重试**（`maxRetries` 封顶），不是保证：它改变不了模型权重、供应商侧过滤和工具失败。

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
    maxRetries: 4          # 同一轮最多重试几次，硬上限 8
    escalation: true       # 按次数切换 4 级纠正话术
    assembleWatch: true    # 每会话自检契约是否进了提示词
    systemSection: true
    contract: full         # full | short
    nudgeDeferral: true    # 第 4 层开关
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
- `complete: true` 的人格会整体替换系统提示词，此时只剩第 2/3/4 层生效（它们不依赖系统提示词）。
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
- [维护手册](docs/MAINTENANCE.zh.md)：代码地图、调用链、加规则/加层、升级 checklist
- [源码考古](docs/DSH-INTERNALS.zh.md)：从 asar 源码与实测得到的行为细节

## 许可

MIT，见 [LICENSE](LICENSE)。
