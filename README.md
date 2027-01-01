# 兽镜 · Canine Mirror

公开版 [打开兽镜 V18.11](https://kenblue.github.io/canine-mirror/?v=18.11)。欢迎页左上角兽镜标志下方显示当前版本号。前置广角默认开启。要试试挥爪，请在齿轮菜单中打开「手臂和手」。摄像头画面仅在当前浏览器处理。

## 身体追踪

V18.11 默认用 Full。点右下角齿轮，在「身体追踪」选择 Lite 可以降低计算量。切换前后镜头会保留选择，重新加载网页后默认用 Full。Full 首次加载失败时会自动尝试 Lite。手动切换时，原模型会一直工作到新模型就绪，切换失败会保留原来的选择。两档共用同一套半躺姿势、脸部表情和手部跟踪逻辑。

## 摄像头诊断

在 AR 画面点右下角齿轮，选「摄像头诊断」。也可以在 Safari 直接[打开诊断页](https://kenblue.github.io/canine-mirror/diagnostics.html?v=9)，无需加载兽设。点「开始诊断」并允许相机访问。网页从前置开始，可以逐个选择浏览器列出的镜头。这些名称和数量可能与手机上的实体镜头不同。

- 「试最小倍率」会显示请求值和实际读回的倍率。也可以拖动滑块测试，松开后生效。浏览器未报告范围时无法确认变焦能力。
- 「测试常用分辨率」会依次请求九种视频尺寸，读取实际视频宽高，再尝试恢复原设置。「宽高互换」表示请求和视频的长短边对调。相机设置和视频尺寸不一致时会列出两者。结果可能经过浏览器缩放或裁切，不能用于推断传感器的原始像素数。
- 「复制诊断报告」只复制镜头名称和测试参数，不含画面、设备 ID 或设备组 ID。诊断页不录制、不上传，不访问麦克风。切换镜头、离开页面或切到后台时会释放原镜头。

运行 `node check-diagnostics.mjs` 可用模拟镜头离线检查诊断页。

## 仅本人模式

打开相机，点右下角齿轮，打开「仅本人」。首次使用会加载人脸比对模型，自动使用预先准备的本人资料，无需现场录入。开关默认关闭，关闭时不读取本人资料。切换前后镜头会保留开关状态。

两个人并排入镜时，网页会把匹配到的人脸与全身跟踪结果对齐，限制兽设和实景填补的范围。没有匹配、匹配不唯一、面部被遮住或两人过于接近时，兽设可能暂停显示。实景模式保留相机画面，影棚模式仍隐藏背景。只用于选择 AR 特效对象，照片也可能触发变身。

GitHub Pages 使用仓库所有者授权公开的 `docs/owner-v1.json`，包含五组人脸特征。任何人都可以下载该文件。本机服务使用 `.private/owner-v1.json`，该目录已排除在 Git 和网页构建清单之外。局域网测试时，持有完整测试链接的人可以访问本机特征。

如需在自己的电脑上重新生成，运行 `node prepare-owner.mjs 正脸.jpg 左侧.jpg 右侧.jpg`，可以提供同一人的 1 至 5 张单人照。运行 `node check-owner.mjs 正脸.jpg` 可用下文的 Holistic 测试图模拟双人同框。两个脚本均使用本机 Chrome 和临时的回环地址。

右上角按阶段显示模型下载、解析和贴图加载进度。首次开启相机时会显示跟踪模型的下载进度。

进入相机后，点右下角齿轮展开识别状态和设置，再点一次收起。收起时会暂时隐藏关键点和表情读数，重新展开时恢复。点左上角「切到后置」即可拍摄面前的人，再点「切到前置」恢复自拍。前置画面和照片使用镜像，后置保持原方向。切换镜头会保留关键点和影棚设置，清除之前的姿势和背景缓存。若目标镜头不可用，网页会尝试恢复原镜头。离开页面时相机会停止，再次开启默认使用前置。

在 AR 画面中双击按钮以外的任意位置，可以隐藏快门和齿轮，同时收起设置菜单。再次双击即可恢复快门和齿轮。双击不会暂停相机或跟踪。

## 后置变焦和取景

打开齿轮菜单，点「切到后置」。网页优先选择后置三镜头，其次尝试后置双广角和普通后置。每次进入后置都会尝试恢复到 1×。菜单显示镜头名称、实际视频宽高和相机报告的倍率，支持的档位可直接点选 0.5×、1× 或 2×。浏览器没有报告倍率时不高亮任何档位。

V18.9 优先向后置相机请求 4K。竖屏目标为 2160 × 3840，网页也会尝试按旋转前的宽高请求 3840 × 2160。如果相机无法输出 4K，会尝试 1080 × 1920、720 × 1280 等尺寸。齿轮菜单显示实际视频宽高。变焦后若视频变回横向，网页会再试一次竖向取景。

每次切到后置都会自动开启「完整画面」，按原比例显示相机返回的四边。手动关闭后，本次后置取景会居中裁切铺满屏幕。这项选择和前置的「广角」「正方形」各自独立。后置实景直接使用相机画面，保存的照片按取景后的像素输出，长边最多 3840 像素。实时兽设渲染长边最多 1920 像素，按快门时按照片分辨率分块重绘。动作识别仍使用长边 640 像素的单独画面。

可用 `node check-rear.mjs` 在本机模拟八个相机输入，检查后置镜头选择、倍率读回、完整取景和镜头切换。准备好下文的 Holistic 测试图后，用 `node check-rear.mjs --photo` 验证 4K 照片尺寸、单像素条纹和兽设对齐。

## 在手机上对照动作

V17 恢复了 V15 的头身比例和眼肩定位。手臂跟踪开启时，透视效果从肩膀到肘部逐渐增强，前臂和兽爪保留 V16 的远近变化。

前置默认打开「广角」，优先选择前置超广角镜头。关闭「广角」会优先选择普通前置镜头，并在支持时将倍率调回 1×。两种镜头都优先获取竖向 1080 × 1920 的视频。网页会尝试两种宽高顺序，并核对视频实际尺寸。无法获取全高清时，会尝试 720 × 1280 或保留相机能提供的画面。

关闭「正方形」时，普通前置和广角都会完整显示浏览器返回的画面。画面比例和屏幕不同会留边，留边不会写入照片。齿轮菜单显示前置镜头、浏览器报告的倍率和实际视频尺寸。浏览器提供的视野可能与系统相机的照片模式不同。

使用独立超广角时开启「正方形」，网页会优先向相机请求 1280 × 1280，必要时尝试较小的正方形尺寸。若没有收到正方形视频，才会居中裁切。关闭「正方形」后会重新请求竖向 9:16。若浏览器没有提供可识别的独立前置超广角，沿用 V18 的取景方式，在当前镜头上尝试拉远，广角与正方形二选一。切回前置时沿用之前的选择。可用 `node check-portrait.mjs` 模拟双前置镜头并检查实际输出方向。

默认跟随身体转向、前倾后仰和侧倾。打开「锁定正面」可固定躯干朝向，头、表情和手臂仍可单独跟随。让肩膀和腰部同时入镜有助于估计俯仰角。髋部出画时会降低对推算角度的依赖。

半躺或侧躺时请关闭「锁定正面」。V18.11 根据双肩中心和双髋中心的连线确定身体整体倾斜方向，即使双脚没有入镜也会利用可见的髋部定位。腰部弯曲、转身和头部方向单独计算。髋部出画时，网页会参考三维姿势和肩线，遮挡或严重缩短的躯干投影仍可能影响精度。

运行 `node check-recline.mjs --screenshots` 可用模拟关键点测试半躺、左右侧躺、连续坐起和短暂遮挡。截图中黄绿色线标记输入，青色线标记模型骨骼在画面中的位置。

双肩和胸部作为整体跟随，锁骨保持模型的绑定姿势，单侧耸肩的幅度会减小。短暂丢失一侧肩点时，网页会保留近 0.24 秒的上身姿势。关闭「手臂和手」后，两臂会自然垂下，随身体转动，系统会清除之前的手腕和翻掌状态，停止推算肘腕位置。

手朝镜头伸出时，网页会用 MediaPipe 的三维肩、肘、腕坐标估计手臂方向，再根据画面里的关节位置校正。上臂、小臂和兽爪保持模型原有尺寸，透视相机根据距离呈现近大远小的效果。肘部短暂被挡住时，会参考上一帧的弯曲方向。单目相机只能估算相对深度，手掌遮脸、手腕出画或完全侧身时仍可能丢失跟踪。

翻掌时小臂保持固定长度，整段随手掌转动。大臂分担部分转动，肘关节附近的皮肤沿旋转弧线过渡。可以先屈肘约 90°，把掌心从朝上转到朝下，再伸直手臂重复，观察肘部轮廓和金色纹身是否连贯。

「手臂和手」默认关闭。首次开启时，「手部追踪」会一同开启。单独关闭「手部追踪」，肩、肘和腕仍跟随，兽爪随前臂移动，手掌和手指放松。关闭「手臂和手」总开关则会放下双臂，再开启时恢复之前的手部设置。两种情况下脸、表情和上身都会继续跟随，关键点层只显示参与跟随的部位。Holistic 仍会统一计算全身关键点，关闭手部追踪后，手部细节仅用于在实景里遮住真人手指。

点右上角「关键点」，相机原图会叠在兽设上。白线标出五官，黄绿色连线标出肩、肘、腕和躯干，手臂上的白色虚线表示兽设骨骼的实际位置。青色和粉色分别标出本人右手和左手的 21 个关键点。底部的眨眼、张嘴和微笑百分比是当前帧的表情强度。再次点击可关闭。

手臂和手指连线显示经过平滑和误报过滤的结果。新出现的手至少要连续识别两帧。在胸前出现或突然跳到胸前的手要经过 3 至 5 帧确认，并对照身体模型的腕部位置。手短暂消失时，系统会保留已确认的姿势约 0.15 秒。小幅抖动会被平滑，快速挥手时会减弱平滑。

实景模式用人体分割隐藏真人轮廓，优先用之前拍到的同一位置的背景填补空缺。手机固定时，身体稍微左右移动能让相机看到更多背景。一直被挡住的区域会根据周围景物估算，可能较模糊。缓存仅保留在页面内存中，关闭相机或切换模式时清除。影棚模式隐藏整个相机背景。拍照生成的 PNG 不包含关键点调试层。

全身跟踪使用髋、膝、踝、脚跟和脚尖的关键点。抬腿时让双脚和膝盖一起入镜。腿部出画后逐渐恢复自然姿势。尾巴跟随骨盆转动。若看不到彩色的手指连线，可以把手机放远一点，让手腕和肘部一起入镜。

## 本地运行与发布

安装 Node.js 后在仓库根目录运行 `npm ci` 和 `npm start`。使用 `npm run build` 更新 GitHub Pages 的 `docs/` 目录。只发布网页、浏览器运行库、模型和贴图，原 Unity 工程和测试截图留在本地。

本地测试使用终端输出的 HTTPS 地址。局域网模式可通过 `node server.mjs --lan <本机WLAN的IPv4地址>` 启动，手机须与电脑在同一 Wi-Fi 下。打开终端输出的完整地址（含随机访问码和末尾斜杠）。按 Ctrl+C 停止服务。

本地 HTTPS 使用临时自签名证书，浏览器可能提示证书未受信任。手机如果拒绝相机权限，需使用手机信任的 HTTPS 证书。不要把访问地址分享给其他人。

## 模型与验证

模型使用 Masculine Canine Revamped Mohawk Tail2 的 Body、Props、MohawkHair、Tail2 和 Underwear。全身网格、110 根骨骼、蒙皮和 566 个 BlendShapes 保存在 gzip 压缩的 `canine.bin` 中。体型和服装使用场景权重，动态表情使用 ARKit 和兼容的 VRC 通道。开发时可通过 `rig.setBlendShape('Tail2','Wide',0.5)` 调整形变。纹身用原材质的红通道遮罩和金色 MatCap 贴图在 Three.js 中渲染。

在原项目的 CanineMirror 目录中，用 Blender 5.2 运行 `blender -b --factory-startup --python export-avatar.py` 导出 FBX 和场景权重。用安装 Pillow 的 Python 执行 `python export-textures.py` 生成新增贴图。最后运行 `npm run build` 更新发布目录。

肩臂骨架已对照 Unity 项目里 Mohawk Tail2 预制体引用的 `RounderWinterpaw.fbx.meta`。两侧均为 `Chest → shoulder → upper_arm → forearm → hand`，锁骨、大臂、小臂分别约长 8.04、27.13、22.96 厘米。网页按 FBX 绑定姿势换算旋转，大臂和小臂保持固定骨长。测试会检查骨骼层级和长度，并以每秒 10、25 帧模拟肩点抖动、髋部误判、遮挡和连续转身。

运行 `node check-framing.mjs --screenshots` 可对相同姿势的模型轮廓做像素对比。测试从本地 Git 标签 `v15-before-3d-reach` 和 `v16-before-framing` 读取参考版本，需要保留这两个标签。

跟踪参考 [Google 的 Holistic 网页示例](https://github.com/google-ai-edge/mediapipe-samples-web/blob/main/src/workers/holistic-landmarker.worker.ts)，每个处理帧只运行一次 Holistic。骨骼映射参考 [Kalidokit 的手指解算](https://github.com/yeemachine/kalidokit/blob/main/src/HandSolver/index.ts)、[手臂解算](https://github.com/yeemachine/kalidokit/blob/main/src/PoseSolver/calcArms.ts)和[头部姿态](https://github.com/yeemachine/kalidokit/blob/main/src/FaceSolver/calcHead.ts)，结合兽设的骨长、掌心朝向和前置镜像坐标单独适配。网页不依赖 Kalidokit 运行库。

身体跟踪使用 [Holistic](https://developers.google.com/edge/mediapipe/solutions/vision/holistic_landmarker) 内置的姿态组件。参考 [Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker) 的 33 点布局，使用图像坐标对齐画面，再用三维坐标估算深度和躯干方向。

运行 `node check.mjs live` 使用 Chrome 模拟前置相机和动作，覆盖左右手前伸、手肘被遮挡、手指弯曲、转身叠加俯仰、髋部出画和锁定正面。测试使用临时端口 8444。可设置环境变量 `CHROME_PATH` 指定 Chrome 路径。

可选的端到端测试使用 [Google Holistic 测试图](https://storage.googleapis.com/mediapipe-assets/tasks/testdata/vision/male_full_height_hands.jpg)。将图片保存为本地的 `.npm-cache/holistic-test.jpg` 后运行 `node check.mjs live --fixture=.npm-cache/holistic-test.jpg`。测试通过模拟视频流验证全图和半身裁剪、表情分数、关节投影、关键点开关、拍照与关闭相机。追加 `--pages` 可验证线上页面。

## 依赖

Three.js 0.180.0（MIT），MediaPipe Tasks Vision 0.10.22-rc.20250304（Apache 2.0）。Lite 使用 Google MediaPipe 的 [Holistic Landmarker float16 v1](https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task)。Full 是本项目重新组装的 Holistic 包，仅将身体关键点组件 `pose_landmarks_detector.tflite` 换成 [Pose Landmarker Full float16 v1](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task) 中的同名模型。

如需重新打包，将上面的 Pose Landmarker Full 保存为 `.npm-cache/pose_landmarker_full.task`，在项目根目录运行 `python pack-full.py`。脚本会校验两个来源包并生成 `holistic_landmarker_full.task`。准备好上文的 Google 测试图后，运行 `node check-quality.mjs` 可验证两档的跟踪输出、半躺角度、切换和加载失败恢复。

仅本人模式使用同一 Holistic 模型包中的 `face_detector.tflite` 定位人脸，并在浏览器中用 [@vladmandic/face-api 1.7.15](https://github.com/vladmandic/face-api) 的人脸特征模型做比对。

