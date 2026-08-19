# DeepSeek Usage Bridge

本地桥接服务：让 DSH 网页界面（http://127.0.0.1:3080）能够读取 DeepSeek 开放平台
账户的**充值余额**与**累计消费金额**，绕开浏览器跨域（CORS）限制。

## 为什么需要它

- 平台接口需要 `authorization: Bearer <token>` 请求头和一组 `x-client-*` 头，
  浏览器直接跨域调用会被 CORS 预检拦截；
- 本服务运行在本机回环地址，代替浏览器完成请求，并给网页返回带 CORS 头的 JSON。

## 数据来源

`GET https://platform.deepseek.com/api/v0/users/get_user_summary`（与平台网页
用量页一致，登录令牌鉴权）一次返回全部所需数据：

- `normal_wallets[].balance` → **充值余额**（黄条）
- `bonus_wallets[].balance` → 赠送余额
- `total_costs[].amount` → **累计消费金额**（蓝条）

`api.deepseek.com/user/balance`（API Key 鉴权）保留为未配置平台令牌时的余额备选。

## 运行

```
node server.mjs
```

或双击 `start-bridge.cmd`（最小化窗口运行）。默认监听 `127.0.0.1:3777`。

## 配置

配置文件 `config.json`（与 server.mjs 同目录），由网页插件设置弹层自动写入，
也可手工编辑（参考 `config.example.json`）：

```json
{
  "platformToken": "vvUGj...（localStorage 的 userToken 值）",
  "apiKey": "sk-xxxxxxxxxxxxxxxx（可选）",
  "allowedOrigins": ["http://127.0.0.1:3080", "http://localhost:3080"]
}
```

- `platformToken`：登录 platform.deepseek.com 后，在浏览器控制台运行
  `JSON.parse(localStorage.getItem('userToken')).value` 复制得到，用于查询
  余额与累计消费；
- `apiKey`（可选）：DeepSeek 开放平台 API Key，仅在未配置 platformToken 时
  作为余额查询的备选；
- `allowedOrigins`：允许跨域访问本服务的页面来源，默认只放行 DSH 网页。

环境变量：`DSU_PORT`（端口）、`DSU_CONFIG`（配置文件路径）、`DSU_ALLOW_ALL=1`（放行任意来源）。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /api/status | 是否已配置 apiKey / platformToken |
| POST | /api/config | 保存配置（`{ apiKey?, platformToken? }`） |
| GET | /api/balance | 归一化余额：`{ total, toppedUp, granted, currency }` |
| GET | /api/usage | 归一化累计消费：`{ consumed, currency }` |
| GET | /api/raw?kind=usage | 平台原始响应（排错用） |

## 开机自启（可选）

1. 按 `Win+R` 输入 `shell:startup` 回车；
2. 把 `start-bridge.cmd` 的快捷方式放入该文件夹。

或使用任务计划程序创建登录时运行的任务，程序指向
`C:\Program Files\nodejs\node.exe`，参数填 `server.mjs` 的完整路径，
起始于本目录。

## 安全说明

- 只监听 `127.0.0.1`，不对外网开放；
- 平台令牌只保存在本机配置文件里，不会发送给任何第三方；
- 默认仅允许 DSH 网页来源跨域读取余额/消费数字（不含令牌本身）。
