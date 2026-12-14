# 宿主补丁包 host-relax 1.8.8

> 版本规则：host-relax 与主包同版本，当前主包 `1.8.8`，host-relax 也是 `1.8.8`。
>
> **1.8.7 备份**：每次 apply 前把原始 `app.asar` 复制到按时间命名的归档目录，文件名含 UTC 时间和 sha256 前缀，绝不覆盖旧归档；`backups --json` 可查看完整列表。
>
> **1.8.6 修复**：旧版补丁在 replacement 末尾加 `// [host-relax]`，会吞掉后面的逗号/大括号，导致 DSH 启动报 `SyntaxError`。1.8.6 已删除这些行内注释，并在 apply 交换 staging 前对改过的 JS 跑 `node --check`；校验失败就停止写入，宿主保持 `sealed`。
> host-relax 是独立包；主包只显示只读状态，不提供 apply/revert 按钮。改的是宿主 `app.asar`，不是 profile 的 read 上限。

## 能做什么

核心 11 项宿主补丁。purge 的第 12 项“整段系统提示词替换”由主包的契约/人格层负责，host-relax 不重复做：

- `read-caps`：read 上限 2000 行 / 50 KB / 2000 行 → 10000 行 / 1 MB / 20000 行；
- `tool-result-pruner`：禁用旧工具结果裁剪；
- `repeat-reminder`：禁用重复调用提醒；
- `subagent-depth`：子代理最大深度 1 → 10；
- `identity-strip`：剥离官方身份句；
- `web-untrusted`：外部内容提示中性化；
- `shell-denial-bash` / `shell-denial-pwsh`：改写 shell 拒绝话术；
- `escalation-hint`：升级审批提示中性化；
- `schema-approval`：schema 审批文案中性化；
- `subagent-scope`：子代理 scope 锁改写。

权限包（默认关，只有 `--permissions` 才写）：

- profile `base.mode` → `danger-full-access`；
- profile `base.policy` → `never`；
- `permission` 默认预设 → `danger-full-access`。

权限包威力大，风险集中在权限；没有隔离环境/测试账号时不要加 `--permissions`。

## 安全模型（1.4.1）

- **先 staging 后交换**：补丁写到 `resources/app.host-relax-staging-*`，全部成功后换 app/asar；失败回滚。
- **preflight**：DSH 是否运行、宿主版本、必需锚点、磁盘空间、目录可写；任何一项失败就拒绝 apply（`--force` 只跳过已知风险项）。
- **备份哈希**：manifest 记录原 asar 的 sha256；`restore`/`revert` 默认校验，不匹配拒绝，避免拿坏备份硬还原。
- **严格状态**：补丁状态 `ready / applied / partial / missing`；`partial` 不算成功。
- **保留策略**：manifest 只留最近 20 条记录；`cleanup --keep 1` 清旧旁路目录，保留最近 1 个。
- **权限原子写**：先备份 profile，再写临时文件 + 替换；冲突（已有 `base`/`permission`）默认拒绝，`--force` 才覆盖。

## 备份目录（1.8.7）

每次 `apply --yes` 在交换 staging 前，会先把原始 `app.asar` 复制一份到归档目录：

```text
C:\Users\<你>\.dsh\backups\zero-refusal-host-relax\host-patches\asar\
```

文件名格式：

```text
app-asar-2026-12-12_08-23-58-5ec8acd9.bak
        └─ UTC 时间 ─┘ └ sha256 前 8 位
```

- 同一时间/同一哈希重名时自动加 `-2`、`-3`，不覆盖已有文件；
- 复制后重新计算 sha256，不一致立即删除归档并终止 apply；
- `backups --json` 返回按时间倒序的 `archives`，`status --json` 返回最新归档；
- 原有 `resources/app.asar.host-relax.bak` 快回滚备份继续保留；归档是额外的、不参与自动 revert 的副本，专门用于误操作后人工恢复。

人工从归档恢复（DSH 已完全退出）：

