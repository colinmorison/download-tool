# 第三方组件声明

## aria2 1.37.0

SwiftDown 将 aria2 作为独立子进程使用，不链接 libaria2。

- 项目：https://aria2.github.io/
- 源码：https://github.com/aria2/aria2/tree/release-1.37.0
- 许可证：GNU General Public License, version 2 or later
- 完整许可证及与该二进制对应的官方源码压缩包随应用放在 `licenses` 资源目录中。
- 准备脚本：`scripts/fetch-aria2.mjs` 和 `scripts/build-aria2-macos.sh`。

再分发应用时，请保留 aria2 许可证、源码和版权声明，并遵守 GPLv2 或更高版本的相关义务。

## 其他依赖

React、Tauri 及 npm/Cargo 依赖的版权和许可证分别包含在其发布包中。可用 `npm ls` 与 `cargo metadata` 查看完整依赖清单。
