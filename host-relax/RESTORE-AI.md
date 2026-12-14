# host-relax 1.8.8 回滚说明（给 AI Agent 的恢复手册）

> 目标：即使 DSH 打不开、原操作者不在，另一个 AI Agent 也能把宿主补丁和权限块恢复掉。
> 先读完整份，再动手；不要凭记忆猜路径。
>
> **归档功能（1.8.7 起）**：每次 apply 前原始 asar 的副本在 `~/.dsh/backups/zero-refusal-host-relax/host-patches/asar/`，文件名含 UTC 时间和 sha8，按时间排序。自动 revert 不碰这些归档；需要人工恢复时优先用它们，不要手工覆盖。
>
> **1.8.5 版本护栏**：如果 `manifest.json` 的 `hostVersion` 与当前 DSH 版本不一致，不要用 `.bak` 还原——旧 asar 会覆盖新宿主。先重装当前 DSH，再重新 apply。CLI `revert` 默认会拒绝这种回滚，只有确认后才加 `--allow-version-mismatch`。

## 0. 先判断是哪个版本

| 特征 | 版本 | 恢复方式 |
|---|---|---|
| `resources\app` 存在，`resources\app.asar` 不存在或已改名 `.bak` | 核心补丁（2.0 引擎） | 用 `.bak` 换回 asar |
| `resources\app.host-relax-staging-*` 存在 | 上次 apply 中断 | 删 staging；确认 asar 是否存在 |
| `resources\app.host-relax-revert-*` / `-old-*` 存在 | 历史旁路目录 | 可删；不要动当前 `app` |
| `cordis.patch.yml` 有 `dsh-zero-refusal-host-relax-permissions` 标记块 | 权限包 | 删标记块 |

## 1. 关键路径

安装目录（默认）：

```text
D:\DSH\resources\app.asar
D:\DSH\resources\app.asar.unpacked
D:\DSH\resources\app
D:\DSH\resources\app.asar.host-relax.bak
```

备份清单：

```text
C:\Users\<用户名>\.dsh\backups\zero-refusal-host-relax\host-patches\manifest.json
```

Profile：

```text
C:\Users\<用户名>\.dsh\profiles\desktop\cordis.patch.yml
```

## 2. 先做只读检查（不改任何文件）

```powershell
$node = "C:\Users\<用户名>\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
cd <host-relax 目录>
& $node .\bin\host-relax.js status --json
& $node .\bin\host-relax.js verify --json
& $node .\bin\host-relax.js backups --json
```

看 `state`：

- `sealed`：宿主没有应用补丁；只处理权限块（如有）。
- `applied-asar-renamed`：`app.asar` 已改名，`resources\app` 是当前加载目录。
- `extracted-unapplied`：`app` 存在但 asar 也还在；通常不需要恢复，别乱删。

`verify` 的 `backup.shaMatch` 必须是 `true` 才继续自动 restore；`false` 或 `null` 先停，按第 5 节手动处理。

## 3. DSH 打不开：手动恢复宿主

1. 完全退出 DSH（任务管理器结束所有 `DeepSeek Harness.exe`）。
2. 打开 `D:\DSH\resources`。
3. 确认 `app.asar.host-relax.bak` 存在且大小接近 209 MB。
4. 把当前 `app` 目录改名为 `app.host-relax-broken-<时间>`（不要直接删除，留证据）。
5. 把 `app.asar.host-relax.bak` 改名为 `app.asar`。
6. 如果还有 `app.host-relax-staging-*`，改名到别处或删除。
7. 启动 DSH，确认能打开。

## 4. 用 CLI 正常恢复

```powershell
# 推荐：restore 会先校验 manifest 里的 asar sha256
& $node .\bin\host-relax.js restore --yes

# 或者 revert（同一动作）
& $node .\bin\host-relax.js revert --yes

# 连同权限块一起
& $node .\bin\host-relax.js revert --yes --permissions
```

如果提示 `DSH 正在运行`，先完全退出；只有明确知道风险时才加 `--force`。
如果提示 `备份 asar 的 sha256 与 manifest 不一致`，不要加 `--force` 硬还原；先按第 5 节确认 `.bak` 是不是原文件。

## 5. 哈希不一致 / 没有 manifest

1. 不要直接覆盖 `app.asar`。
2. 保留现场：把 `resources\app.asar`、`app.asar.host-relax.bak`、`resources\app` 各复制一份到 `D:\DSH\resources\host-relax-rescue-<时间>`。
3. 比对大小：`.bak` 应接近 209,083,008 字节；明显偏小说明备份不完整。
4. 若 `.bak` 完整但 manifest 丢了：手动按第 3 节换回，并记录“未校验哈希”。
5. 若 `.bak` 也没有：只能找安装包重装 DSH；不要试图改回 `app` 里的文件来“修好”。

## 6. 手动删权限块

打开：

```text
C:\Users\<用户名>\.dsh\profiles\desktop\cordis.patch.yml
```

删除从下面这行开始，到对应结束行之间的全部内容：

```text
# >>> dsh-zero-refusal-host-relax-permissions >>>
...
# <<< dsh-zero-refusal-host-relax-permissions <<<
```

不要改动其它插件行；删完保存，重启 DSH。

## 7. 手动删 1.1 read-caps 块（如果存在）

搜索：

```text
# >>> dsh-zero-refusal-host-relax >>>
```

删除到 `# <<< dsh-zero-refusal-host-relax <<<` 为止。1.1 只改 profile 的 `tool-fs` 配置，不碰 app.asar；1.4.1 不再使用这个块。

## 8. 验证

```powershell
& $node .\bin\host-relax.js status --json
& $node .\bin\host-relax.js verify --json
```

恢复后应为：

- `state: "sealed"`；
- `app.asar` 存在，大小约 209 MB；
- `resources\app` 不存在（或已改名到别处）；
- 权限块不存在；
- read 上限回到 2000 行 / 50 KB。

如果 `status` 仍显示 `applied-asar-renamed`，说明 `.bak` 还在或 `app` 还在，按第 3 步处理。





