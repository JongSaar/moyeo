const visionPackage = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14'
const faceModel = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
let landmarker

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      const { FilesetResolver, FaceLandmarker } = await import(visionPackage + '/vision_bundle.mjs')
      const files = await FilesetResolver.forVisionTasks(visionPackage + '/wasm')
      landmarker = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: faceModel },
        canvas: new OffscreenCanvas(1, 1),
        runningMode: 'VIDEO',
        numFaces: 1,
      })
      self.postMessage({ type: 'ready' })
    } else {
      const face = landmarker.detectForVideo(data.frame, data.timestamp).faceLandmarks[0]
      self.postMessage({ type: 'face', face })
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || String(error) })
  } finally {
    data.frame?.close()
  }
}
