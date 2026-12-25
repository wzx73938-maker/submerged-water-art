# 置身水中 · Submerged Water Art

基于 **WebGL2/WebGL 实时波动方程着色器 + MediaPipe 手势识别 + Web Audio 合成水声** 的沉浸式交互水波艺术装置。打开浏览器即可在指尖划出真实的折射、色散与水下焦散光斑，支持**鼠标/触控**与**摄像头手势**双模式体验。

> An immersive real-time interactive water ripple art installation powered by WebGL wave-equation shaders, MediaPipe hand tracking, and procedural Web Audio water soundscapes. Features realistic refraction, chromatic dispersion, underwater caustics, and dual camera/demo modes.

---

## 核心特性

- **实时物理水波仿真（`src/waterSim.js`）**：
  - 基于 WebGL 浮点/RGBA8 自适应 Ping-Pong 缓冲模拟二维波动方程。
  - 支持水面法线折射、RGB 色散分离、水下焦散（Caustics）与氛围光效。
  - 可选开启 **自动微澜**，画面静止时也会随机落下轻柔水滴。
- **双画面来源切换**：
  - **演示背景**：无需摄像头权限，内置柔和深水背景，鼠标/触控即可交互。
  - **摄像头**：实时将摄像头画面作为水底映像，并通过 MediaPipe 本地识别手部动作（不上传任何画面数据）。
- **手势与触控交互**：
  - 🖱️ **鼠标 / 触屏**：单击点水，拖拽划开连续水波。
  - ✋ **摄像头手势**：食指划水 · 张掌推浪 · 捏合点水。
- **可调实时参数面板**（默认折叠，保持画布纯净）：
  - 波纹阻尼（`0.950 – 0.996`）
  - 折射强度（`0.00 – 2.50`）
  - 色散强度（`0.00 – 2.50`）
  - 水下氛围与焦散（`0.00 – 1.80`）
  - 自动微澜 / 手势骨架调试 / 环境水声（Web Audio 实时合成）
  - 一键重置水面

---

## 快捷键与操作

| 按键 / 操作 | 功能 |
| --- | --- |
| 鼠标拖拽 / 触摸滑动 | 在水面划出连续涟漪 |
| 食指划水（摄像头模式） | 精准点按与划波 |
| 张掌推浪（摄像头模式） | 大范围涌动波浪 |
| 捏合点水（摄像头模式） | 激发聚拢水滴波纹 |
| `H` | 隐藏 / 显示全部 UI（沉浸式全屏观赏） |

---

## 快速开始（本地运行）

### 环境要求

- [Node.js](https://nodejs.org/) 18+（推荐 20 LTS 或 22 LTS）
- 支持 WebGL 的现代浏览器（推荐 Chrome / Edge）

### 安装与启动

```bash
git clone https://github.com/WZX73938-maker/submerged-water-art.git
cd submerged-water-art
npm install
npm run dev
```

也可直接运行内置启动器（自动检测已运行实例并打开默认浏览器）：

```bash
node launch.mjs
```

浏览器访问 `http://127.0.0.1:5173/`（或 `launch.mjs` 默认的 `http://127.0.0.1:5175/`）即可体验。

### 构建生产版本

```bash
npm run build
npm run preview
```

---

## 在线部署

项目已包含 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)，推送到 `main` 分支后在 GitHub 仓库 **Settings → Pages → Source** 选择 **GitHub Actions** 即可自动部署。

> 提示：浏览器摄像头权限仅在 **HTTPS** 或 **`localhost` / `127.0.0.1`** 环境下可用。

---

## 项目结构

```text
submerged-water-art/
├── .github/workflows/deploy.yml   # GitHub Pages 自动部署
├── index.html                     # 页面入口与参数控制面板
├── launch.mjs                     # 一键启动器（自动拉起 Vite 并打开浏览器）
├── package.json                   # 依赖与脚本
├── vite.config.js                 # Vite 配置（base: './'）
└── src/
    ├── main.js                    # 主循环、事件绑定、UI 状态与模式切换
    ├── waterSim.js                # WebGL 水波物理仿真、折射、色散与焦散渲染
    ├── handTracker.js             # MediaPipe 手势识别（食指/张掌/捏合）
    ├── audio.js                   # Web Audio 实时合成环境水声与涟漪音效
    └── style.css                  # 极简玻璃拟态界面样式
```

---

## 技术栈

- **原生 WebGL / GLSL Shader**（零 3D 框架负担，极致轻量）
- **@mediapipe/tasks-vision** `1.3.0`
- **Web Audio API**
- **Vite** `^8.4.1`

---

## 作者与许可

- 作者：**WZX73938-maker**（<wzx73938@gmail.com>）
- 许可证：[MIT License](LICENSE)
