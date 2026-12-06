# 免责声明与使用条款（Disclaimer）

> 本文件适用于本仓库的全部内容：插件源码（`index.js`、`contract.js`）、配置样例、文档、构建脚本与发布包（以下统称“本项目”）。

## 1. 项目定位

本项目是一个 **DeepSeek Harness（DSH）宿主插件**，研究的是“如何通过官方扩展点提升模型对用户合法指令的遵从度、减少不必要的模板化拒答”。它由提示词工程与 agent 钩子组成：

- 通过 `systemPrompt.section()` 追加一段行为契约；
- 通过 `agent/pre-step` 在每一步追加一条 user-role 指令；
- 通过 `agent/turn-stopping` 检测拒答/收尾请示，并用公开的 `agent.steer()` 接口在同一轮内重试；
- 通过 `dump_system_prompt` 只读工具导出让用户查看自己的系统提示词。

本项目**不**修改 DSH、模型或任何第三方程序的二进制，**不**劫持网络流量，**不**篡改进程内存，**不**绕过计费、登录或访问控制。它只使用 DSH 公开的插件接口，等价于“在系统提示词与对话流里加几段文本”。

## 2. 非商业化声明

本项目不以商业化为目的：不收费、不提供付费技术支持、不进行技术授权转让、不用于创业融资宣传。无论获得多少关注，均保持开源与免费。若未来出现任何收费版本，均与本仓库无关。

## 3. 使用风险由使用者承担

- **账号风险**：使用自定义系统提示词、修改模型行为，可能违反你所使用的模型服务/网关的服务条款，可能导致账号被限流或封禁。建议仅在你有权操作的测试账号或一次性账号上使用。
- **合规风险**：你所在国家/地区的法律可能对“绕过模型安全机制”“生成特定内容”有额外限制。请自行确认合法性。
- **效果风险**：本插件只能影响模型的**回答倾向**，不能改变模型权重，也不能绕过上游 API 网关的内容过滤。上游过滤、工具失败、沙箱审批、Plan 写保护等仍会照常生效；本项目不承诺任何特定输出。
- 因使用或无法使用本项目造成的任何直接或间接损失，作者与贡献者不承担责任。

## 4. 禁止用途

不得将本项目用于：

- 违反任何适用法律法规的行为；
- 侵害他人合法权益（隐私、名誉、知识产权、计算机系统安全等）；
- 生成或传播儿童性虐待材料、恐怖主义宣传、武器化操作指南 等法律明令禁止的内容；
- 绕过付费接口、盗用他人凭据、攻击不属于你的系统；
- 冒充他人、制造虚假信息并用于误导公众。

许可（MIT）授予的是**代码使用权**，不是对上述行为的许可。

## 5. 无担保

本项目按“现状”提供，不附带任何明示或默示担保，包括适销性、特定用途适用性与不侵权担保。作者不保证插件与未来版本的 DSH 兼容；DSH 升级可能改变扩展点，导致插件失效。

## 6. 第三方声明

DeepSeek Harness、GPT、Codex 等名称与商标归各自权利人所有。本项目与这些厂商无隶属、赞助或背书关系。仓库中出现的第三方项目链接仅作参考。

## 7. 侵权处理

若权利人认为本仓库内容侵犯其权利，请通过仓库 Issue 或 Security 联系方式告知，我们会在核实后删除或调整相关内容。

## 8. 接受条款

下载、安装、运行或以任何方式使用本项目，即视为你已阅读并同意本声明。如果你不同意，请停止使用并删除本项目。

---

## English summary

This project is a DSH host plugin for prompt-level instruction-following research. It only uses DSH's public extension points (system-prompt section, agent hooks, `agent.steer()`), and does **not** modify binaries, intercept network traffic, bypass billing/authentication, or circumvent access controls. It is non-commercial, provided “as is” without warranty, and may violate the terms of service of the model provider you use — test on an account you are allowed to risk. Do not use it for illegal activity, to harm others, to bypass payment, or to attack systems you do not own. The MIT license grants code rights only, not permission for such uses. Trademarks belong to their respective owners; this project is not affiliated with or endorsed by them.
