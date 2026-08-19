# @deepseek-ai/dsh-client-ui-deepseek-usage

DeepSeek 平台账户用量组件（DSH 客户端插件）：在聊天区右下角显示 **累计消费金额**
（蓝色 HP 条）与 **充值余额**（黄色 HP 条），每条右侧显示精确金额。

- 完整介绍与安装步骤见项目根目录 [README](../README.md)
- 数据来自本地桥接服务（`bridge/` 目录），桥接服务代理平台的
  `get_user_summary` 接口（Bearer 令牌 + `x-client-*` 头）
- 插件挂载到 `document.body`，不占用任何插槽，无注入依赖；
  凭据不进入浏览器，只存于桥接服务的本机 `config.json`

## 构建

```cmd
pnpm exec tsc -b .
pnpm exec tsdown
```

产物：`lib/client.js`（浏览器 bundle）、`lib/index.js`（node 半部）。
