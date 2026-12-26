# 兽镜 · Canine Mirror

手机测试入口 [打开兽镜](https://kenblue.github.io/canine-mirror/?v=3)。允许前置相机访问后，先让脸、肩膀和双肘一起入镜，再张开双手试试挥爪、握拳和微笑。摄像头画面仅在当前浏览器处理。

## 在手机上对照动作

点右上角「关键点」，相机原图会叠在兽设上。白线标出五官，黄绿色连线标出肩、肘、腕和躯干，青色和粉色分别标出本人右手和左手的 21 个关键点。底部的眨眼、张嘴和微笑百分比是当前帧的表情强度。再次点击可关闭。

实景模式用人体分割隐藏真人轮廓，影棚模式隐藏整个相机背景。拍照生成的 PNG 不包含关键点调试层。若看不到彩色的手指连线，可以把手机放远一点，让手腕和肘部一起入镜。单目相机在手指互相遮挡、动作很快或手掌贴近镜头时可能丢点。模型只包含上半身，建议取景到腰部以上。

## 本地运行与发布

安装 Node.js 后在仓库根目录运行 `npm ci` 和 `npm start`。使用 `npm run build` 更新 GitHub Pages 的 `docs/` 目录。只发布网页、浏览器运行库、模型和贴图，原 Unity 工程和测试截图留在本地。

本地测试使用终端输出的 HTTPS 地址。局域网模式可通过 `node server.mjs --lan <本机WLAN的IPv4地址>` 启动，手机须与电脑在同一 Wi-Fi 下。打开终端输出的完整地址（含随机访问码和末尾斜杠）。按 Ctrl+C 停止服务。

本地 HTTPS 使用临时自签名证书，浏览器可能提示证书未受信任。手机如果拒绝相机权限，需使用手机信任的 HTTPS 证书。不要把访问地址分享给其他人。

## 模型与验证

模型使用 Masculine Canine Revamped Mohawk Tail2 的 Body、ExtraHair、Props 和 MohawkHair。导出的上半身网格、骨骼、蒙皮和 52 个 ARKit 形变保存在 canine.bin，保留原体型权重。使用 Three.js 光照和原材质的主色贴图。尾巴和下半身不参与渲染。

跟踪参考 [Google 的 Holistic 网页示例](https://github.com/google-ai-edge/mediapipe-samples-web/blob/main/src/workers/holistic-landmarker.worker.ts)，每个处理帧只运行一次 Holistic。骨骼映射参考 [Kalidokit 的手指解算](https://github.com/yeemachine/kalidokit/blob/main/src/HandSolver/index.ts)、[手臂解算](https://github.com/yeemachine/kalidokit/blob/main/src/PoseSolver/calcArms.ts)和[头部姿态](https://github.com/yeemachine/kalidokit/blob/main/src/FaceSolver/calcHead.ts)，结合兽设的骨长、掌心朝向和前置镜像坐标单独适配。网页不依赖 Kalidokit 运行库。

运行 `node check.mjs live` 使用 Chrome 模拟前置相机和动作，覆盖近距离挥爪、手指弯曲、左右肩交换和单手短暂丢失。测试使用临时端口 8444。可设置环境变量 `CHROME_PATH` 指定 Chrome 路径。

可选的端到端测试使用 [Google Holistic 测试图](https://storage.googleapis.com/mediapipe-assets/tasks/testdata/vision/male_full_height_hands.jpg)。将图片保存为本地的 `.npm-cache/holistic-test.jpg` 后运行 `node check.mjs live --fixture=.npm-cache/holistic-test.jpg`。测试通过模拟视频流验证全图和半身裁剪、表情分数、关节投影、关键点开关、拍照与关闭相机。追加 `--pages` 可验证线上页面。

## 依赖

Three.js 0.180.0（MIT），MediaPipe Tasks Vision 0.10.22-rc.20250304（Apache 2.0）。跟踪模型使用 Google MediaPipe 的 [Holistic Landmarker float16 v1](https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task)。

