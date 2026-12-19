# 后室 Level0 ·无限

无限程序化生成的后室 Level0，第一人称，支持**手机 VR 盒子双目**（左右眼 + 桶形预畸变）与手柄。

线上：<https://Metara-sama.github.io/whale-garden/projects/backrooms-vr/>

## 怎么玩

- **摇杆**（左下）走路；**空白处拖动**转头；桌面 `WASD` + 鼠标拖动。
- **手柄**：左摇杆走，右摇杆看，`A` 加速，`B` 切 VR。
- **VR**：右上角 `VR` 按钮（或键盘 `V`）→ 自动全屏 + 锁横屏 + 用陀螺仪转头；
  **双击屏幕**退出 VR。
- 桌面上 `Shift` 加速。

## 世界是怎么「无限」的

**没有存档、没有地图文件、没有一个字节的资源**。世界里的一切都从整数哈希来：

- 网格：一格 3m，一块 8×8 格 = 24m，视野内加载 5×5 块。
- 每一条「墙边」用低频 value 噪声 + 哈希抖动判定（阈值 0.54 ≈ 42% 的边是墙）——
  噪声是平滑的，所以墙会**成段**，不是棋盘。
- 每格 30% 概率挂一盏灯板；灯光按 3×3 邻格衰减（顶点级算好塞进 `aLight`）。
- 出生点：`findSpawn` 从原点向外找「≤2 面墙、且能走到 4000 格以上」的格子——
  不然可能出生在一个 10 格的小口袋里（这个坑踩过）。

往回走，还是同一个房间。

## 渲染

```
单目：scene → 屏幕
VR ：scene → 左眼纹理 / 右眼纹理 → 畸变后处理(shader) → 左半屏 / 右半屏
```

- 每帧视口 = 屏幕（VR 时按半屏）；顶点布局 `pos3 nor3 mat light`，**世界坐标直接当 UV**，
  贴图用 `TEXTURE_2D_ARRAY`（4 层：壁纸 / 地毯 / 吊顶 / 灯板，Canvas2D 现画），
  墙段之间不会有接缝。
- 眼睛偏移 63mm IPD；VR 投影 FOV 96°（留出畸变余量）。
- 后处理：`uv' = 0.5 + d·(1 + k1·r² + k2·r⁴)`（默认 k1 0.20 / k2 0.22），
  边缘有红蓝色差 + 暗角；采样出界涂黑（镜片圆视野）。
- 自适应分辨率：每秒看一次 fps，<42 降、>57 升（0.55 ~ 1.0）。

## 陀螺仪

用 `deviceorientation`（alpha/beta/gamma）+ 屏幕方向补偿，等价于 three 的
`DeviceOrientationControls` 公式：`q = qY(alpha-yawRef)·qX(beta)·qZ(-gamma)·q(-90°X)·qZ(-orient)`。
进 VR 时记下 `yawRef`，所以从当前视角平滑接上。

**必须 HTTPS**（GitHub Pages 可以），否则浏览器不给方向事件；本地 `file://` 开了可能没反应。

## 调参入口

- `js/world.js` 顶部：`CELL / CHUNK / WALL_H / WALL_T / LAMP_P / WALL_THR / NF`
- `js/app.js` 顶部：`FOG_COL / FOG_D / FOV_MONO / VIEW_R`
- URL 参数：`?k1=0.2&k2=0.22&fov=96&ipd=0.063&ca=0.004&vr=1&diag`
- `?diag` → 顶部显示 fps / 分辨率 / 位置；`window.__BR.state()` 同理。

**改了 js 记得把 `index.html` 里的 `?v=N` 一起 +1。**

## 已知限制

- 需要 **WebGL2**；没有的话起幕会直接说明原因。
- VR 里 HUD 会隐藏，只能靠手柄或双击屏幕退出。
- 天玑/ Mali 上双视口帧率有限，自适应分辨率会往下压。
- 灯板闪烁是全局正弦，不是逐灯随机。
