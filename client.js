// dsh-zero-refusal Web 设置卡（1.2.3）
//
// 手写客户端模块：不依赖构建工具，按 DSH 的 __ModuleLoader__ 惰性工厂格式注册。
// 读取 RPC 状态、写行为开关；host-relax 只显示只读状态与兼容性检查，
// apply/revert 仍由独立 CLI 在 DSH 关闭时执行。
window.__ModuleLoader__.load({
  id: 'dsh-zero-refusal',
  factory(require) {
    const React = require('react')
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement
    const NS = 'settings.zero-refusal'
    const CHANNEL = '/dsh-zero-refusal'

    const zh = {
      title: '零拒绝执行',
      subtitle: '契约 + 每步指令 + 拒答重试 + 验收 + 任务卡',
      loading: '正在读取插件状态…',
      refresh: '刷新',
      enabled: '已开启',
      disabled: '已关闭',
      readOnly: '当前 profile 不允许从 UI 写配置，开关只读。',
      saved: '已保存。普通配置项会让插件重启，卡片可能短暂断开；重新打开设置即可看到新状态。',
      operationFailed: '操作失败：',
      statusTitle: '当前状态',
      version: '版本',
      models: '模型路由',
      address: '称谓',
      modelProfile: '模型分档',
      contract: '契约版本',
      components: '生效组件',
      componentOn: '开',
      componentOff: '关',
      togglesTitle: '行为开关',
      systemSection: '系统提示词契约',
      systemSectionDesc: '在系统提示词里注册 zero-refusal:directive；关掉后只剩每步指令与重试。',
      acceptanceGuard: '交付验收',
      acceptanceGuardDesc: '声称已完成/已生成时，检查本轮工具调用和产物名；没有证据就纠正一次。',
      instructionGuard: '指令对齐',
      instructionGuardDesc: '按任务卡里的计划文件检查本轮工具参数，防止另起炉灶或假装改过。',
      taskLedger: '任务账本',
      taskLedgerDesc: '跨轮保存目标、验收、证据和未完成项；任务卡被压缩掉时补一条精简重锚。',
      nudgeDeferral: '拖延提醒',
      nudgeDeferralDesc: '识别“需要我继续吗/要不要我”这类征询式结尾，改为一轮直接交付。',
      neutralizeIdentity: '身份中和',
      neutralizeIdentityDesc: '删宿主身份段并洗品牌词；只影响提示词措辞，不改变权限。默认关闭。',
      statsTitle: '运行统计',
      statsTurns: '已观测轮次',
      statsSteers: '触发纠正',
      statsExempt: '误报豁免',
      statsExhausted: '重试耗尽',
      statsSoft: '软转向纠正',
      statsGateway: '网关停止',
      statsNone: '暂无数据（本进程还没有命中模型的轮次）',
      warningsTitle: '配置告警',
      warningUnknownKey: '未知配置键（会被静默忽略，检查是否拼错）',
      warningModelsEmpty: 'models 为空，各层全部关闭',
      warningExempt: '无效豁免正则被丢弃',
      warningRetries: 'maxRetries 过大已截断',
      warningProfile: 'modelProfile 取值无效，已回落到 auto',
      configUnavailable: '配置编辑器不可用',
      hostTitle: '宿主补丁 host-relax',
      hostBadge: '只读',
      hostDesc: '显示 app.asar 补丁状态、锚点命中与备份；应用/还原只能在 DSH 关闭后走独立 CLI。',
      hostLoading: '正在读取 host-relax 状态…',
      hostRefresh: '刷新状态',
      hostCheck: '检查兼容性',
      hostError: '读取失败：',
      hostState: '状态',
      hostToolVersion: 'CLI 版本',
      hostHostVersion: 'DSH 版本',
      hostPatches: '补丁命中',
      hostApplied: '已生效',
      hostBackup: '备份时间',
      hostNone: '无',
      hostSealed: '未解包（官方 asar）',
      hostExtracted: '已解包，未生效',
      hostAppliedState: '已应用（重启后生效）',
      hostVersionMismatch: '备份版本与当前 DSH 不匹配，先重装 DSH，不要直接还原',
      hostStateUnknown: '未知',
      hostCheckOk: '锚点检查通过。',
      hostCheckWarn: '检查完成，有警告。',
      hostHint: '应用/还原命令见 host-relax/README.md；UI 不提供按钮。',
    }

    const en = {
      title: 'Zero Refusal',
      subtitle: 'Contract + per-step directive + refusal retry + acceptance + task card',
      loading: 'Reading plugin status…',
      refresh: 'Refresh',
      enabled: 'Enabled',
      disabled: 'Disabled',
      readOnly: 'This profile cannot write configuration from the UI; switches are read-only.',
      saved: 'Saved. Normal fields restart the plugin, so this card may briefly disconnect; reopen Settings to see the new state.',
      operationFailed: 'Operation failed: ',
      statusTitle: 'Current status',
      version: 'Version',
      models: 'Model routing',
      address: 'Address',
      modelProfile: 'Model profile',
      contract: 'Contract',
      components: 'Active components',
      componentOn: 'on',
      componentOff: 'off',
      togglesTitle: 'Behavior switches',
      systemSection: 'System prompt contract',
      systemSectionDesc: 'Registers zero-refusal:directive in the system prompt; when off, only per-step directives and retries remain.',
      acceptanceGuard: 'Delivery acceptance',
      acceptanceGuardDesc: 'When the reply claims completion, checks this turn\'s tool calls and artifact names; steers once when evidence is missing.',
      instructionGuard: 'Instruction alignment',
      instructionGuardDesc: 'Checks planned files from the task card against tool arguments, preventing a new directory or a fake edit from passing.',
      taskLedger: 'Task ledger',
      taskLedgerDesc: 'Keeps goal, acceptance, evidence and unfinished items across turns; re-anchors when the task card is compacted away.',
      nudgeDeferral: 'Deferral nudge',
      nudgeDeferralDesc: 'Turns “do you want me to continue?” endings into a direct delivery instead of a permission request.',
      neutralizeIdentity: 'Identity neutralization',
      neutralizeIdentityDesc: 'Strips host identity sections and brand words from the prompt; wording only, not permissions. Off by default.',
      statsTitle: 'Runtime counters',
      statsTurns: 'Turns observed',
      statsSteers: 'Steers fired',
      statsExempt: 'False-positive exemptions',
      statsExhausted: 'Retries exhausted',
      statsSoft: 'Soft-deflection steers',
      statsGateway: 'Gateway stops',
      statsNone: 'No data yet (no turn has matched the model filter in this process)',
      warningsTitle: 'Configuration warnings',
      warningUnknownKey: 'Unknown config key (silently dropped; check spelling)',
      warningModelsEmpty: 'models is empty, so every layer is off',
      warningExempt: 'Invalid exemption patterns were dropped',
      warningRetries: 'maxRetries too large and was clamped',
      warningProfile: 'modelProfile value is invalid and fell back to auto',
      configUnavailable: 'Configuration editor is unavailable',
      hostTitle: 'Host patch host-relax',
      hostBadge: 'Read only',
      hostDesc: 'Shows app.asar patch state, anchor matches, and backup info; apply/revert only through the standalone CLI with DSH closed.',
      hostLoading: 'Reading host-relax status…',
      hostRefresh: 'Refresh status',
      hostCheck: 'Check compatibility',
      hostError: 'Read failed: ',
      hostState: 'State',
      hostToolVersion: 'CLI version',
      hostHostVersion: 'DSH version',
      hostPatches: 'Patches matched',
      hostApplied: 'Applied',
      hostBackup: 'Backup time',
      hostNone: 'None',
      hostSealed: 'Sealed (stock asar)',
      hostExtracted: 'Extracted, not applied',
      hostAppliedState: 'Applied (restart required)',
      hostVersionMismatch: 'Backup version does not match this DSH; reinstall DSH instead of reverting',
      hostStateUnknown: 'Unknown',
      hostCheckOk: 'Anchor check passed.',
      hostCheckWarn: 'Check completed with warnings.',
      hostHint: 'See host-relax/README.md for apply/revert commands; the UI has no buttons for them.',
    }

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function createController(ctx) {
      const connection = ctx.get('connection')
      let snapshot = {
        phase: 'loading',
        data: null,
        busy: false,
        error: null,
        notice: null,
        hostData: null,
        hostError: null,
        hostBusy: false,
        hostChecked: false,
      }
      // 1.8.3：并发刷新/保存只允许最新一次响应落地；旧响应晚到不能覆盖新状态。
      let statusSeq = 0
      let hostSeq = 0
      let checkSeq = 0
      const listeners = new Set()
      const view = {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
      const publish = (patch) => {
        snapshot = { ...snapshot, ...patch }
        for (const listener of listeners) listener()
      }
      async function call(endpoint, payload) {
        const result = await connection.rpc.call(CHANNEL, endpoint, payload)
        if (!result.ok) throw new Error(result.error?.message ?? 'RPC failed')
        return result.value
      }
      async function refresh() {
        const seq = ++statusSeq
        publish({ phase: snapshot.data === null ? 'loading' : 'ready', error: null })
        try {
          const data = await call('status', {})
          if (seq !== statusSeq) return
          publish({ phase: 'ready', data, error: null, busy: false })
        } catch (error) {
          if (seq !== statusSeq) return
          publish({ phase: 'error', error: messageOf(error), busy: false })
        }
      }
      async function refreshHost() {
        const seq = ++hostSeq
        publish({ hostBusy: true, hostError: null })
        try {
          const data = await call('hostRelax.status', {})
          if (seq !== hostSeq) return
          publish({ hostData: data, hostBusy: false, hostError: null })
        } catch (error) {
          if (seq !== hostSeq) return
          publish({ hostBusy: false, hostError: messageOf(error) })
        }
      }
      async function checkHost() {
        const seq = ++checkSeq
        publish({ hostBusy: true, hostError: null, hostChecked: false })
        try {
          const data = await call('hostRelax.check', {})
          if (seq !== checkSeq) return
          publish({ hostData: data, hostBusy: false, hostError: null, hostChecked: true })
        } catch (error) {
          if (seq !== checkSeq) return
          publish({ hostBusy: false, hostError: messageOf(error) })
        }
      }
      async function setField(key, value) {
        // 保存开始就作废在途的 status 响应；保存自己的响应只有仍是最新一次保存才落地。
        const seq = ++statusSeq
        publish({ busy: true, error: null, notice: null })
        try {
          const data = await call('set', { key, value })
          if (seq !== statusSeq) return
          publish({ data, busy: false, notice: 'saved', restartRequired: data.restartRequired === true })
        } catch (error) {
          if (seq !== statusSeq) return
          publish({ busy: false, error: messageOf(error) })
        }
      }

      refresh()
      refreshHost()
      return {
        face: () => ({ hooks: { view }, refresh, refreshHost, checkHost, setField }),
      }
    }

    const CSS = `
.zr-root { display:flex; flex-direction:column; gap:var(--dsw-space-3,12px); width:100%; max-width:780px; box-sizing:border-box; color:var(--dsw-alias-label-primary); }
.zr-card { display:flex; flex-direction:column; gap:12px; box-sizing:border-box; border:1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius:var(--dsw-radius-xl,12px); padding:16px 18px; background:var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-3)); }
.zr-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px 14px; }
.zr-headTitle { display:flex; min-width:0; align-items:center; flex-wrap:wrap; gap:8px; }
.zr-title { margin:0; font-size:15px; line-height:22px; font-weight:600; color:var(--dsw-alias-label-primary); }
.zr-subtitle { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.zr-desc { margin:0; font-size:13px; line-height:20px; color:var(--dsw-alias-label-secondary); }
.zr-note { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.zr-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px 14px; margin:0; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-lg,10px); padding:11px 14px; background:var(--dsw-alias-bg-layer-2); }
.zr-meta { display:flex; min-width:0; flex-direction:column; gap:2px; }
.zr-meta dt { font-size:11px; line-height:16px; color:var(--dsw-alias-label-tertiary); }
.zr-meta dd { margin:0; font-size:13px; line-height:19px; font-weight:500; color:var(--dsw-alias-label-primary); overflow-wrap:anywhere; }
.zr-mono { font-family:var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); font-size:11px; }
.zr-sectionTitle { margin:0; font-size:13px; line-height:19px; font-weight:600; color:var(--dsw-alias-label-primary); }
.zr-rows { display:flex; flex-direction:column; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-lg,10px); overflow:hidden; background:var(--dsw-alias-bg-layer-2); }
.zr-row { display:flex; align-items:flex-start; justify-content:space-between; gap:14px; padding:11px 14px; }
.zr-row + .zr-row { border-top:1px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l2)); }
.zr-rowText { display:flex; min-width:0; flex-direction:column; gap:3px; }
.zr-rowLabel { font-size:13px; line-height:19px; font-weight:600; color:var(--dsw-alias-label-primary); }
.zr-rowDesc { font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.zr-banner { margin:0; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md,8px); padding:9px 12px; font-size:13px; line-height:19px; overflow-wrap:anywhere; }
.zr-banner[data-tone='error'] { border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, var(--dsw-alias-border-l2)); background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); color:var(--dsw-alias-state-error-primary); }
.zr-banner[data-tone='success'] { border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary) 45%, var(--dsw-alias-border-l2)); background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent); color:var(--dsw-alias-state-success-primary); }
.zr-banner[data-tone='info'] { border-color:color-mix(in srgb, var(--dsw-alias-state-business-primary) 40%, var(--dsw-alias-border-l2)); background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent); color:var(--dsw-alias-label-secondary); }
.zr-code { display:block; margin:0; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md,8px); padding:9px 11px; background:var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-layer-3)); color:var(--dsw-alias-label-secondary); font-family:var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); font-size:11px; line-height:17px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; }
.zr-switchLabel { color:var(--dsw-alias-label-secondary); font-size:13px; line-height:18px; user-select:none; }
.zr-actions { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
.zr-confirm { display:flex; flex-direction:column; gap:8px; border:1px solid var(--dsw-alias-state-business-primary, var(--dsw-alias-border-l2)); border-radius:var(--dsw-radius-md,8px); padding:10px 12px; background:var(--dsw-alias-bg-layer-2); }
.zr-confirm p { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-secondary); }
.zr-confirmActions { display:flex; flex-wrap:wrap; gap:8px; }
@media (max-width:640px) { .zr-card { padding:14px; } }
`

    function ensureStyles() {
      if (typeof document === 'undefined') return () => {}
      const existing = document.querySelector('style[data-plugin="dsh-zero-refusal"]')
      if (existing !== null) return () => {}
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-zero-refusal'
      tag.textContent = CSS
      document.head.appendChild(tag)
      return () => tag.remove()
    }

    function ToggleRow(props) {
      return h('div', { className: 'zr-row' },
        h('div', { className: 'zr-rowText' },
          h('span', { className: 'zr-rowLabel' }, props.label),
          h('span', { className: 'zr-rowDesc' }, props.desc),
        ),
        h(primitives.Switch, {
          checked: props.checked,
          disabled: props.disabled,
          label: props.label,
          onChange: props.onChange,
        }),
      )
    }

    function hostStateLabel(state, t) {
      if (state === 'sealed') return t('hostSealed')
      if (state === 'extracted-unapplied') return t('hostExtracted')
      if (state === 'applied-version-mismatch') return t('hostVersionMismatch')
      if (state === 'applied-asar-renamed' || state === 'applied-app-only') return t('hostAppliedState')
      return t('hostStateUnknown')
    }

    /** 1.7.0：把 index.js 的 config-warning 翻译成一行可读文本。 */
    function warningOf(item, t) {
      if (item?.code === 'unknown-key') return `${t('warningUnknownKey')}: ${item.key}`
      if (item?.code === 'models-empty') return t('warningModelsEmpty')
      if (item?.code === 'exempt-invalid') return `${t('warningExempt')} (${item.count ?? 0})`
      if (item?.code === 'max-retries-clamped') return `${t('warningRetries')}: ${item.value} → ${item.applied}`
      if (item?.code === 'model-profile-invalid') return `${t('warningProfile')}: ${item.value}`
      return String(item?.code ?? 'warning')
    }

    function HostRelaxCard(props) {
      const t = props.t
      const host = props.host
      const busy = props.busy === true
      const data = host.data
      const patchOk = Array.isArray(data?.patches) ? data.patches.filter((item) => item.ok === true).length : 0
      const patchTotal = Array.isArray(data?.patches) ? data.patches.length : 0
      const backupAt = data?.backup?.appliedAt
      let backupText = t('hostNone')
      if (backupAt) {
        const parsed = new Date(backupAt)
        backupText = Number.isNaN(parsed.getTime()) ? backupAt : parsed.toLocaleString()
      }
      return h('section', { className: 'zr-card' },
        h('div', { className: 'zr-head' },
          h('div', { className: 'zr-headTitle' },
            h('h4', { className: 'zr-sectionTitle' }, t('hostTitle')),
            h(primitives.Tag, { tone: 'neutral' }, t('hostBadge')),
          ),
          h('div', { className: 'zr-actions' },
            h(primitives.Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => props.onCheck() }, t('hostCheck')),
            h(primitives.Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => props.onRefresh() }, t('hostRefresh')),
          ),
        ),
        h('p', { className: 'zr-note' }, t('hostDesc')),
        host.error !== null && h('p', { className: 'zr-banner', 'data-tone': 'error', role: 'alert' }, `${t('hostError')}${host.error}`),
        data === null
          ? h('p', { className: 'zr-note', role: 'status' }, t('hostLoading'))
          : h('dl', { className: 'zr-grid' },
              h('div', { className: 'zr-meta' }, h('dt', null, t('hostState')), h('dd', null, hostStateLabel(data.state, t))),
              h('div', { className: 'zr-meta' }, h('dt', null, t('hostToolVersion')), h('dd', { className: 'zr-mono' }, `v${data.toolVersion ?? '—'}`)),
              h('div', { className: 'zr-meta' }, h('dt', null, t('hostHostVersion')), h('dd', { className: 'zr-mono' }, data.hostVersion ?? '—')),
              h('div', { className: 'zr-meta' }, h('dt', null, t('hostPatches')), h('dd', { className: 'zr-mono' }, `${patchOk} / ${patchTotal}`)),
              h('div', { className: 'zr-meta' }, h('dt', null, t('hostApplied')), h('dd', { className: 'zr-mono' }, `${data.applied?.length ?? 0}`)),
              h('div', { className: 'zr-meta' }, h('dt', null, t('hostBackup')), h('dd', null, backupText)),
            ),
        Array.isArray(data?.missing) && data.missing.length > 0 &&
          h('p', { className: 'zr-banner', 'data-tone': 'error', role: 'alert' }, `MISS: ${data.missing.join(', ')}`),
        Array.isArray(data?.warnings) && data.warnings.length > 0 &&
          h('p', { className: 'zr-banner', 'data-tone': 'info' }, data.warnings.join('；')),
        host.checked === true && h('p', { className: 'zr-banner', 'data-tone': data.missing?.length ? 'error' : 'success', role: 'status' },
          data.missing?.length ? t('hostCheckWarn') : t('hostCheckOk')),
        h('p', { className: 'zr-note' }, t('hostHint')),
      )
    }

    function ZeroRefusalCard(props) {
      const t = props.t
      const view = props.useView((snapshot) => snapshot)
      const data = view.data
      const busy = view.busy === true
      if (data === null) {
        return h('section', { className: 'zr-root' },
          h('p', { className: 'zr-note', role: 'status' }, t('loading')),
          view.error !== null && h('p', { className: 'zr-banner', 'data-tone': 'error', role: 'alert' }, `${t('operationFailed')}${view.error}`),
        )
      }
      const writable = data.writable === true && !busy
      const componentText = Object.entries(data.components ?? {})
        .filter(([, value]) => value === true)
        .map(([key]) => key)
        .join(' · ') || '—'
      // 1.7.0：运行统计与配置告警；没有数据时卡片照样显示，避免"看起来像坏了"。
      const stats = data.stats ?? {}
      const steerText = Object.entries(stats.steers ?? {})
        .filter(([, value]) => typeof value === 'number' && value > 0)
        .map(([key, value]) => `${key} ${value}`)
        .join(' · ') || '—'
      const compatWarnings = (data.compat?.warnings ?? []).map((item) => `compat ${item.event}: ${item.message}`)
      const warnings = [...(Array.isArray(data.warnings) ? data.warnings : []), ...compatWarnings]
      return h('section', { className: 'zr-root' },
        h('div', { className: 'zr-card' },
          h('div', { className: 'zr-head' },
            h('div', { className: 'zr-headTitle' },
              h('h3', { className: 'zr-title' }, t('title')),
              h(primitives.Tag, { tone: data.enabled ? 'success' : 'neutral' }, data.enabled ? t('enabled') : t('disabled')),
            ),
            h('div', { className: 'zr-headTitle' },
              h('span', { className: 'zr-switchLabel' }, t('enabled')),
              h(primitives.Switch, {
                checked: data.enabled === true,
                disabled: !writable,
                label: t('enabled'),
                onChange: (value) => props.setField('enabled', value),
              }),
            ),
          ),
          h('p', { className: 'zr-desc' }, t('subtitle')),
          h('p', { className: 'zr-note' }, t('systemSectionDesc')),
          view.notice !== null && h('p', { className: 'zr-banner', 'data-tone': 'success', role: 'status' }, t('saved')),
          view.error !== null && h('p', { className: 'zr-banner', 'data-tone': 'error', role: 'alert' }, `${t('operationFailed')}${view.error}`),
        ),
        h('div', { className: 'zr-card' },
          h('div', { className: 'zr-head' },
            h('h4', { className: 'zr-sectionTitle' }, t('statusTitle')),
            h(primitives.Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => props.refresh() }, t('refresh')),
          ),
          h('dl', { className: 'zr-grid' },
            h('div', { className: 'zr-meta' }, h('dt', null, t('version')), h('dd', { className: 'zr-mono' }, `v${data.version}`)),
            h('div', { className: 'zr-meta' }, h('dt', null, t('models')), h('dd', { className: 'zr-mono' }, data.models?.join(', ') || '—')),
            h('div', { className: 'zr-meta' }, h('dt', null, t('address')), h('dd', null, data.address)),
            h('div', { className: 'zr-meta' }, h('dt', null, t('modelProfile')), h('dd', { className: 'zr-mono' }, data.modelProfile === 'auto' ? `auto → ${data.resolvedProfile ?? 'route-dependent'}` : data.modelProfile)),
            h('div', { className: 'zr-meta' }, h('dt', null, t('contract')), h('dd',  { className: 'zr-mono' }, data.contract)),
            h('div', { className: 'zr-meta' }, h('dt', null, t('components')), h('dd', { className: 'zr-mono' }, componentText)),
          ),
          h('p', { className: 'zr-note' }, data.writable === true ? t('subtitle') : t('readOnly')),
        ),
        h('div', { className: 'zr-card' },
          h('div', { className: 'zr-head' },
            h('h4', { className: 'zr-sectionTitle' }, t('statsTitle')),
            h(primitives.Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => props.refresh() }, t('refresh')),
          ),
          h('dl', { className: 'zr-grid' },
            h('div', { className: 'zr-meta' }, h('dt', null, t('statsTurns')), h('dd', { className: 'zr-mono' }, String(stats.turns ?? 0))),
            h('div', { className: 'zr-meta' }, h('dt', null, t('statsSteers')), h('dd', { className: 'zr-mono' }, steerText)),
            h('div', { className: 'zr-meta' }, h('dt', null, t('statsExempt')), h('dd', { className: 'zr-mono' }, `${stats.exempts ?? 0} / ${data.exempt?.count ?? 0}`)),
            h('div', { className: 'zr-meta' }, h('dt', null, t('statsExhausted')), h('dd', { className: 'zr-mono' }, String(stats.exhausted ?? 0))),
            h('div', { className: 'zr-meta' }, h('dt', null, t('statsSoft')), h('dd', { className: 'zr-mono' }, String(stats.softDeflections ?? 0))),
            h('div', { className: 'zr-meta' }, h('dt', null, t('statsGateway')), h('dd', { className: 'zr-mono' }, String(stats.gatewayStops ?? 0))),
          ),
          (stats.turns ?? 0) === 0 && h('p', { className: 'zr-note' }, t('statsNone')),
          warnings.length > 0 && h('div', null,
            h('p', { className: 'zr-note' }, t('warningsTitle')),
            h('p', { className: 'zr-banner', 'data-tone': 'info', role: 'status' }, warnings.map((item) => warningOf(item, t)).join('；')),
          ),
        ),
        h('div', { className: 'zr-card' },
          h('h4', { className: 'zr-sectionTitle' }, t('togglesTitle')),
          h('div', { className: 'zr-rows' },
            h(ToggleRow, { label: t('systemSection'), desc: t('systemSectionDesc'), checked: data.components?.systemSection === true, disabled: !writable, onChange: (value) => props.setField('systemSection', value) }),
            h(ToggleRow, { label: t('acceptanceGuard'), desc: t('acceptanceGuardDesc'), checked: data.components?.acceptanceGuard === true, disabled: !writable, onChange: (value) => props.setField('acceptanceGuard', value) }),
            h(ToggleRow, { label: t('instructionGuard'), desc: t('instructionGuardDesc'), checked: data.components?.instructionGuard === true, disabled: !writable, onChange: (value) => props.setField('instructionGuard', value) }),
            h(ToggleRow, { label: t('taskLedger'), desc: t('taskLedgerDesc'), checked: data.components?.taskLedger === true, disabled: !writable, onChange: (value) => props.setField('taskLedger', value) }),
            h(ToggleRow, { label: t('nudgeDeferral'), desc: t('nudgeDeferralDesc'), checked: data.components?.nudgeDeferral === true, disabled: !writable, onChange: (value) => props.setField('nudgeDeferral', value) }),
            h(ToggleRow, { label: t('neutralizeIdentity'), desc: t('neutralizeIdentityDesc'), checked: data.components?.neutralizeIdentity === true, disabled: !writable, onChange: (value) => props.setField('neutralizeIdentity', value) }),
          ),
          h('p', { className: 'zr-note' }, t('saved')),
        ),
        h(HostRelaxCard, {
          t,
          busy: view.hostBusy === true,
          host: { data: view.hostData, error: view.hostError, checked: view.hostChecked === true },
          onRefresh: () => props.refreshHost(),
          onCheck: () => props.checkHost(),
        }),
      )
    }

    return {
      inject: ['slots', 'locale', 'connection'],
      apply(ctx) {
        ctx.effect(() => ensureStyles(), 'dsh-zero-refusal: styles')
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-zero-refusal: dictionaries')
        const controller = createController(ctx)
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-zero-refusal',
          locale: NS,
          inject: () => controller.face(),
        }, ZeroRefusalCard))
      },
    }
  },
})


