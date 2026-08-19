/**
 * DeepSeek account usage widget, browser half: a floating HUD card at the
 * chat area's bottom-right showing the recharge balance (yellow HP bar) and
 * the cumulative consumption (blue HP bar) of the DeepSeek platform account,
 * with exact amounts right of each bar.
 *
 * The browser cannot call DeepSeek's endpoints directly (CORS), so the card
 * reads a local bridge (deepseek-usage-bridge, 127.0.0.1:3777) that holds the
 * platform token and proxies balance + usage. The card polls the bridge every
 * 30s, anchors itself just above the composer's right edge, and opens a small
 * settings popover (paste platform token, refresh, raw JSON for debugging).
 */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { UsageWidget } from './UsageWidget.tsx'

/**
 * Client plugin body: mount the widget into a detached root under
 * document.body. The widget owns its own DOM subtree, so it needs no slot.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => {
    const host = document.createElement('div')
    host.setAttribute('data-dsh-deepseek-usage', '')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(createElement(UsageWidget))
    return () => {
      root.unmount()
      host.remove()
    }
  }, 'ui-deepseek-usage: widget mount')
}
