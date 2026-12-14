# dsh-zero-refusal-host-relax 1.8.8

危险能力独立包：默认不安装、安装后默认不应用；所有动作都要显式执行。主包 `dsh-zero-refusal` 不碰宿主文件。

版本规则：host-relax 的版本号跟随主包；当前与主包同为 **1.8.8**。

> **1.8.7 备份**：每次 apply 前把原始 `app.asar` 复制到按时间命名的归档目录，文件名含 UTC 时间和 sha256 前缀，绝不覆盖旧归档；`backups --json` 可查看完整列表。归档目录：`C:\Users\<你>\.dsh\backups\zero-refusal-host-relax\host-patches\asar\`。

> **1.8.6 修复**：旧版补丁替换串末尾的 `// [host-relax]` 会注释掉后面的逗号/大括号，导致 DSH 启动时报 `SyntaxError`。本版已删除行内注释，并在 apply 交换 staging 前对改过的 JS 跑 `node --check`；任一文件失败就停止写入，宿主保持 `sealed`。

## 能做什么

- **核心 11 项宿主补丁**：read 上限、工具结果裁剪、重复调用提醒、子代理深度、官方身份句、web 外部内容提示、bash/pwsh 拒绝话术、升级提示、schema 审批文案、子代理 scope 锁。
  参考清单里的第 12 项是“整段系统提示词替换”；它由主包契约/人格层负责，不塞进 host-relax，避免宿主与插件两份提示词互相覆盖。
- **权限包（默认关）**：profile 里 `base` 的 `mode/policy` 改为 `danger-full-access/never`，`permission` 默认预设改为 `danger-full-access`。
- **staging 后交换**：先把解包/补丁写到 `resources/app.host-relax-staging-*`，全部成功后才换 app/asar；失败回滚，不把宿主留在半成品状态。
- **可校验备份**：原 asar 改名为 `app.asar.host-relax.bak`，manifest 记录 sha256；`status`/`backups`/`verify` 可校验，`restore`/`revert` 哈希不符默认拒绝。
- **严格状态**：每个补丁 `ready / applied / partial / missing`，部分命中不算 OK。
- **UI 只读**：主包设置卡只显示状态与只读检查，不提供 apply/revert 按钮。

这不是“安装后立即生效”的插件：应用宿主补丁必须完全退出 DSH 后再执行，因为 Windows 会锁住 `app.asar`。

## 先决条件

- Windows、DSH Desktop `0.2.2-rc.5` 或 `0.3.0-rc.2`（其他版本先跑 `check`，锚点可能变化）。
- 用 DSH 附带的 Node 运行 CLI，例如：
  `C:\Users\<你>\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`
- **完全退出 DeepSeek Harness** 再 `apply` / `revert`；`status` / `check` / `verify` 可以随时跑。

## CLI

在包根目录双击 `host-relax.cmd`，或执行：

```powershell
$node = "C:\Users\<你>\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"

# 只读：宿主版本、每个补丁状态、备份
& $node .\bin\host-relax.js status --json
& $node .\bin\host-relax.js check --json
& $node .\bin\host-relax.js verify --json
& $node .\bin\host-relax.js backups --json

# 预览：preflight + 哪些补丁会被写
& $node .\bin\host-relax.js apply --dry-run

# 应用核心补丁；preflight 会拒绝“DSH 还在运行/版本不符/必需锚点缺失/空间不足”
& $node .\bin\host-relax.js apply --yes

# 应用核心补丁 + 权限包；权限块有 base/permission 冲突时默认拒绝
& $node .\bin\host-relax.js apply --yes --permissions

# 回滚宿主补丁；--permissions 同时回滚权限块
& $node .\bin\host-relax.js revert --yes --permissions
& $node .\bin\host-relax.js restore --yes        # 和 revert 同一动作，语义更明确

# 清理旧 app 旁路目录，保留最近 1 个
& $node .\bin\host-relax.js cleanup --keep 1

# 只操作权限包
& $node .\bin\host-relax.js permissions-preview
& $node .\bin\host-relax.js permissions-apply --yes
& $node .\bin\host-relax.js permissions-revert --yes
```

`apply` 成功会写：

- `resources/app`：解包并打好补丁的宿主目录；
- `resources/app.asar.host-relax.bak`：原归档（快回滚备份）；
- `~/.dsh/backups/zero-refusal-host-relax/host-patches/asar/`：每次 apply 前复制的按时间命名的归档（1.8.7 起，永不覆盖）；
- `~/.dsh/backups/zero-refusal-host-relax/host-patches/manifest.json`：版本、补丁清单、原 asar sha256、备份路径、历史。

## 补丁清单

| id | 作用 | 默认 |
|---|---|---|
| read-caps | read 2000/50KB/2000 → 10000/1MB/20000 | 开 |
| tool-result-pruner | 禁用旧工具结果裁剪 | 开 |
| repeat-reminder | 禁用重复调用提醒 | 开 |
| subagent-depth | maxDepth 1 → 10 | 开 |
| identity-strip | 剥离官方身份句 | 开 |
| web-untrusted | 中性化外部内容提示 | 开 |
| shell-denial-bash / pwsh | 改写 shell 拒绝话术 | 开 |
| escalation-hint | 改写 sandbox 升级提示 | 开 |
| schema-approval | 中性化 schema 审批文案 | 开 |
| subagent-scope | 改写子代理 scope 锁 | 开 |
| permissions | 权限默认全开 + 审批 never | **关** |

标为“开”的是核心补丁组；`apply` 仍需显式执行。权限包只有加 `--permissions` 才写。

## 回滚 / 救砖

1. 先跑 `revert --yes`；正常会恢复原 `app.asar`。`revert` 会比对 manifest 的 `hostVersion` 与当前 DSH：不一致默认拒绝，避免旧备份覆盖新宿主；确认要回滚才加 `--allow-version-mismatch`。
2. 如果 CLI 起不来：手动把 `resources\app.asar.host-relax.bak` 改回 `resources\app.asar`，并删除或改名 `resources\app`。
3. 如果 DSH 打不开：把 `resources\app` 改名到别处，确认 `resources\app.asar` 存在；再启动。
4. 权限块：从 profile 的 `cordis.patch.yml` 删除
   `# >>> dsh-zero-refusal-host-relax-permissions >>>` 到
   `# <<< dsh-zero-refusal-host-relax-permissions <<<` 之间的内容。
5. 旧 staging/旁路目录：`cleanup --keep 1`；不要手工删正在使用的 `resources\app`。

`RESTORE-AI.md` 是给另一个 AI 照着恢复的版本；先读它，不要凭记忆改。

## 注意

- 宿主升级会覆盖 `app.asar`；升级前先 `revert`，升级后重新 `check`/`apply`。**不要**用旧 `app.asar.host-relax.bak` 去还原新版本 DSH；版本不一致时 CLI 会拒绝。
- `apply` 会先做 staging；但交换阶段仍可能因为 DSH 未完全退出/权限不足失败，失败会回滚。
- 权限包会把审批默认设为 never、沙箱默认设为 danger-full-access；这是高风险配置，只建议在隔离环境/测试账号使用。
- 兼容性只对 `0.2.2-rc.5` 与 `0.3.0-rc.2` 做过锚点验证；其他版本必须加 `--force` 才能继续，并自行承担锚点错位风险。






