---
name: Bug report
about: 兼容性问题、误判（拒答/请示被漏检）、安装失败
title: "[bug] "
labels: bug
assignees: ''
---

## 环境

- 插件版本（`package.json` → `version`）：
- DSH 版本：
- 操作系统：
- 模型 / 路由（例如 `toolcode/gpt-6.2-sol`）：
- 安装方式（`plugin_manager install_bundle` / 第三方安装器 / 手动 link）：

## 现象

<!-- 一句话说明：预期什么、实际什么 -->

## 复现步骤

1.
2.
3.

## 日志

```text
<!-- debugLog 里与本次相关的 apply / turn-stopping / steer 行；先删除路径、账号、用户内容 -->
```

## 配置

```yaml
<!-- profile 的 cordis.patch.yml 中 zero-refusal 条目；密码/密钥不要贴 -->
```

## 已尝试

- [ ] `set_plugin include:zero-refusal false -> true` 重挂载过
- [ ] 核对过 `apply` 日志里的 `models` 是否命中当前模型
- [ ] `contract-watch` 里 `contains:true`
- [ ] 换过 `deferralScope: 'full'` / `prose` 对照

> 这不是漏洞报告入口。安全问题请走 [SECURITY.md](../../SECURITY.md)；也不要在 Issue 里贴 API Key、cookie、账号截图。
