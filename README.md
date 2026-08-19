# DeepSeek-harness 实时余额显示 HUD

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web GUI 聊天区**右下角**以游戏 HP 条形式实时显示 DeepSeek 开放平台账户的：

- 🔵 **累计消费金额**（蓝色长条）
- 🟡 **充值余额**（黄色长条，位于蓝条下方）

每条右侧显示精确金额（如 `¥44.71` / `¥15.29`）。两条共用同一比例池，蓝条越满代表钱包越空——和游戏里"HP 越少越危险"一个道理。

## 特性

- 数据与 `platform.deepseek.com/usage` 页面**完全一致**（同一个 `get_user_summary` 接口）
- 每 30 秒自动轮询；页面重新可见时立即刷新；点击卡片可手动刷新
- 游戏 HUD 风格：半透明玻璃卡片 + 渐变 HP 条 + 发光状态点（绿=正常 / 黄=部分异常 / 灰=未配置 / 红=离线）
- 点击卡片弹出设置面板：配置令牌、查看明细（总余额/充值余额/赠送余额/累计消费）、错误信息、原始 JSON 调试
- 凭据（平台令牌）**只保存在本机**桥接服务的 `config.json`，不进浏览器、不上传任何第三方
- 零依赖：桥接服务只用 Node 内置模块（Node ≥ 18）

## 原理

浏览器页面（`127.0.0.1:3080`）无法直接调用平台接口——跨域 CORS 预检会被拦截，而且平台要求 `authorization: Bearer <userToken>` 请求头加一组 `x-client-*` 头。因此本组件由两部分组成：

```
┌─────────────────────────────┐        ┌────────────────────────────────┐
│ DSH 聊天区右下角 HUD 卡片     │  HTTP  │ 本地桥接服务 deepseek-usage-    │
│ （DSH 客户端插件）           │ ─────► │  bridge（127.0.0.1:3777，零依赖  │
│ 30s 轮询 /api/balance        │        │  Node，凭据存本机 config.json）  │
│       + /api/usage           │ ◄───── │      │ 代理请求                 │
└─────────────────────────────┘        └──────┼─────────────────────────┘
                                               ▼
                              GET platform.deepseek.com/api/v0/users/get_user_summary
                              （Bearer 令牌 + x-client-* 头）
```

`get_user_summary` 一次返回全部所需数据：

| 响应字段 | 含义 | 显示 |
|---|---|---|
| `normal_wallets[].balance` | 充值余额（现金钱包） | 🟡 黄条 |
| `bonus_wallets[].balance` | 赠送余额 | 弹层明细 |
| `total_costs[].amount` | 累计消费金额 | 🔵 蓝条 |

## 目录结构

```
DeepSeek-harness实时余额显示HUD/
├── README.md            # 本文件
├── LICENSE              # MIT
├── bridge/              # 本地桥接服务（独立运行，零依赖）
│   ├── server.mjs
│   ├── start-bridge.cmd # 双击启动
│   ├── config.example.json
│   └── README.md
└── plugin/              # DSH 客户端插件源码（需构建后随 DSH 加载）
    ├── package.json
    ├── tsconfig.json
    ├── tsdown.config.ts
    └── src/
        ├── index.ts
        └── client/
            ├── index.ts
            ├── UsageWidget.tsx
            └── UsageWidget.module.css
```

## 安装（DSH 用户）

前提：本机已能运行 DeepSeek Harness Web GUI（`dsh web`，默认 `http://127.0.0.1:3080`）。

1. **放入插件包**：把 `plugin/` 整个目录复制到 DSH 仓库的
   `packages/client/ui-deepseek-usage`（即 `<dsh仓库>/packages/client/ui-deepseek-usage`）。

2. **注册 roster**：在 `<dsh仓库>/packages/bundle/web-app/cordis.patch.yml` 的浏览器插件
   roster 段（`# ── browser plugin roster` 注释附近）追加一行：

   ```yaml
   - id: ui-deepseek-usage
     name: '@deepseek-ai/dsh-client-ui-deepseek-usage'
   ```

   并在 `<dsh仓库>/tsconfig.client.json` 的 `references` 中追加：

   ```json
   { "path": "./packages/client/ui-deepseek-usage" }
   ```

