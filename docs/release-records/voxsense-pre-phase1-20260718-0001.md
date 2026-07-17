# VoxSense Phase 1 实施前生产部署记录

## 记录信息

- 记录时间：`2026-07-18T00:01:45+08:00`
- Cloudflare Pages 项目：`voxsense`
- 当前生产 Deployment ID：`aecaeb05-eb43-40c9-8a60-f65a48794f10`
- 唯一部署 URL：`https://aecaeb05.voxsense.pages.dev`
- 创建时间（created_on）：`2026-07-17T06:33:06.784672Z`
- environment：`production`
- branch：`main`
- commit_hash：`591d325135bf4338dbbb2b5d317820ffd5f490b7`
- commit_dirty：`true`
- latest_stage_status：`success`

## 精确回滚警示

“当前线上网页只能通过 Cloudflare Deployment ID 精确回滚，
不得声称某个 Git 提交可以重建该部署。”

原因：该部署的 `commit_dirty=true`。即使记录中的 `commit_hash` 与本机 HEAD 一致，也不能证明当时的 dirty 构建产物可以从该 Git 提交重新构建。

当前 Deployment ID 是修改前网页的第一回退点。该部署至少保留到路演结束，不得删除。

## Pages 与静态资源核验

- `https://voxsense.pages.dev`：HTTP 200。
- `https://aecaeb05.voxsense.pages.dev`：HTTP 200。
- `https://voxsense.pages.dev/assets/index-B6yBk2c1.js`：HTTP 200；`Cache-Control: public, max-age=0, must-revalidate`。
- `https://voxsense.pages.dev/assets/index-SP-azFIr.css`：HTTP 200；`Cache-Control: public, max-age=0, must-revalidate`。
- 唯一部署 URL 的 `/login` 已在隔离浏览器中成功渲染“专业入口”和“陪伴入口”。

## 腾讯云只读核验

- 主机名：`VM-0-17-ubuntu`。
- `voice-chat`：`active`。
- `nginx`：`active`。
- 回环地址 `/health`：`ok`。
- 指定项目目录中不存在 `.git`，因此服务器 SHA 和 origin 不可核实。

## 第一次紧急回滚步骤

1. 在 Cloudflare Pages 控制台选择 Deployment ID `aecaeb05-eb43-40c9-8a60-f65a48794f10`，将该精确部署恢复到生产。
2. 验证 `https://voxsense.pages.dev` 已恢复并可正常加载。
3. 验证首页主要 JavaScript、CSS 等静态资源可用。
4. 验证腾讯云 `/health`。
5. 验证登录和一轮完整筛查。

第一次紧急回滚不得使用重新构建代替上述精确 Deployment 回滚。
