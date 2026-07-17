# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## 本机开发

在 `frontend` 目录运行：

```powershell
npm.cmd run dev
```

Vite 只服务本机请求，并把 `apiProxyPrefixes.ts` 中的 API 前缀代理到 `http://127.0.0.1:8001`。后端应在 `backend` 目录使用下列命令启动：

```powershell
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --env-file .env --reload
```

## 生产 API

Cloudflare Pages 只托管 `dist/` 静态文件。生产构建从 `.env.production` 读取腾讯云 HTTPS API、WebSocket 和 SSE 地址，所有业务请求由浏览器直连腾讯云 Nginx 443；项目不包含 Pages Function，也不依赖 `BACKEND_ORIGIN`、ngrok 或临时 Tunnel。本地开发保持 `VITE_API_BASE` 为空，继续使用 Vite 代理。

## Pages 发布

正式发布必须从指定 Git SHA 的干净 release worktree 构建。在该 worktree 的 `frontend` 目录运行：

```powershell
npm.cmd ci
npm.cmd run test:sketch-canvas
npm.cmd run build
.\node_modules\.bin\wrangler.cmd pages deploy dist `
  --project-name voxsense `
  --branch main `
  --commit-hash $releaseCommit
```

Wrangler 已作为精确版本的开发依赖固定，只能在本机 Windows 使用。不得在腾讯云安装或运行 Wrangler，也不得绕过 dirty 工作区检查。

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
