/**
 * DeepSeek account usage widget: HP-style bars + settings popover.
 * Data flows through the local bridge server; nothing here ever holds the
 * platform token or API key — they stay in the bridge's config file.
 */
import { useCallback, useEffect, useState } from 'react'
import css from './UsageWidget.module.css'

const DEFAULT_BRIDGE = 'http://127.0.0.1:3777'
const BRIDGE_STORAGE_KEY = 'dsh-deepseek-usage.bridge'
const POLL_MS = 30_000
const REANCHOR_MS = 2_000

interface BridgeStatus {
  ok: boolean
  configured: { apiKey: boolean; platformToken: boolean }
}

interface BalanceData {
  ok: boolean
  total: number
  toppedUp: number
  granted: number
  currency: string
  isAvailable: boolean
  error?: string
  raw?: unknown
}

interface UsageData {
  ok: boolean
  consumed: number
  error?: string
  raw?: unknown
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(8_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return await res.json() as T
}

/** Format a money amount with the account currency symbol. */
function formatAmount(value: number | undefined, currency: string | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  const symbol = currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : currency !== undefined ? `${currency} ` : '¥'
  return `${symbol}${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

type DotState = 'ok' | 'partial' | 'offline' | 'idle'

export function UsageWidget(): JSX.Element {
  const [bridge, setBridge] = useState<string>(() => localStorage.getItem(BRIDGE_STORAGE_KEY) ?? DEFAULT_BRIDGE)
  const [status, setStatus] = useState<BridgeStatus | null>(null)
  const [balance, setBalance] = useState<BalanceData | null>(null)
  const [usage, setUsage] = useState<UsageData | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [bridgeDraft, setBridgeDraft] = useState(bridge)
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [tokenDraft, setTokenDraft] = useState('')
  const [saveMsg, setSaveMsg] = useState('')
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)
  const [pos, setPos] = useState<{ right: number; bottom: number }>({ right: 16, bottom: 104 })

  /** One full refresh: status, then balance + usage in parallel. */
  const refresh = useCallback(async (target = bridge): Promise<void> => {
    setBusy(true)
    try {
      const st = await fetchJson<BridgeStatus>(`${target}/api/status`)
      setStatus(st)
      const [bal, usg] = await Promise.all([
        st.configured.apiKey
          ? fetchJson<BalanceData>(`${target}/api/balance`)
          : Promise.resolve(null),
        st.configured.platformToken
          ? fetchJson<UsageData>(`${target}/api/usage`)
          : Promise.resolve(null),
      ])
      if (bal !== null) setBalance(bal)
      if (usg !== null) setUsage(usg)
      setLastUpdated(Date.now())
    } catch {
      setStatus(null)
      setBalance(null)
      setUsage(null)
    } finally {
      setBusy(false)
    }
  }, [bridge])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), POLL_MS)
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  /** Keep the card anchored above the composer card's top-right corner. */
  useEffect(() => {
    let seat = document.querySelector<HTMLElement>('[data-composer-seat]')
    const measure = (): void => {
      if (seat === null || seat === undefined) return // keep the default corner
      // Anchor to the last VISIBLE child (the input card in normal chat);
      // a zero-size child (empty overlay seat, not-yet-laid-out placeholder)
      // must never pull the card off-screen.
      let target: HTMLElement | null = null
      for (let i = seat.children.length - 1; i >= 0; i -= 1) {
        const child = seat.children[i]
        if (!(child instanceof HTMLElement)) continue
        const childRect = child.getBoundingClientRect()
        if (childRect.width > 0 && childRect.height > 0) {
          target = child
          break
        }
      }
      const rect = (target ?? seat).getBoundingClientRect()
      // Degenerate anchor (composer hidden / not laid out): keep the default.
      if (rect.width <= 0 || rect.height <= 0) return
      // Clamp so the 280px card always stays fully inside the viewport.
      setPos({
        right: Math.min(
          Math.max(8, Math.round(window.innerWidth - rect.right + 10)),
          Math.max(8, window.innerWidth - 288),
        ),
        bottom: Math.min(
          Math.max(8, Math.round(window.innerHeight - rect.top + 10)),
          Math.max(8, window.innerHeight - 8),
        ),
      })
    }
    measure()
    const observer = seat !== null ? new ResizeObserver(measure) : null
    if (observer !== null && seat !== null) observer.observe(seat)
    let raf = 0
    const onScroll = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    }
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', onScroll, { passive: true })
    // The conversation mounts after the plugin in some phases; re-probe until
    // the seat exists, then keep the anchor fresh as the composer grows.
    const probe = window.setInterval(() => {
      if (seat === null || !document.contains(seat)) {
        seat = document.querySelector<HTMLElement>('[data-composer-seat]')
      }
      measure()
    }, REANCHOR_MS)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', onScroll)
      window.clearInterval(probe)
      cancelAnimationFrame(raf)
    }
  }, [])

  const saveConfig = useCallback(async (): Promise<void> => {
    setSaveMsg('')
    const nextBridge = bridgeDraft.trim() || DEFAULT_BRIDGE
    if (nextBridge !== bridge) {
      localStorage.setItem(BRIDGE_STORAGE_KEY, nextBridge)
      setBridge(nextBridge)
    }
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(`${nextBridge}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(apiKeyDraft.trim() !== '' ? { apiKey: apiKeyDraft.trim() } : {}),
          ...(tokenDraft.trim() !== '' ? { platformToken: tokenDraft.trim() } : {}),
        }),
      })
      if (!res.ok) {
        setSaveMsg(`保存失败: ${res.error ?? 'unknown'}`)
        return
      }
      setSaveMsg('已保存 ✓')
      setApiKeyDraft('')
      setTokenDraft('')
      void refresh()
    } catch {
      setSaveMsg('保存失败: 桥接服务不可达')
    }
  }, [apiKeyDraft, tokenDraft, bridgeDraft, bridge, refresh])

  const offline = status === null
  const needsConfig = status !== null && !status.configured.apiKey && !status.configured.platformToken
  const partial = status !== null && !offline
    && (status.configured.apiKey !== (balance?.ok ?? false)
      || status.configured.platformToken !== (usage?.ok ?? false)
      || (status.configured.apiKey && (balance === null || balance.ok === false))
      || (status.configured.platformToken && (usage === null || usage.ok === false)))
  const dot: DotState = offline ? 'offline' : needsConfig ? 'idle' : partial ? 'partial' : 'ok'

  const consumed = usage?.ok === true ? usage.consumed : undefined
  const toppedUp = balance?.ok === true ? balance.toppedUp : undefined
  const currency = balance?.ok === true ? balance.currency : undefined

  // HP-bar fill: the two bars share one pool (consumed + topped-up), so the
  // pair always fills the track exactly — the blue slice is money already
  // spent, the yellow slice is the recharge balance left.
  const pool = (consumed ?? 0) + (toppedUp ?? 0)
  const consumedPct = pool > 0 ? Math.min(100, Math.max(0, ((consumed ?? 0) / pool) * 100)) : 0
  const toppedUpPct = pool > 0 ? Math.min(100, Math.max(0, ((toppedUp ?? 0) / pool) * 100)) : 0

  const title = [
    offline ? '桥接服务离线' : `桥接服务在线 (${bridge})`,
    balance?.ok === true ? `总余额 ${formatAmount(balance.total, balance.currency)}` : balance?.error,
    usage?.ok === true ? `累计消费 ${formatAmount(usage.consumed, currency)}` : usage?.error,
    lastUpdated !== null ? `更新于 ${new Date(lastUpdated).toLocaleTimeString('zh-CN')}` : '',
  ].filter(Boolean).join('\n')

  return (
    <div className={css.wrap} style={{ right: pos.right, bottom: pos.bottom }}>
      <button
        type="button"
        className={css.card}
        onClick={() => setOpen(v => !v)}
        title={title}
        aria-label="DeepSeek 账户用量"
      >
        <span className={`${css.dot} ${css[`dot_${dot}`]}`} aria-hidden="true" />
        <span className={css.row}>
          <span className={css.label}>累计消费</span>
          <span className={css.track}>
            <span className={`${css.fill} ${css.fillConsumed}`} style={{ width: `${consumedPct}%` }} />
          </span>
          <span className={css.amount}>{formatAmount(consumed, currency)}</span>
        </span>
        <span className={css.row}>
          <span className={css.label}>充值余额</span>
          <span className={css.track}>
            <span className={`${css.fill} ${css.fillBalance}`} style={{ width: `${toppedUpPct}%` }} />
          </span>
          <span className={css.amount}>{formatAmount(toppedUp, currency)}</span>
        </span>
      </button>

      {open && (
        <div className={css.popover} role="dialog" aria-label="DeepSeek 用量设置">
          <div className={css.popHeader}>
            <span className={css.popTitle}>DeepSeek 用量</span>
            <span className={`${css.dot} ${css[`dot_${dot}`]}`} aria-hidden="true" />
            {lastUpdated !== null && (
              <span className={css.popMeta}>{new Date(lastUpdated).toLocaleTimeString('zh-CN')}</span>
            )}
          </div>

          <div className={css.detailGrid}>
            <span className={css.detailKey}>总余额</span>
            <span className={css.detailVal}>{balance?.ok === true ? formatAmount(balance.total, balance.currency) : '—'}</span>
            <span className={css.detailKey}>充值余额</span>
            <span className={css.detailVal}>{formatAmount(toppedUp, currency)}</span>
            <span className={css.detailKey}>赠送余额</span>
            <span className={css.detailVal}>{balance?.ok === true ? formatAmount(balance.granted, balance.currency) : '—'}</span>
            <span className={css.detailKey}>累计消费</span>
            <span className={css.detailVal}>{formatAmount(consumed, currency)}</span>
          </div>

          <div className={css.bridgeLine}>
            {offline
              ? '⚠ 桥接服务未运行 — 双击启动 start-bridge.cmd 后点击刷新'
              : `桥接服务在线 (${bridge})`}
          </div>

          {balance !== null && balance.ok === false && (
            <div className={css.errLine}>余额错误：{balance.error ?? '未知'}</div>
          )}
          {usage !== null && usage.ok === false && (
            <div className={css.errLine}>消费错误：{usage.error ?? '未知'}</div>
          )}

          <label className={css.field}>
            <span>桥接地址</span>
            <input
              className={css.input}
              value={bridgeDraft}
              onChange={e => setBridgeDraft(e.target.value)}
              placeholder={DEFAULT_BRIDGE}
              spellCheck={false}
            />
          </label>
          <label className={css.field}>
            <span>API Key（可选，备用余额查询）</span>
            <input
              className={css.input}
              type="password"
              value={apiKeyDraft}
              onChange={e => setApiKeyDraft(e.target.value)}
              placeholder="sk-…（未配置平台令牌时才需要）"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className={css.field}>
            <span>平台访问令牌（userToken）</span>
            <input
              className={css.input}
              value={tokenDraft}
              onChange={e => setTokenDraft(e.target.value)}
              placeholder="粘贴 userToken 的值（查询累计消费）"
              autoComplete="off"
              spellCheck={false}
            />
            <span className={css.hint}>
              在已登录的 platform.deepseek.com 页面按 F12 → Console，运行
              JSON.parse(localStorage.getItem('userToken')).value ，复制返回的字符串粘贴到这里
            </span>
          </label>

          <div className={css.actions}>
            <button type="button" className={css.btn} onClick={() => void saveConfig()} disabled={busy}>
              保存配置
            </button>
            <button type="button" className={css.btn} onClick={() => void refresh()} disabled={busy}>
              {busy ? '刷新中…' : '立即刷新'}
            </button>
            <a className={css.link} href="https://platform.deepseek.com/usage" target="_blank" rel="noreferrer">
              平台用量页 ↗
            </a>
          </div>
          {saveMsg !== '' && <div className={css.saveMsg}>{saveMsg}</div>}

          <details className={css.debug}>
            <summary>调试：最近一次用量原始响应</summary>
            <pre className={css.debugPre}>{usage?.raw !== undefined ? JSON.stringify(usage.raw, null, 2) : '（暂无）'}</pre>
          </details>
        </div>
      )}
    </div>
  )
}
