# 云动 · 数字人直播控制台

一套可以在本机试用的直播工作流演示。选商品、编排话术、开始模拟直播，再从弹幕提问进入知识库检索和播报。前端使用原生 JavaScript，基础后端只需 Python 标准库。

## 快速体验

在项目根目录运行以下命令（建议 Python 3.10 或以上）。

~~~bash
python server.py --port 9000
~~~

打开 [本地控制台](http://127.0.0.1:9000/index.html)。Windows 也可双击 start.bat，默认使用 8765 端口。如已启动 AI Radar，请使用上方 9000 端口的命令。

1. 选一件商品并查看对应话术，尝试输入“全网最低价”，观察规则如何改写文案。
2. 点击“开始直播”，观察弹幕、字幕与播报队列。可用 Ctrl + Shift + K 停止。
3. 输入“多久发货”，检查知识库匹配的答复。浏览器是否能朗读取决于系统可用的语音。

## 演示范围

- 真实执行的功能包括本地会话管理、文本规则检查、知识库匹配、商品与话术读取。商品与问答数据仅供演示。
- 直播间流量、成交、弹幕和平台连接均为模拟。开播接口只生成本地示例地址，不会向外部平台推流。请仅在本机运行。
- 默认显示静态机器人插画。若有自己的授权素材，可将视频放入 assets，并设置 app.js 中的 LOOP_SRC。
- 语音合成与口型生成是可选接口。运行这些功能还需要独立的 dh-demo 环境、模型、FFmpeg、兼容的推理脚本和授权素材。仓库不包含真人照片、音视频、音色权重或第三方推理环境。可通过 DH_DEMO 与 DH_ROOT 指向本机的同一套外部环境。未配置时可用浏览器朗读进行演示。

## 代码导航

| 文件 | 内容 |
| --- | --- |
| [app.js](app.js) | 直播状态、话术队列、弹幕互动和浏览器朗读 |
| [server.py](server.py) | 静态服务、会话、知识库和生成任务调度 |
| [tts_common.py](tts_common.py) | 文本规范化与话术检查 |
| [voice_worker.py](voice_worker.py) | 可选的本地语音进程、排队与异常恢复 |
| [muse_service.py](muse_service.py) · [compose_worker.py](compose_worker.py) | 可选的口型推理与视频合成适配 |
| [scripts](scripts) | 文案分段和音画同步诊断工具 |

交互原型参考 human-infer3 数字人直播客户端的功能分区。此仓库为独立演示。

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 版本、Python 版本、TTS 能力、知识库条数 |
| GET | `/api/kb/docs` | 文档列表与切片数 |
| POST | `/api/kb/search` | `{q, top_k}` → `{hits:[{doc,snippet,answer,score}]}` |
| POST | `/api/audit` | `{text}` → `{clean, hits}` |
| POST | `/api/live/start` | `{platforms:[...]}` → `{id, stream_url}` |
| POST | `/api/live/stop` | 清空会话 |
| POST | `/api/tts` | `{text, speed}` → `audio/mpeg`（克隆音色；不可用时 501） |
| GET | `/api/tts/status` | 音色模型：是否可用、是否加载完成、上次耗时 |
| POST | `/api/avatar/generate` | `{text}` → `{id}`，排队生成新口型片段 |
| GET | `/api/avatar/job/<id>` | 任务状态：阶段 / 进度 / 时长 / 成品 URL |
| GET | `/api/avatar/status` | 口型引擎（MuseTalk）是否就绪 |

```bash
curl http://127.0.0.1:9000/api/health
curl -X POST http://127.0.0.1:9000/api/kb/search -H "Content-Type: application/json" -d "{\"q\":\"多久发货\"}"
```

