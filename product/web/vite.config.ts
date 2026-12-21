import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * 图标资产版本号。这些 PNG/SVG 的文件名**不带 hash**，所以换了图形以后，
 * Service Worker 与 Chrome 仍会拿旧字节回答同一个 URL —— 桌面快捷方式就会一直
 * 显示上一版图形。改这一个常量等于给所有图标 URL 换指纹，客户端必然重取。
 * 每次动 `web/public` 下的图标就 +1。
 */
const ICON_VERSION = '5'
/**
 * dev server 把 `/api` 转给谁。默认打在**本机日常那个实例**（`start.mjs` 起的 1234）——
 * 先前这里写死 8081，那是双 AI 三棵工作树时代 AI-1 后端端口，那棵树 2026-10-14 实测已不存在，
 * 于是 `npm --prefix web run dev` 一直打在一个没人听的端口上（页面开得出、接口全断）。
 * 换实例就带环境变量：`LEGADO_PROXY_TARGET=http://127.0.0.1:1299 npm --prefix web run dev`。
 */
const PROXY_TARGET = process.env.LEGADO_PROXY_TARGET ?? 'http://127.0.0.1:1234'
const icon = (src: string, sizes: string, type: string, purpose = 'any') => ({
  src: `${src}?v=${ICON_VERSION}`,
  sizes,
  type,
  purpose,
})

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // 自建单机阅读器：客户端与服务端同机，不需要「发现新版本」再等用户点确认。
      // 之前用 'prompt'，一旦用户错过/没点更新提示，SW 会一直拿旧 precache 回答，
      // 表现就是「服务端改了、界面永远是旧的」。autoUpdate 让新 SW 自动 skipWaiting+claim，
      // 刷新即生效，从根上消掉这类「改了看不到」的假死。
      registerType: 'autoUpdate',
      // 注册由 PwaManager 手动做（它要拿 registration 做周期 update 与空闲刷新）。
      // 不让插件再注入一份 /registerSW.js —— 同一 scope 会去重，但两个注册入口、
      // 两条更新检查路径并存只会让人误判"到底谁在管更新"。
      injectRegister: null,
      // 应用内只显示 96px 的派生图；512 的 brand-icon.png 是生成图标的源图，
      // 不再被界面引用 —— 不放进预缓存，省掉每次安装/更新多搬的 478KB。
      includeAssets: ['brand-logo-96.png'],
      manifest: {
        name: 'legadoQ',
        short_name: 'legadoQ',
        description: 'Legado 现代化 Web 阅读器与服务端',
        lang: 'zh-CN',
        theme_color: '#a94625',
        background_color: '#f5efe5',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        // Windows 安装出来的 .ico 是从 PNG 图标生成的；只给 SVG 会被光栅化成糊成一团的小图，
        // 所以 PNG 必须排在前面并同时给出 192/512 与 maskable。
        icons: [
          icon('/pwa-192x192.png', '192x192', 'image/png'),
          icon('/pwa-512x512.png', '512x512', 'image/png'),
          icon('/maskable-icon-512x512.png', '512x512', 'image/png', 'maskable'),
        ],
        shortcuts: [
          {
            name: '我的书架',
            short_name: '书架',
            url: '/',
            icons: [{ src: `/shortcut-96x96.png?v=${ICON_VERSION}`, sizes: '96x96', type: 'image/png' }],
          },
          {
            name: '书源管理',
            short_name: '书源',
            url: '/#sources',
            icons: [{ src: `/shortcut-96x96.png?v=${ICON_VERSION}`, sizes: '96x96', type: 'image/png' }],
          },
          {
            name: '替换净化',
            short_name: '净化',
            url: '/#replace-rules',
            icons: [{ src: `/shortcut-96x96.png?v=${ICON_VERSION}`, sizes: '96x96', type: 'image/png' }],
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff,woff2,ttf}'],
        // globPatterns 会把 public 下所有 PNG 都收进预缓存；brand-icon.png 只是图标源图，
        // 界面引用的是 brand-logo-96.png（见 includeAssets）。sw/workbox 自己由插件排除，
        // 这里显式再写一遍，避免将来改 globIgnores 时把它们漏进预缓存。
        // favicon-16/24/64/128/256 只给桌面快捷方式的 .ico 用（tools/verify/make-ico.mjs），
        // 浏览器一次都不会请求它们，收进预缓存只是白搬 ~170KB。
        globIgnores: [
          // index.html **不进预缓存**：预缓存是 cache-first，一旦装进去，旧 SW 会一直
          // 回答旧壳（引用旧哈希的 JS），用户按 F5 也刷不出新界面 —— 这正是
          // "服务端已经改了、浏览器还是老样子" 的根因之一。壳改由下面的
          // NetworkFirst 导航规则负责：联网时永远拿最新一份，断网时退回上一份缓存。
          'index.html',
          'brand-icon.png',
          // 9 套 MD3 预设图标（brand-presets/）：只在设置弹窗里按需取，
          // 交互时才用得上，浏览器一次都不会主动请求，收进预缓存只是白搬 ~130KB。
          'brand-presets/**',
          'favicon-16.png',
          'favicon-24.png',
          'favicon-64.png',
          'favicon-128.png',
          'favicon-256.png',
          'sw.js',
          'workbox-*.js',
        ],
        // 不用 navigateFallback（它只从预缓存取壳，等于又把 index.html 钉死）。
        // 必须显式写 null：插件默认值就是 '/index.html'，不写会继续生成
        // NavigationRoute(createHandlerBoundToURL('index.html')) —— 而那个文件已经不在
        // 预缓存里，运行时直接抛错，整站导航全挂。
        navigateFallback: null,
        // workbox 是拿**绝对 URL**（`https://127.0.0.1:1234/api/...`）去试这些正则的。
        // 之前全部写成 `^\/api\/...`，锚在串首 → 一条都匹配不上：四条运行时缓存与这条黑名单
        // 实际都是死的（封面/元信息缓存从没建过，`/api/` 的导航也确实会被应用壳回答）。
        // 所以这里一律不许用 `^/`；改完由 `web/test/PwaCacheRules.test.ts` 钉住。
        navigateFallbackDenylist: [/^https?:\/\/[^/]+\/api\//, /^https?:\/\/[^/]+\/next(\/|$)/],
        runtimeCaching: [
          {
            // 应用壳：联网拿新的，断网用上一次成功的那份。放在第一条，先于其它规则命中导航请求。
            // 只锚根路径与 /index.html：hash 路由的文档请求都落在 `/`（?/# 后面是路由参数）。
            urlPattern: /^https?:\/\/[^/]+\/(?:index\.html)?(?:[?#].*)?$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'legado-shell',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 4, maxAgeSeconds: 7 * 24 * 60 * 60 },
            },
          },
          {
            // 朗读是持续字节流，绝不能进缓存。（0.6.16 那条"排除实时音频流"当时就是空写的。）
            urlPattern: /^https?:\/\/[^/]+\/api\/tts\//,
            handler: 'NetworkOnly',
          },
          {
            // 封面：书架/搜索/发现都走 `/api/covers/{key}` 与 `/api/covers/proxy`
            urlPattern: /^https?:\/\/[^/]+\/api\/covers(\/|$)/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'legado-covers',
              expiration: {
                maxEntries: 300,
                maxAgeSeconds: 30 * 24 * 60 * 60,
              },
            },
          },
          {
            // 书架清单是 GET，可离线看；目录与正文走 POST（`/api/books/chapters`、`/api/books/content`），
            // workbox 的 runtimeCaching 只接 GET，给它们配规则永远不会命中 —— 离线正文另有 IndexedDB 那条路
            urlPattern: /^https?:\/\/[^/]+\/api\/bookshelf($|[?#])/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'legado-meta-api',
              networkTimeoutSeconds: 3,
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 7 * 24 * 60 * 60,
              },
            },
          },
        ],
      },
    }),
  ],
  // `?raw` 引入仓库里的 product/docs/功能说明.md（单一来源，不在 web 下复制第二份）；
  // dev server 默认只允许 web 根，这里把上一级 product 一并放行。生产构建把内容打进 bundle，不受影响。
  // 显式绑 127.0.0.1（IPv4 回环）：否则默认绑 ::1，127.0.0.1:5174 不通。
  // 代理目标也用 127.0.0.1：后端 LEGADO_HOST=127.0.0.1 只听 IPv4，用 localhost 会解析到 ::1 而超时。
  // 钉死 5174 + strictPort：避免端口被占时静默漂到 5175，导致代理/同源判定失真（AI-2 隔离约定 P0）。
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    fs: { allow: ['.', '..'] },
    proxy: {
      // 后端有同源守卫（写接口会核 Origin，不匹配就 `403 cross_origin`）。dev server 的
      // Origin 是自己的 5174，直接把请求转过去会被当成「别的页面替我改数据」而拒掉 ——
      // 所以转发时把 Origin/Referer 改写成后端自己的地址，等价于「页面就是从 1234 打开的」。
      '/api': {
        target: PROXY_TARGET,
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', request => {
            request.setHeader('origin', PROXY_TARGET)
            request.setHeader('referer', `${PROXY_TARGET}/`)
          })
        },
      },
      // /healthz 不在 /api 下；不代理会被 Vite 回退成 index.html，启动探活拿不到版本号。
      '/healthz': {
        target: PROXY_TARGET,
        changeOrigin: true,
      },
    },
  },
})