```powershell
# 1. 把当前 resources\app 改名，确保不会覆盖
Rename-Item D:\DSH\resources\app app.host-relax-broken

# 2. 把归档复制回 app.asar（复制，不要移动，保留归档）
Copy-Item "C:\Users\<你>\.dsh\backups\zero-refusal-host-relax\host-patches\asar\app-asar-<时间>-<sha8>.bak" D:\DSH\resources\app.asar

# 3. 启动 DSH；正常后再删除 broken 目录
```

## 先决条件

- Windows + DSH Desktop，锚点按 DSH `0.2.2-rc.5` 与 `0.3.0-rc.2` 验证；
- 应用/还原前必须完全退出 DSH（`app.asar` 被 Windows 锁住）；
- 对 DSH 安装目录有写权限；
- 用 DSH 自带 Node 运行 CLI，例如：
  `C:\Users\<你>\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`

## CLI

在 `host-relax` 目录（含 `package.json` 那一层）运行：

```powershell
$node = "C:\Users\<你>\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"

# 只读
& $node .\bin\host-relax.js status --json
& $node .\bin\host-relax.js check --json
& $node .\bin\host-relax.js verify --json
& $node .\bin\host-relax.js backups --json
& $node .\bin\host-relax.js preflight

# 预览 / 应用（DSH 关闭后）
& $node .\bin\host-relax.js apply --dry-run
& $node .\bin\host-relax.js apply --yes
& $node .\bin\host-relax.js apply --yes --permissions

# 还原 / 恢复 / 清理
& $node .\bin\host-relax.js revert --yes
& $node .\bin\host-relax.js revert --yes --permissions
& $node .\bin\host-relax.js restore --yes
& $node .\bin\host-relax.js cleanup --keep 1

# 权限包单独操作
& $node .\bin\host-relax.js permissions-preview
& $node .\bin\host-relax.js permissions-apply --yes
& $node .\bin\host-relax.js permissions-revert --yes
```

也可以双击 `host-relax.cmd`，按菜单选。

## 补丁状态说明

| 状态 | 含义 |
|---|---|
| `ready` | 锚点命中，还没写（或已回滚） |
| `applied` | 文件已是目标值 |
| `partial` | 只命中一部分锚点，**不算成功**，apply 会拒绝必需项的部分命中 |
| `missing` | 一个锚点都没命中 |

`check` 的 `ok` 只代表“必需补丁 ready”；非必需补丁 missing 只告警，不阻塞。

## 回滚 / 救砖

1. 正常：`restore --yes`（先校验 sha256）或 `revert --yes`。1.8.5 起会比对备份 `hostVersion` 与当前 DSH：不一致默认拒绝，避免旧备份覆盖新宿主；确认后才加 `--allow-version-mismatch`。
2. DSH 打不开：把 `resources\app` 改名，把 `app.asar.host-relax.bak` 改回 `app.asar`。
3. 权限块：删 `cordis.patch.yml` 里 `dsh-zero-refusal-host-relax-permissions` 标记段。
4. 详细步骤见 [RESTORE-AI.md](../host-relax/RESTORE-AI.md)。

## UI 只读

主包设置卡显示 host-relax 状态块，但只有只读能力：

- 显示状态（sealed / 已解包 / 已应用）、CLI 版本、DSH 版本、补丁命中/生效数、备份时间；
- 按钮只有「刷新状态」「检查兼容性」；
- 没有 apply/revert，避免在 DSH 运行时误点。

## 迁移

- 从 1.4.0 升 1.4.1：重装主包；`host-relax` 也同步为 1.4.1。旧 manifest 会保留，apply 会重新备份。
- 从 1.3.x/1.2.x：如果之前应用过 1.4.1 之前的引擎，先 `revert --yes`（或手动按 `RESTORE-AI.md`），再装 1.4.1；不要两个版本叠着 apply。
- 1.1 的 `host-relax.ps1`/read-caps 标记块已废弃；如果 profile 还有 `# >>> dsh-zero-refusal-host-relax >>>`，按 `RESTORE-AI.md` 删掉。







