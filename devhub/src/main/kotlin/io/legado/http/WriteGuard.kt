package io.legado.http

import io.ktor.server.application.ApplicationCall

/**
 * 独立工具只监听 127.0.0.1，写操作不再做浏览器同源闸门（与 legadoQ 的公开端口不同）。
 * 保留同名函数让从 `:app` 搬来的路由零改动。
 */
suspend fun ApplicationCall.requireSameOriginWrite(): Boolean = true
