# Backend 开发辅助说明

这个文件用于记录 `backend` 目录中开发时常用的脚本、入口文件和工具，以及它们各自的用途。

## 目录结构说明

- `app/`
  - 后端应用代码所在目录。
  - `app/main.py` 是 FastAPI 应用入口，注册路由和中间件。
  - `app/features/` 按功能拆分后端逻辑，例如 `auth`、`chat`、`tts`、`audio`、`sessions` 等。

- `data/`
  - 本地运行时数据存储。
  - 包括用户数据、会话历史、音频文件、研究数据等。

- `requirements.txt`
  - 后端 Python 依赖清单。

- `.env`
  - 后端运行时环境配置文件。

## 开发/运行脚本

- `run_dev.ps1`
  - 启动后端开发服务器的 PowerShell 脚本。
  - 通常用于本地调试和开发。

- `smoke_test.ps1`
  - 后端 Smoke Test 的入口脚本。
  - 其实它本身只是一个 wrapper，会调用 `backend/scripts/smoke_test.ps1`。
  - 你不建议直接删除，除非同时更新文档和所有引用。

- `scripts/smoke_test.ps1`
  - 真实的后端基础接口测试脚本。
  - 用于验证后端核心端点是否工作正常。

## 调试脚本

- `debug_tts_bidirection.py`
  - 语音合成相关的调试脚本，通常用于测试双向 TTS 流程。

- `debug_tts_v1_http.py`
  - 另一种 TTS 调试脚本，通常用于测试 HTTP 版本的 TTS 接口。

## 临时目录

- `tmp/`
  - 一般用于后端运行时临时文件。

- `tmp_tts_test/`
- `tmp_tts_test_v1/`
  - TTS 测试过程中的临时文件目录。

- `venv/`
  - Python 虚拟环境目录，用于隔离后端依赖。