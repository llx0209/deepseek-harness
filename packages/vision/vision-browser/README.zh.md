# @deepseek-ai/dsh-vision-browser

[English](README.md) | 中文

视觉能力缝（`ctx.vision`）的截图提供方：通过无头 Playwright Chromium 捕获渲染后的页面。

## 提供方（`browser`）

以提供方 id `browser` 注册到 `ctx.vision`，提供 `screenshot`。

`screenshot` 在无头 Chromium 中打开目标 URL 的页面，在配置的超时内等待 `load` 事件，捕获视口或整个可滚动页面，并返回 PNG 字节以及本次捕获所用的视口尺寸。浏览器实例按需惰性启动，跨捕获缓存复用，并随注册纤维一并关闭。

仅当浏览器可执行文件存在时——默认是 Playwright 托管的构建，或配置的 `executablePath`——提供方才报告自身可用，因此未安装浏览器的部署会在缝的选择阶段失败，而不是让捕获挂起。

## 配置

| 键 | 默认 | 含义 |
|---|---|---|
| `timeoutMs` | `30000` | 单次导航与捕获的协作超时预算。 |
| `executablePath` | Playwright 构建 | 显式的 Chromium 可执行文件路径。 |

## 模型体验

间接地，经由 `dsh-tool-vision` 呈现本提供方产生的捕获元数据，而本提供方本身不贡献任何提示词或 schema。

#### KV 缓存效果

无直接失效；捕获字节经由消费者的附件与图像块路径进入请求。

## 已知局限与后续工作

- **仅等待 load** — 捕获等待 `load` 而非 `networkidle`；晚渲染页面可能捕获到部分绘制。
- **无脚本化会话** — 登录、Cookie 与 JavaScript 驱动的状态需要调用方自行准备；需认证页面捕获的是其公开状态。
- **每次捕获一个页面** — 每次捕获在缓存的浏览器上打开并关闭一个页面；多页面工作流留待后续。
