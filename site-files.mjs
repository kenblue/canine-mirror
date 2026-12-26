export const siteFiles = [
  'index.html','style.css','main.mjs','rig.mjs','canine.bin',
  'face_landmarker.task','hand_landmarker.task','pose_landmarker_lite.task','selfie_segmenter.tflite',
  'BodyMaterial_Base_color.jpg','T_BlueEyes_BC.jpg','PropsMaterial_Base_color.jpg',
  'ExtraHair_ExtraHair_BaseColor.jpg','T_Gray_Mohawk_BC.jpg',
  'node_modules/three/build/three.module.js','node_modules/three/build/three.core.js',
  'node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'
]
for (const suffix of ['','_nosimd']) {
  for (const ext of ['js','wasm']) {
    siteFiles.push('node_modules/@mediapipe/tasks-vision/wasm/vision_wasm'+suffix+'_internal.'+ext)
  }
}
