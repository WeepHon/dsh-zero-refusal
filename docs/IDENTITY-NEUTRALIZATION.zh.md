# 身份中和：默认关闭，按需手动开启

**适用版本：dsh-zero-refusal 0.8.0+**

## 它是什么

默认情况下，DSH 会在系统提示词里放入几段“宿主身份”信息：`harness:identity`（例如
“You are a coding agent powered by DeepSeek Harness…）、`harness:source`（DSH 源码
checkout 路径）、`app:web-surface`（当前 Web GUI URL）。这些段不影响工具能力，但会让
模型在回答里主动提到 DSH、DeepSeek Harness 或本机 GUI 地址。

`neutralizeIdentity: true` 做两件事：

1. 删除上面三个 section / runtime context；
2. 把其余段落里残留的 `DeepSeek Harness`、`powered by dsh`、`DSH` 洗成
   `the host runtime` 等中性词（`sanitizeBrandText()`）。

它**不**改：

- 本插件的称谓 `address`：GPT 专用包仍是 `GPT`，全模型包仍是 `the execution agent`；
- 工具名、工具参数、插件名、模型路由、沙箱/审批/Plan 规则；
- 用户自己写的 persona、AGENTS.md、请求内容。

## 默认值

```yaml
neutralizeIdentity: false
```

升级到 0.8.0 不会自动打开；旧的 profile patch 不需要改。只有你手动加键或改值才会生效。

## 手动开启（profile patch 方式）

1. 找到 profile 的 patch 文件（本机默认）：

   ```
   C:\Users\WeepHon\.dsh\profiles\desktop\cordis.patch.yml
   ```

2. 找到 `zero-refusal` 条目，在 `config:` 下加一行：

   ```yaml
   - id: zero-refusal
     config:
       enabled: true
       neutralizeIdentity: true
       # 其余配置保持原样
   ```

3. 让配置重新加载（改 YAML 通常热重载；保险起见 toggle 一次）：

   ```
   plugin_manager set_plugin target=include:zero-refusal enabled=false
   plugin_manager set_plugin target=include:zero-refusal enabled=true
   ```

4. 如果插件不是从 profile patch 安装的，而是用安装器解压的 bundle，也可以直接改
   解压目录里的 `cordis.patch.yml`，把 `neutralizeIdentity: false` 改成 `true`，
   再重新 `install_bundle` / toggle。

## 验证

前提：当前会话的模型命中 `models`（GPT 包默认只命中 `gpt*`；在 deepseek 会话里验证
需要临时把 `models` 改成 `['*']`，验证后改回）。

让模型调用：

```
dump_system_prompt
```

检查返回文本：

- 不应再出现 `harness:identity` / `harness:source` / `app:web-surface` 段；
- 搜索 `DeepSeek Harness` 与 `DSH`，应只剩 `the host runtime`；
- 本插件契约段仍在，且 `You are GPT…` / `You are the execution agent…` 不变；
- 末尾若出现 `[zero-refusal diagnostic] session model … does not match models …`，
  说明是模型过滤导致契约未注入，不是身份中和失败。

日志（`debugLog` 非空时）：

```json
{"event":"apply","detail":{"config":{"neutralizeIdentity":true,...}}}
```

## 什么时候不该开

- 你正在让模型改 DSH 本身、排查 asar 内部路径或 GUI 地址：中和后模型看不到
  `harness:source` / `app:web-surface`，会失去这些线索。
- 你在做需要引用宿主品牌名的文档/对比：模型会统一写成 `the host runtime`。
- 你依赖 `harness:identity` 里的厂商/平台声明来约束模型行为：中和会删掉它；
  本插件契约仍然生效，但这是行为变化，需自行评估。

## 回滚

把 `neutralizeIdentity` 改回 `false`（或删掉该键），再 toggle 一次即可。身份段会在
下一次组装时恢复，无需重装。

## 与 `customContract` 的关系

两者独立：`neutralizeIdentity` 处理宿主品牌段，`customContract` 替换本插件契约正文。
同时开启时，自定义契约里的 `{{ADDRESS}}` 仍按 `address` 替换，宿主品牌清洗也仍会
作用于其余段落。
