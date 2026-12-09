# Phase 3B · PWA 安装、离线启动与更新安全验收报告

## 基线与范围

2026-12-09 重新核实 PR #5 已合并，最新 main 为 `d549ea342c80f19a26985d4a786e896e69e2602f`，[基线 CI 48299927209](https://github.com/KevinDeng233/JerkLog/actions/runs/48299927209) 成功。从该 main 创建 `feat/pwa-phase-3b`，工作区干净；提交前 fetch 确认 main 未变。

已阅读本轮附件 JERKLOG_PHASE_3B_CODEX.md、总纲、README、Phase 3A 报告和实际 v5 数据库/隐私控制。保留 React/TypeScript/Vite/Dexie/HashRouter 和 MIT LICENSE。本轮只交付 Phase 3B Draft PR，不合并、不部署 Pages、不改 Pages 设置、不发布 Release、不推进下一阶段。

## 实现与数据边界

- 稳定 Manifest ID、名称/中文描述、语言、主题/背景、standalone、start_url/scope；默认本地根路径，独立命令生成 /JerkLog/ 兼容构建。
- 原创紫色 J. 与简洁哑铃标识，无第三方图片/字体/CDN。提交 SVG、192/512 PNG、512 maskable 和 180 Apple 图标；前景位于中心 80% 直径安全圆内，背景铺满。脚本可用 Chrome 重现图标；实际 PNG 尺寸测试通过，已人工查看 512 图标。
- HTML 配置 Apple touch icon、iOS 元数据、主题色及 viewport-fit=cover；复用响应式导航和底栏安全边距，独立窗口顶部增加 safe-area 留白。
- 仅浏览器实际提供 beforeinstallprompt 事件后显示安装按钮，不输出假安装成功；iOS 提供 Safari 分享菜单指引和存储差异说明。
- 全局在线/离线提示、经过资源检查的离线就绪状态、当前构建版本、显式更新/稍后入口；网络状态明确只是提示。离线不禁止本地 CRUD。
- schema **仍为 v5**，备份格式仍为 **1 / schema 5**；没有新迁移、改名、删库、用户表重置或历史快照重算。三个业务模块目录未修改；仅共同 write/useAction 和备份事务入口接入内存中的更新操作保护。

## 依赖、构建与审计

| 项目               | 选择与依据                                                                         |
| ------------------ | ---------------------------------------------------------------------------------- |
| Vite               | 保留 7.3.8，不做无关大版本升级                                                     |
| vite-plugin-pwa    | 精确锁定 2.0.0；已核对 npm peer 支持 Vite 7，Node >=20.19，兼容本项目 Node >=22.18 |
| Workbox precaching | 精确锁定 7.4.1；采用 injectManifest 手写 worker，不用自动刷新注册器                |
| Workbox build glob | 仅对新构建链 workbox-build 的 glob 定向 override 至 14.0.6，锁文件提交             |
| 图标工具           | 复用已有 Playwright/Chrome，不新增图像 SDK                                         |
| 最终 npm audit     | 0 漏洞                                                                             |

最初选择的 Workbox 构建依赖包含 glob/minimatch，审计为 4 个 moderate（含上游传递影响），无 high/critical。没有使用 npm audit fix --force 或降低审计。检查 Workbox 实际只使用 globSync 的 cwd/follow/ignore API后，定向锁定兼容 Node 22 的修复版 glob 14.0.6；普通构建、两个真实子路径构建及实际 precache 文件验证均通过，最终审计为 0。

构建脚本先 typecheck，再生产构建，并检查真实产物的 Manifest、图标、引用、路径及静态清单。Windows 中构建工具读取默认临时目录会遍历受限 AppData，故仅为构建子进程设置项目内 .pwa-work/tmp，不改系统配置。所有中间构建/缓存被忽略，不进入 Git。