3. **链接依赖**（仓库根目录执行）：

   ```cmd
   pnpm install
   ```
   无网络时可用 `pnpm install --offline`。

4. **构建**：

   ```cmd
   pnpm exec tsc -b packages/client/ui-deepseek-usage
   cd packages/client/ui-deepseek-usage && pnpm exec tsdown
   ```

5. **重启 GUI**：重启 `dsh web`（参考你的启动方式，如 `D:\dsh\start-dsh.bat`），
   然后在浏览器**硬刷新**页面（Ctrl+Shift+R）。右下角出现 HUD 卡片即安装成功。

6. **启动桥接服务**：双击 `bridge/start-bridge.cmd`（最小化窗口，保持运行；
   如需开机自启，把快捷方式放入 `shell:startup`）。

7. **配置令牌**：点击 HUD 卡片 → 「平台访问令牌（userToken）」粘贴令牌 →
   「保存配置」→「立即刷新」。

## 获取平台令牌

1. 浏览器登录 `https://platform.deepseek.com`
2. 按 F12 → Console，运行：

   ```js
   JSON.parse(localStorage.getItem('userToken')).value
   ```

3. 复制返回的字符串（`vvUGj…` 开头），粘贴到卡片弹层并保存。

> 令牌随登录会话轮换：重新登录平台后需重新获取并保存一次。
> 令牌等于你账号的登录态，请勿泄露给他人。

## 配置（bridge/config.json）

由卡片弹层自动写入，也可手工编辑：

```json
{
  "platformToken": "vvUGj...",
  "apiKey": "sk-...（可选）",
  "allowedOrigins": ["http://127.0.0.1:3080", "http://localhost:3080"]
}
```

- `platformToken`：必需，查询余额与累计消费
- `apiKey`：可选，仅在未配置 platformToken 时作为余额查询备选（官方
  `api.deepseek.com/user/balance`）
- `allowedOrigins`：允许跨域访问桥接服务的页面来源，默认只放行 DSH 网页；
  如需放行任意来源可设环境变量 `DSU_ALLOW_ALL=1`
- 环境变量：`DSU_PORT`（默认 3777）、`DSU_CONFIG`（配置文件路径）

## 桥接服务接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /api/status | 是否已配置 apiKey / platformToken |
| POST | /api/config | 保存配置 `{ apiKey?, platformToken? }` |
| GET | /api/balance | `{ total, toppedUp, granted, currency }` |
| GET | /api/usage | `{ consumed, currency }` |
| GET | /api/raw?kind=usage | 平台原始响应（调试） |

## 故障排查

| 现象 | 原因 | 解决 |
|---|---|---|
| 卡片显示红色状态点 + 金额 "—" | 桥接服务未运行 | 双击 `start-bridge.cmd`，点「立即刷新」 |
| 「余额错误：platform error 40002」 | 令牌失效（重新登录平台后） | 重新获取 userToken 并保存 |
| 「消费错误：…」 | 同上或平台接口变更 | 查看弹层「调试：最近一次用量原始响应」 |
| 卡片不在右下角 | 页面未重载旧插件 | 硬刷新 Ctrl+Shift+R |
| 蓝黄条比例看着不对 | 两条共用 累计消费+充值余额 池 | 属预期设计：蓝条=已消耗占比 |

## 已知限制

- 数据来自平台 `get_user_summary`，与用量页一致；若平台改版接口，需同步更新
  `bridge/server.mjs`（桥接服务版本号见 `/api/status`）
- HUD 卡片为游戏式深色风格，在亮色主题下同样醒目但观感偏游戏化
- 本仓库只含源码；DSH 客户端插件需按上文构建后随 DSH 加载，无法脱离 DSH 独立运行

## 许可

MIT © minruim52-eng
