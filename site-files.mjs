export const siteFiles = [
  'index.html','style.css','main.mjs','rig.mjs','tracking.mjs','background.mjs','canine.bin',
  'holistic_landmarker.task',
  'BodyMaterial_Base_color.jpg','T_BlueEyes_BC.jpg','PropsMaterial_Base_color.jpg',
  'T_Gray_Mohawk_BC.jpg','Tail2Material_Base_color.jpg','T_Latex_BC.jpg',
  'TattooMask.jpg','GoldMatcap.jpg',
  'node_modules/three/build/three.module.js','node_modules/three/build/three.core.js',
  'node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'
]
for (const suffix of ['','_nosimd']) {
  for (const ext of ['js','wasm']) {
    siteFiles.push('node_modules/@mediapipe/tasks-vision/wasm/vision_wasm'+suffix+'_internal.'+ext)
  }
}