参考：[Vite PWA injectManifest](https://vite-pwa-org.netlify.app/guide/inject-manifest)、[Workbox precaching](https://developer.chrome.com/docs/workbox/modules/workbox-precaching)、[Service Worker skipWaiting](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/skipWaiting)、[安装能力事件](https://developer.mozilla.org/en-US/docs/Web/API/BeforeInstallPromptEvent)。版本/peer/API 还对照了本机安装包与 npm 官方元数据。

## 缓存与离线方案

当前每版本预缓存 **9 个唯一公共资源**：index.html、1 个 JS bundle、1 个 CSS、Manifest、SVG 和 4 个 PNG。所有生成 JS/CSS chunk 均在构建白名单中；现有模块本身是 eager import，并未假称做过懒加载改造，未来分块仍由构建清单覆盖。

- 注册仅在生产环境及安全上下文（HTTPS/localhost）启用，开发默认关闭。开发端口不要复用已有生产 worker 的 origin；不自动注销用户其他注册。
- cache namespace 包含 JerkLog、规范化 base 和内容指纹 build ID。Manifest 身份按 scope 稳定；不同 scope 的缓存名不同，但这不是 IndexedDB 隔离。
- injected entries 在 worker 中再次校验为本 scope 公共静态资源；使用独立版本缓存和 null revision，避免插件附加的 Manifest revision 查询键扩大缓存规则。
- 不进行任何运行时缓存写入。非 GET、带 query、API、备份/上传/下载、其他路径和外部请求不进入缓存；没有背景同步、推送、后台上报、遥测或远程食品 API。
- 导航回退只匹配 scope 根目录/index.html，HashRouter 的业务路由保留在 fragment；不把其他项目或 API 回退为应用 shell。
- 通过 worker MessageChannel 核对每个缓存项实际存在后才展示离线就绪；首次未缓存、缓存被回收或资源不完整时不作可用承诺。
- 首次安装可在缓存完成后 claim 页面；更新不调用 clients.claim，不因为 controllerchange 自动刷新。保留旧版本精确 hashed 资源供旧代码使用。
- 只有当前构建的客户端、无安装/等待中的 worker、且本 scope 只有一个窗口时才清理本应用旧版本缓存。不会删除其他命名空间、IndexedDB、localStorage、Cookie 或整个 origin。

清除用户数据后仍可用静态 shell 离线启动，但只读取清除后的 IndexedDB，不从缓存复活记录。

## 安全更新

1. 新 worker 下载完成后等待，提示“更新软件/稍后”；用户可继续当前页面。自动化证明未保存训练备注在延后更新时保持原值，已保存数据不变。
2. 更新对话框要求用户保存草稿、完成/放弃训练、等待操作并关闭其他应用窗口，再明确勾选确认。应用不声称能可靠识别所有未保存内容。
3. operations.ts 统计 UI 异步操作、数据库写入、备份读写/恢复事务；更新锁不能在操作在途时获得，获得后阻止新的本页操作。
4. 读取持久训练状态，有 active/paused 时拒绝切换；窗口数量在 worker 内再次核对，其他标签页存在时拒绝。
5. 联网状态只作提示，另调用浏览器真实 update 检查。离线/检查失败保留数据和当前版本，可联网后重试。
6. 明确同意且条件满足才发送 ACTIVATE，waiting worker 验证资源与唯一客户端后才 skipWaiting；发起页面等到激活再重新载入。其他 controller 变化不自动刷新。
7. 新页继续使用同一 schema v5、privacyState 和 revision 规则；旧记录、训练快照、营养历史、撤销和设置不因更新清除。

客户端计数并不能证明任意其他草稿已保存，浏览器窗口生命周期也可能发生竞态，因此仍要求用户保存/关闭其他窗口；保留旧 hashed 资产且不刷新未同意页面，避免破坏旧代码。未来若改变 schema，必须重新评估升级协调。本轮不宣称已测试未来任意 schema 升级。

## 本机实际检查

| 命令                                | 结果                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| npm ci --no-fund --cache .npm-cache | 成功，安装 481 个包，审计 0 漏洞                                                                 |
| npm run lint                        | 成功：ESLint + Prettier                                                                          |
| npm run typecheck                   | 成功                                                                                             |
| npm run test                        | 成功：10 文件、204 项，原 175 项保留                                                             |
| npm run build                       | 成功：102 应用模块；JS 462.93 kB / gzip 148.80 kB；worker 14.85 kB / gzip 5.07 kB；9 项 precache |
| npm run test:e2e                    | 成功：42 项，桌面/移动视口各 21，原 30 项保留                                                    |
| npm audit --json                    | 成功：0 漏洞                                                                                     |
| git diff --check                    | 成功                                                                                             |
| 两个真实 /JerkLog/ 构建             | 通过；A/B 的 bundle、worker 和构建 ID 不同，产物验证通过                                         |
| 图标生成/尺寸                       | node scripts/icons.mjs 实际执行；4 个 PNG 尺寸均通过测试                                         |

本机 Windows / Node 26.13.0 / npm 11.20.0 / 安装的 Google Chrome。npm 仍提示原有 ESLint 9 支持期和 esbuild 安装脚本提示；没有因此关闭检查或防护。CI 使用 Node 22.18.0；新增 browser job 明确安装 Chrome，再构建并执行相同 E2E，权限仍仅 contents:read。本次 CI 链接和实际最终状态附于 Draft PR，不把本机结果冒充 CI。

单元测试新增 29 项，覆盖 root/Pages Manifest、base 拒绝规则、公共资源/导航排除、真实 PNG、操作锁/失败释放、消息失败/超时、离线更新失败、iOS 能力判断。

## 真实浏览器测试证据

新增每视口 6 项，共 12 项；均使用生产产物、真实 Service Worker 和隔离合成数据：

- 首次联网等到页面被 worker 控制且缓存核验完成；记录三个模块数据和私人测试标记，关闭整个持久 Chrome 上下文，再用同一临时 profile 重启浏览器并先设离线。导航响应确认为 fromServiceWorker，原库逐项不变。
- 离线编辑/删除/新建 Habits，恢复/修改/删除/新建训练组，修改/删除/新建饮食；修改后的数量和营养值来自真实数据。
- 离线真实下载 JSON、恢复后业务数据逐项一致，仅隐私代际递增；旧标签页被保护；清除后重新打开离线页面，记录为零，联网也不外发或复活。
- 检查每个应用缓存恰为 9 个公共 URL，且不含实际保存的私人合成标记；其他命名空间保留。网络守卫不接受私人 fetch/XHR、非 GET、外部请求或查询串。
- /JerkLog/ 首次加载、刷新、关闭页后离线新开各模块；Manifest URL/ID/scope 正确；同 origin 的 /outside.html 不被该 worker 控制，也不返回 JerkLog shell。
- 两个实际构建切换服务端产物，让浏览器原生 update 产生 waiting worker，不伪造更新事件。验证延后、未完成训练阻止、其他窗口阻止、离线更新失败、联网重试及同意后新版本载入，数据库内容完整不变；旧缓存最终只剩当前版本，其他应用缓存保留。
- 人为暂停 File.text 形成真实在途备份操作，确认更新被拒绝、页面和数据保留；释放读取并取消恢复后仍不写入。
- 安装入口逻辑用模拟能力事件检查，并验证只提示交由浏览器处理，不声称安装成功；iOS/standalone 使用能力模拟验证指引与布局，明确不等于设备安装验收。

既有 30 项完整回归未删除。原隐私测试仅增加精确的“当前 dist 清单中且由 Service Worker 发出的公共 GET”例外，原私人网络/请求/数据断言全部保留。

## 排查与环境记录

- 未关闭 Kaspersky、防火墙或修改端口策略。沿用隔离测试上下文中针对已知 Kaspersky 注入脚本的单域阻断；使用系统分配空闲回环端口。
- 持久 Chrome profile 放在项目 Documents 目录时观察到 worker 无法完成启动；改用系统临时目录中的专用测试 profile 后，浏览器重启/持久化测试通过。没有推断或修改具体系统防护设置；仅清理经路径校验的测试 profile，不使用用户真实浏览器资料。
- 插件会在转换后附加 Manifest revision；缓存键测试发现后，在 worker 统一使用 null revision，维持独立版本缓存和无查询白名单。未放宽为缓存任意 URL。
- 初期测试选择器与已有模块标签/确认框不一致，及训练页刷新后默认返回计划视图导致失败；按真实 UI 和确认流程修正，并完整重跑 42 项通过。
- WebKit 可执行文件未安装；未伪称运行了 WebKit 或 Safari。

## 文件清单

| 文件/目录                                                                                            | 修改                                                          |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| vite.config.ts、pwa.config.ts                                                                        | base/Manifest/build 指纹/生产 injectManifest 配置             |
| src/pwa/policy.ts、sw.ts                                                                             | 静态资源范围、命名空间、预缓存、导航与更新消息                |
| src/pwa/runtime.ts、Pwa.tsx、env.d.ts                                                                | 状态/能力、安装指引、更新确认和失败消息                       |
| public/icons/、scripts/icons.mjs                                                                     | 原创 SVG、实际尺寸 PNG 与重现脚本                             |
| src/lib/operations.ts、useAction.tsx、src/db/database.ts、src/services/backup/service.ts             | 在途操作计数和更新锁；不改 schema/备份格式/业务计算           |
| src/main.tsx、src/app/App.tsx、src/features/settings/Settings.tsx、src/styles/global.css、index.html | 注册、全局状态、安装设置、safe-area 与元数据                  |
| scripts/build.mjs、verify-pwa.mjs、e2e.mjs                                                           | 临时目录、生产产物检查、两个真实版本/子路径测试服务器         |
| tests/unit/pwa.test.ts、tests/e2e/pwa.spec.ts、origin.ts、privacy.spec.ts                            | 新测试与精确公共 SW 请求判定                                  |
| package.json、package-lock.json、.github/workflows/ci.yml、ignore 配置                               | 依赖锁定/定向 override、命令、最小权限浏览器 CI、中间产物排除 |
| README.md、README.zh-CN.md、docs/ARCHITECTURE.md、docs/PRIVACY.md、本报告、JERKLOG_PHASE_3B_CODEX.md | 使用、路径、隐私、更新策略与实际验收                          |

## 本机预览与手动验收

使用独立测试 profile，避免读取/改动真实浏览器数据：

```sh
npm ci
npm run build
npm run preview -- --port 8777 --strictPort
```

访问 http://127.0.0.1:8777/ 。等待离线准备完成，分别记录三个模块，断网关闭页面/浏览器，再打开原地址检查。安装入口存在时由浏览器处理；iOS 在 Safari 分享菜单添加，先备份，不假设 Safari/主屏幕存储共享。

子路径仅构建/本机预览：

```sh
npm run build:pages
npm run preview -- --base /JerkLog/ --port 8777 --strictPort
```

访问 http://127.0.0.1:8777/JerkLog/ 。这不是 Pages 部署；切换地址/origin 前先导出，再在目标地址手动恢复。之后运行根路径 E2E 前请再次 npm run build。

完整重现：npm run lint、npm run typecheck、npm run test、npm run build、npm run test:e2e、npm audit、git diff --check。

## 限制与停止边界

- Windows Chrome 与桌面/Android 风格视口已自动化；Windows 原生安装流程、Android/iPhone 实机、Safari/WebKit 未实际验收。模拟 iOS 文案不算真机验证。
- 只有首次联网并完成缓存后支持离线；浏览器回收、存储权限/容量变化仍可能使缓存或数据不可用。
- 同 origin 路径不是数据库隔离；保留既有 JerkLog 名称，不自动迁移 origin 或把本地预览数据搬到 Pages。
- 更新需要用户确认并保存草稿；不声称能自动验证所有未保存输入。进行中/暂停训练须先完成或放弃，当前不提供带在途事务的热更新。
- 大历史性能和未来 schema 升级不在本轮；Phase 2 独立训练按周视图仍未补做。
- 无已知未解决的自动化失败。完成 Phase 3B 后停止，等待 Draft PR 验收；不部署、不发布、不合并。
