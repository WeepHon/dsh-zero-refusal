# 1.8.7 代码审计：host-relax 归档备份

- 审计日期：2026-12-12
- 审计范围：1.8.7 相对 1.8.6 的差分，重点是 `host-relax/lib/engine.js` 的备份归档、`apply/revert` 路径和文档
- 结论：变更集中在“apply 前多留一份原始 `app.asar` 归档”，没有放宽审批、沙箱、网络或工具权限；新增风险主要是磁盘占用和人工恢复路径，不是权限扩大

## 1. 这次改了什么

1. `applyCore` 在交换 staging 前调用 `archiveAsarBackup(paths, hostVersion)`。
2. 归档目录固定为：

   ```text
   %USERPROFILE%\.dsh\backups\zero-refusal-host-relax\host-patches\asar\
   ```

3. 文件名格式：

   ```text
   app-asar-<UTC yyyy-MM-dd_HH-mm-ss>-<sha256 前 8 位>.bak
   ```

4. 同名文件已存在时追加 `-2`、`-3`，不覆盖旧归档。
5. 复制后重新计算归档的 sha256；与源文件不一致就删除归档并中止 apply。
6. manifest、`status --json`、`backups --json` 增加 `archive` / `archiveDir` / `archives`。
7. 原有快速回滚备份 `resources/app.asar.host-relax.bak` 继续保留，不参与自动清理。

## 2. 安全边界

- 归档的是**原始、未打补丁**的 `app.asar`，发生在 rename 之前。
- 归档失败会抛错，apply 不会继续改宿主。
- 归档只读使用；自动 `revert` 仍然只认 `app.asar.host-relax.bak` 和 manifest，不自动挑最新归档。
- 没有新增管理员权限、没有放宽审批、没有新增网络行为。
- 归档目录在用户目录下，权限继承 `%USERPROFILE%\.dsh`；不包含 API Key、cookie 或 profile 配置。

## 3. 残余风险

### R1：磁盘增长（中）

每个归档约等于一个完整 `app.asar`（当前约 209 MB）。频繁 apply 会持续占用磁盘，目前**没有自动保留策略**。

建议：

- 只保留最近 3–5 份；
- 或把 `asar` 目录放到容量更大的盘，用 junction/symlink；
- 清理前先确认至少有一份可启动的原始 asar。

### R2：归档不参与自动 revert（低）

这是有意设计：自动 revert 只使用 `app.asar.host-relax.bak`，避免“误挑旧版本归档覆盖新宿主”。

人工从归档恢复时必须：

1. 完全退出 DSH；
2. 把当前 `resources\app` 改名，不要直接覆盖；
3. 把归档复制回 `resources\app.asar`；
4. 启动成功后再清理旧目录。

### R3：apply 的崩溃窗口（低）

交换顺序是：

```text
rename(app, app.old) -> rename(asar, asar.bak) -> rename(staging, app)
```

任何一步失败都会尝试回滚。极端情况下（进程被杀、磁盘写满、文件被占用）仍可能留下半完成现场；此时先看 `status --json` 和 `doctor`，不要重复 apply。

### R4：归档不校验 hostVersion 后再使用（信息）

归档本身带 `hostVersion` 元数据，但人工恢复脚本不会自动阻止“拿旧归档恢复新 DSH”。这是人工操作，文档已明确要求先确认版本。

### R5：归档文件时间戳（信息）

Windows 上 `copyFileSync` 可能保留源文件 mtime，因此归档的 `mtime` 看起来可能早于创建时间；文件名里的 UTC 时间才是 apply 时间，`backups --json` 也按文件名排序。

## 4. 验证

- `tests/selftest.mjs`：67 passed
- `scripts/eval.mjs`：16 passed
- `host-relax/tests/selftest.mjs`：通过
- `host-relax/tests/patch-syntax.mjs`：通过
- 隔离临时目录连续 apply 两次：生成两个不同归档，排序正确，不覆盖
- 当前真实宿主：`applied-asar-renamed`，11/11 补丁 applied，备份 sha 与 manifest 一致
- 当前归档：`app-asar-2026-12-12_08-23-58-5ec8acd9.bak`，209,083,008 B，sha 匹配

## 5. 没有覆盖的部分

- 没有在真实宿主上反复 apply/revert 做压力测试；
- 没有验证 Windows 杀进程/断电场景下的恢复；
- 没有做归档目录的自动保留/清理；
- 没有验证非 Windows 路径和权限模型；
- 没有对 `app.asar` 内容做完整供应链审计，只审计本次归档改动。

## 6. 建议

1. 先保留当前归档，不要急着清理。
2. 后续版本加 `backups prune --keep N`，默认只提示、不自动删。
3. 人工恢复前先跑 `status --json` 和 `doctor`，确认 `hostVersion`、`shaMatch`、`partial/missing`。
4. 如果 DSH 升级，先 `revert` 再升级；不要用旧归档回滚新宿主。
