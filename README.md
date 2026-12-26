# 兽镜 · Canine Mirror

手机测试入口 [打开兽镜](https://kenblue.github.io/canine-mirror/)。允许前置相机访问后，将脸和双肩放入画面，抬手挥爪。摄像头和推理均在浏览器中运行。

## 本地运行与发布

安装 Node.js 后在仓库根目录运行 `npm ci` 和 `npm start`。使用 `npm run build` 更新 GitHub Pages 的 `docs/` 目录。只发布网页、浏览器运行库、模型和贴图，原 Unity 工程和测试截图留在本地。

本地测试使用终端输出的 HTTPS 地址。局域网模式可通过 `node server.mjs --lan <本机WLAN的IPv4地址>` 启动，手机须与电脑在同一 Wi-Fi 下。打开终端输出的完整地址（含随机访问码和末尾斜杠）。按 Ctrl+C 停止服务。

本地 HTTPS 使用临时自签名证书，浏览器可能提示证书未受信任。手机如果拒绝相机权限，需使用手机信任的 HTTPS 证书。不要把访问地址分享给其他人。

点「开启前置摄像头」，允许使用相机，先将脸和双肩放入画面，再露出双肘和双手。实景模式用人体分割隐藏真人轮廓，影棚模式使用纯色背景。拍照生成 PNG。手掌遮挡、手指重叠或离开镜头时，单目跟踪可能丢失。摄像头画面和推理都在浏览器内处理。

## 模型与验证

模型使用 Masculine Canine Revamped Mohawk Tail2 的 Body、ExtraHair、Props 和 MohawkHair。导出的上半身网格、骨骼、蒙皮和 52 个 ARKit 形变保存在 canine.bin，保留原体型权重。使用 Three.js 光照和原材质的主色贴图。尾巴和下半身不参与渲染。

Chrome 模拟摄像头和动作测试使用 `node check.mjs live`。测试覆盖近距离挥爪、手指弯曲、左右肩交换和单手短暂丢失。测试使用临时端口 8444。

## 依赖

Three.js 0.180.0（MIT），MediaPipe Tasks Vision 0.10.22-rc.20250304（Apache 2.0）。跟踪模型来自 Google MediaPipe 的 Face Landmarker、Pose Landmarker Lite、Hand Landmarker 和 Selfie Segmenter。

