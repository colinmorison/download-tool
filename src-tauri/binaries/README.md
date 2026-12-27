# aria2 sidecar

运行 `npm run engine:fetch` 会为当前平台准备固定版本的 aria2，并按 Tauri 约定命名：

- `aria2c-aarch64-apple-darwin`
- `aria2c-x86_64-apple-darwin`
- `aria2c-x86_64-pc-windows-msvc.exe`

Windows 使用 aria2 官方发布包。macOS 从相同版本的官方源码构建，仅链接 macOS 系统库，不依赖用户安装 Homebrew。发布包及对应源码的 SHA-256 固定在 `scripts/fetch-aria2.mjs`。

这些二进制文件不提交到源码目录。CI 在每个目标平台上分别准备引擎后再执行 Tauri 构建。
