# ShiningBlack Blog

基于 **Astro + Tailwind CSS v4 + Sveltia CMS + Giscus + Pagefind** 构建的零数据库、零维护成本个人博客，部署于 Vercel，绑定域名 `www.shiningblack.xyz`。

## 特性

- **纯静态高性能**：Astro 静态输出，自带 Shiki 双主题代码高亮、文章目录 TOC、阅读时长统计、标签归档、RSS (`/rss.xml`) 与 Sitemap。
- **Git-CMS 可视化后台 (`/admin`)**：内置 Sveltia CMS，支持在线发帖、拖拽传图、草稿控制与项目/关于页编辑。
- **零外部依赖 OAuth 代理**：项目自带 Vercel Serverless Functions（`api/auth.ts` 与 `api/callback.ts`），无需额外部署 Cloudflare Worker。
- **零数据库评论系统**：集成 Giscus（基于 GitHub Discussions），自动随站点亮暗主题切换。
- **静态全文搜索**：构建期由 Pagefind 生成索引，支持 `Ctrl / Cmd + K` 快捷键搜索。

---

## 上线配置清单（仅需一次性操作 3 步）

### 1. 在现有 Vercel 项目关联本仓库

1. 登录 [Vercel Dashboard](https://vercel.com/dashboard)，进入你当前绑定 `shiningblack.xyz` 的项目。
2. 打开 **Settings -> Git -> Connect Git Repository**，选择 `ShiningBlack/blog`。
3. 确认 Build Command 为 `npm run build`，Output Directory 为 `dist`（Astro 会自动识别）。
4. NameSilo 的 DNS 解析无需做任何修改。

### 2. 配置 GitHub OAuth App（启用 `/admin` 一键登录）

1. 打开 [GitHub Developer Settings -> OAuth Apps -> New OAuth App](https://github.com/settings/developers)。
2. 填写：
   - **Application name**: `ShiningBlack Blog CMS`
   - **Homepage URL**: `https://www.shiningblack.xyz`
   - **Authorization callback URL**: `https://www.shiningblack.xyz/api/callback`
3. 生成 Client Secret 后，在 Vercel 项目 **Settings -> Environment Variables** 中添加：
   - `GITHUB_CLIENT_ID`
   - `GITHUB_CLIENT_SECRET`
4. 在 Vercel 触发一次 **Redeploy** 后，即可访问 `https://www.shiningblack.xyz/admin/` 使用 GitHub 登录写作。

> 提示：在未配置 OAuth App 前，也可以在 `/admin/` 页面直接使用 GitHub Personal Access Token 或 Chrome 本地文件夹模式编辑文章。

### 3. 授权 Giscus 评论应用

仓库 `ShiningBlack/blog` 已自动开启 **Discussions**，且 `repoId` 与 `Announcements` 分类 ID 已预配置在 [src/config/site.ts](src/config/site.ts) 中。

只需安装 [Giscus GitHub App](https://github.com/apps/giscus) 并授权访问 `ShiningBlack/blog` 仓库即可直接启用评论。

### 4. 配置图库（Cloudflare R2，`/gallery` 页面）

图库采用 **Cloudflare R2 + Vercel Serverless API + 网页直传压缩** 方案，无需域名备案，10GB 免费存储且**出站流量永久免费**：

1. 登录 Cloudflare Dashboard → **R2 Object Storage** → 创建一个 Bucket（如 `shiningblack-gallery`）。
2. 进入该 Bucket 的 **Settings → Public Access → Custom Domains**，绑定子域名（推荐 `img.shiningblack.xyz`，Cloudflare 会自动配置 DNS 与 HTTPS）。
3. 在 **Settings → CORS Policy** 中添加以下规则（用于浏览器直传图片到 R2）：
   ```json
   [
     {
       "AllowedOrigins": ["https://www.shiningblack.xyz", "http://localhost:4321"],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["Content-Type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
4. 在 R2 概览页右上角 **Manage R2 API Tokens → Create API Token**，选择 **Object Read & Write** 权限并限定为该 Bucket，记录 `Access Key ID`、`Secret Access Key` 以及页面上的 `Account ID`。
5. 在 Vercel 项目 **Settings → Environment Variables** 中添加以下变量并触发一次 **Redeploy**：
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET_NAME`（如 `shiningblack-gallery`）
   - `R2_PUBLIC_URL`（如 `https://img.shiningblack.xyz`）
   - `GALLERY_ADMIN_TOKEN`（自定义强密码，用于 `/gallery` 右上角「上传 / 管理」登录与删除照片）

### 5. 在文章中嵌入 B站视频

在 Markdown 文章中**单独一行**粘贴 B站链接或使用短代码，构建时会自动转换为轻量 16:9 点击加载播放器：

```markdown
https://www.bilibili.com/video/BV1xx411c7mD/?p=2

::bilibili[BV1xx411c7mD p=2 title="视频标题"]
```

---

## 本地开发

```bash
npm install
npm run dev
```

构建与预览生产版本（包含 Pagefind 搜索索引）：

```bash
npm run build
npm run preview
```
