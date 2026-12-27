# SwiftDown

一个适用于 Windows 和 macOS 的轻量桌面下载工具。界面使用 Tauri 2 + React/TypeScript，下载由独立 aria2 子进程完成。

## 功能

- **直链下载**：HTTP/HTTPS，多连接分段、断点续传、批量粘贴。
- **BT / 磁力**：添加本地 `.torrent` 或磁力链接，支持 DHT、PEX、做种时间和上传限速。
- **另存为**：单个直链可指定目录和文件名；每个任务也可单独覆盖默认目录。
- **多任务**：并发数可调，支持暂停、继续、全部暂停/继续、失败重试和任务筛选。
- **重启恢复**：定期保存 aria2 会话与磁力元数据，应用正常退出时再次保存。
- **安全默认值**：RPC 仅监听 `127.0.0.1`，使用随机端口和随机密钥；新任务不覆盖已有文件；移除任务默认保留文件。
- **中文界面**：实时速度、进度、剩余时间、连接数和节点数，支持浅色/深色主题。

## 下载与安装

CI 为以下目标生成安装包：

| 平台 | 目标 | 主要产物 |
| --- | --- | --- |
| Windows 10/11 x64 | `x86_64-pc-windows-msvc` | MSI / NSIS 安装包 |
| macOS Apple Silicon | `aarch64-apple-darwin` | APP / DMG |
| macOS Intel | `x86_64-apple-darwin` | APP / DMG |

当前构建配置**不包含代码签名或 Apple 公证**。Windows SmartScreen、macOS Gatekeeper 可能对未签名应用发出提示。请只运行自己构建或来源可信的安装包，不要关闭系统安全机制。正式分发时应接入平台签名证书和 Apple 公证流程。

## 使用

1. 点击“新建下载”。
2. 复制链接后打开窗口，有效链接会自动填入；也可点击“从剪贴板粘贴”或按系统粘贴快捷键。
3. 多个链接每行填写一个。只支持 HTTP、HTTPS 和 BTIH 磁力链接，不执行剪贴板中的其他内容。
4. 选择保存目录。单个直链可点击“另存为…”同时修改目录和文件名。
5. BT 下载可切换到“Torrent 文件”并选择本地种子。
6. 在“设置”中修改默认目录、并发任务数、连接数、限速和做种策略。

“移除任务”保留磁盘文件。“删除文件”会展示确认窗口，并删除该任务关联的文件及 `.aria2` 控制文件；不会递归删除父目录，也不会清理目录里的其他文件。

## 本地开发

### 环境

- Node.js 22 或更高版本
- Rust stable（通过 rustup 安装）
- macOS：Xcode Command Line Tools
- Windows：Microsoft C++ Build Tools 和 WebView2

### 启动

```bash
npm ci
npm run engine:fetch
npm run dev
```

`engine:fetch` 固定 aria2 1.37.0 和发布文件 SHA-256。Windows 使用官方预编译包；macOS 从官方源码编译当前架构，因此首次准备需要几分钟。生成的引擎不依赖 Homebrew。

### 检查与构建

```bash
npm run typecheck
npm test
npm run test:rust
npm run smoke
npm run build
```

如果 macOS 的 Finder 自动化权限导致 Tauri 默认 DMG 排版失败，可运行 `npm run build:dmg`。该命令先构建 APP，再使用 `hdiutil` 创建带“Applications”拖放入口的压缩 DMG，不调用 Finder 或 AppleScript。

`npm run smoke` 会启动仅监听本机的 Range 服务器、Tracker 和多个隔离 aria2 节点，验证 HTTP 暂停/重启续传、多连接、多任务、Torrent、磁力元数据与重启恢复，并核对下载文件 SHA-256。测试文件放在临时目录，结束后自动清理，不依赖公共下载资源。

针对指定架构构建：

```bash
npm run engine:fetch -- --target aarch64-apple-darwin
npm run build -- --target aarch64-apple-darwin
```

GitHub Actions 工作流位于 `.github/workflows/build.yml`，分别运行测试并构建三个目标。Windows 功能仍需在 Windows 实机或虚拟机验收，macOS 构建成功不能替代 Windows 验证。

## 2000 Mbps 性能说明

2000 Mbps 的网络理论载荷上限约为 **250 MB/s**，实际可用吞吐还会扣除以太网、IP 和 TLS 等开销。应用默认不限速，单服务器最多 16 个连接，并避免高延迟的全文件预分配。

要接近该速度，需要同时满足：

- 源站支持 Range 多连接且本身能提供足够带宽；BT 有足够健康、高速的 Peer。
- 端到端网络不少于 2000 Mbps，Wi-Fi、VPN、代理和运营商限速不成为瓶颈。
- SSD 能持续写入约 250 MB/s 或更高，杀毒/索引软件没有明显拖慢写入。
- CPU、内存和系统连接数没有耗尽。

**不能把“支持 2000 Mbps”理解为所有资源都必定跑满。** 单连接源站、冷门 BT 或慢速磁盘都可能远低于该速度。性能测试必须在具备相应链路和磁盘的设备上进行，并记录持续速度，而不是瞬时峰值。

## 数据与日志

设置、任务来源、aria2 会话、DHT 缓存和日志保存在系统应用数据目录中。剪贴板只在新下载窗口打开或用户点击粘贴时读取，不会持续监控。应用没有账号系统，也不上传任务列表。

日志中的链接可能包含源站提供的参数，排查问题并分享日志前请自行检查敏感信息。

## 第三方组件

aria2 的许可证、对应源码和再分发说明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。请只下载有权获取的内容，并遵守所在地区法律与资源服务条款。
