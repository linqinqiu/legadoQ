// 顶层导航的共享类型（0.8.2 结构重排从 main.tsx 挪出）

export type Page = 'sources' | 'subscriptions' | 'library' | 'shelf' | 'explore' | 'reader' | 'settings' | 'devhub'
/** 不占导航栏、也不占整页的目的地。0.8.3 起只剩「替换净化规则」。 */
export type PageDialogKind = 'rules'
/**
 * 同一时刻只开一个的单例弹窗。加新弹窗往这里加一个字面量，不必再加一个 useState。
 *
 * 这里是**成熟功能**的浮层：低频、已定型、不属于任何一级导航。
 * （从前另有一层「实验室」放待定功能，那套 `lab/` 已整体移除 —— 别再往回加。）
 */
export type AppModal =
  | 'offline-cache'
  | 'logs'
  | 'shortcuts'
  /** 皮肤：内置配色与自定义皮肤库 */
  | 'skin'
  /** 壁纸：整站背景图与阅读区跟随 */
  | 'wallpaper'
  | 'server-port'
  /** 应用名称与图标：改的都是本机安装根，与端口同一族 */
  | 'brand'
  /** 更新日志：一版看一次的低频信息页 */
  | 'changelog'
  /** 备份与恢复：换机器/重装才用 */
  | 'backup'
  /** 关于：版本、许可、免责声明 */
  | 'about'
  /** 功能说明：一整份使用文档，从「关于」进，自己占一层 */
  | 'guide'
  /** 阅读记录：这周读了多少 */
  | 'reading-log'
  /** 书源体检：批量检查书源还能不能用 */
  | 'source-health'
  /** 全局登录凭据：按域查看 / 批量删除 / 编辑 */
  | 'cookies'

/*
  这里曾有 7 个 `ai` / `ai-*` 字面量（对话、模型连接、工具、MCP、技能、提示词、书源校验）。
  0.3.0（2026-11-18）把 AI 整套下线、移到 product/experimental/ai（不参与编译，/api/agent 不注册），
  前端也删光了对应渲染分支。留着这些字面量只会让人以为"还有 AI 浮层没接"，别再加回来。
*/
