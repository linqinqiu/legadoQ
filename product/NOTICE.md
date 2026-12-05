legadoQ 构建产物（legado-*.jar / legado-dist.zip / legadoq-desktop-*.zip / 容器镜像）
=====================================================================================

本产物是 legadoQ 的编译结果，按 GNU General Public License 第 3 版（或更新版本）分发。

- 许可证正文：同目录 `LICENSE`（jar 内为 jar 根的 `LICENSE` 条目）。
- 源代码获取：https://github.com/linqinqiu/legadoQ
  与产物对应的版本/提交见发行页标签，以及运行中服务 `/healthz` 返回的 `rev` 与 `sha`。
  GPL-3.0 要求向接收方提供对应源码；上面这个地址就是完整对应源码的获取方式。
- 第三方依赖：前端见 `web/package-lock.json`，后端见 `gradle/libs.versions.toml`，
  各自按其许可证生效；桌面版随包的 `runtime/legal/` 是 jlink 裁出的 JDK 组件许可证。
- 无担保：本软件不提供任何担保，详见 GPL-3.0 第 15、16 条。

仓库本身同时含 MIT 覆盖的文档与脚本（根 `LICENSE`），两者的路径边界见仓库根 `NOTICE.md`。
