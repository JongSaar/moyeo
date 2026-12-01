const visionPackage = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14'
const modelRoot = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/'
const personModel = modelRoot + 'selfie_segmenter_landscape/float16/1/selfie_segmenter_landscape.tflite'
const skinContours = [
  [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 400, 377,
    152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
  [33, 70, 63, 105, 66, 107, 133, 155, 153, 163, 144, 145],
  [263, 300, 293, 334, 296, 336, 362, 382, 380, 390, 373, 374],
  [61, 185, 40, 37, 0, 267, 270, 409, 291, 375, 321, 314, 17, 84, 91, 146],
]

function skinPath(landmarks, width, height) {
  const path = new Path2D()
  for (const contour of skinContours) {
    contour.forEach((index, vertex) => {
      const { x, y } = landmarks[index]
      if (vertex === 0) path.moveTo(x * width, y * height)
      else path.lineTo(x * width, y * height)
    })
    path.closePath()
  }
  return path
}

async function loadImage(source) {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  } finally {
    if (url !== source) URL.revokeObjectURL(url)
  }
}

function drawCover(context, image, width, height) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight)
  const w = image.naturalWidth * scale
  const h = image.naturalHeight * scale
  context.drawImage(image, (width - w) / 2, (height - h) / 2, w, h)
}

export async function cameraEffectTrack(camera, { source, skinStrength }, signal, onError) {
  const output = document.createElement('canvas')
  const foreground = document.createElement('canvas')
  const mask = document.createElement('canvas')
  const softened = document.createElement('canvas')
  const smallFrame = document.createElement('canvas')
  const analysisFrame = document.createElement('canvas')
  const context = output.getContext('2d', { alpha: false })
  const person = foreground.getContext('2d')
  const alpha = mask.getContext('2d')
  const analysis = analysisFrame.getContext('2d')
  if (!output.captureStream || !context || !person || !alpha || !analysis) throw new Error('Canvas capture unavailable')
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  let segmenter, faceWorker, track, timer, pixels
  function stop() {
    clearTimeout(timer)
    track?.stop()
    segmenter?.close()
    segmenter = null
    faceWorker?.terminate()
    faceWorker = null
    video.pause()
    video.srcObject = null
    signal.removeEventListener('abort', stop)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const image = source ? await loadImage(source) : null
    signal.throwIfAborted()
    if (image) {
      const { FilesetResolver, ImageSegmenter } = await import(visionPackage + '/vision_bundle.mjs')
      const files = await FilesetResolver.forVisionTasks(visionPackage + '/wasm')
      signal.throwIfAborted()
      segmenter = await ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: personModel },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
      })
      signal.throwIfAborted()
    }
    signal.throwIfAborted()
    video.srcObject = new MediaStream([camera])
    await video.play()
    signal.throwIfAborted()
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight))
    output.width = foreground.width = Math.max(1, Math.round(video.videoWidth * scale))
    output.height = foreground.height = Math.max(1, Math.round(video.videoHeight * scale))
    const { width, height } = output
    const analysisScale = Math.min(1, 320 / Math.max(width, height))
    analysisFrame.width = Math.max(1, Math.round(width * analysisScale))
    analysisFrame.height = Math.max(1, Math.round(height * analysisScale))
    const softContext = skinStrength && softened.getContext('2d')
    const smallContext = skinStrength && smallFrame.getContext('2d')
    if (skinStrength && (!softContext || !smallContext)) throw new Error('Skin effect unavailable')
    softened.width = Math.ceil(width / 2)
    softened.height = Math.ceil(height / 2)
    smallFrame.width = Math.max(1, Math.round(width / 5))
    smallFrame.height = Math.max(1, Math.round(height / 5))
    if (image) drawCover(context, image, width, height)
    const frameRate = image ? 20 : 24
    track = output.captureStream(frameRate).getVideoTracks()[0]
    if (!track) throw new Error('Canvas track unavailable')
    let lastFrame = -1
    let lastFaceTime = -Infinity
    let face
    let faceReady = false
    let faceBusy = false
    if (skinStrength) {
      faceWorker = new Worker('/face-worker.js')
      const faceFailure = error => {
        stop()
        onError(error)
      }
      faceWorker.onerror = event => faceFailure(new Error(event.message || 'Face worker unavailable'))
      faceWorker.onmessage = ({ data }) => {
        if (data.type === 'ready') faceReady = true
        if (data.type === 'error') faceFailure(new Error(data.message))
        if (data.type === 'face') {
          faceBusy = false
          face = data.face ? skinPath(data.face, softened.width, softened.height) : null
        }
      }
      faceWorker.postMessage({ type: 'init' })
    }

    function writeMask(confidence, opacity) {
      if (!confidence) throw new Error('Segmentation mask unavailable')
      if (!pixels || mask.width !== confidence.width || mask.height !== confidence.height) {
        mask.width = confidence.width
        mask.height = confidence.height
        pixels = alpha.createImageData(mask.width, mask.height)
      }
      const values = confidence.getAsFloat32Array()
      for (let i = 0; i < values.length; i++) pixels.data[i * 4 + 3] = opacity(values[i])
      alpha.putImageData(pixels, 0, 0)
    }

    function composite(masks) {
      person.clearRect(0, 0, width, height)
      person.drawImage(video, 0, 0, width, height)
      if (face) {
        const amount = skinStrength() / 100
        smallContext.drawImage(video, 0, 0, smallFrame.width, smallFrame.height)
        softContext.clearRect(0, 0, softened.width, softened.height)
        softContext.filter = 'blur(1.5px)'
        softContext.fill(face, 'evenodd')
        softContext.filter = 'none'
        softContext.globalCompositeOperation = 'source-in'
        softContext.drawImage(smallFrame, 0, 0, softened.width, softened.height)
        softContext.globalCompositeOperation = 'source-over'
        person.globalAlpha = amount * 0.75
        person.drawImage(softened, 0, 0, width, height)
        person.globalAlpha = 1
      }
      if (image) {
        // The landscape model returns a single foreground confidence mask.
        writeMask(masks?.[0], value => 255 * (value - 0.55) / 0.3)
        person.globalCompositeOperation = 'destination-in'
        person.drawImage(mask, 0, 0, width, height)
        person.globalCompositeOperation = 'source-over'
        drawCover(context, image, width, height)
      }
      context.drawImage(foreground, 0, 0)
    }

    function render() {
      if (signal.aborted) return
      const now = performance.now()
      try {
        if (video.readyState >= 2 && video.currentTime !== lastFrame) {
          lastFrame = video.currentTime
          const updateFace = faceReady && !faceBusy && now - lastFaceTime >= 125
          if (segmenter || updateFace) {
            analysis.drawImage(video, 0, 0, analysisFrame.width, analysisFrame.height)
          }
          if (updateFace) {
            lastFaceTime = now
            faceBusy = true
            const worker = faceWorker
            createImageBitmap(analysisFrame).then(frame => {
              if (faceWorker === worker) worker.postMessage({ frame, timestamp: now }, [frame])
              else frame.close()
            }).catch(() => {
              if (faceWorker === worker) faceBusy = false
            })
          }
          if (segmenter) {
            segmenter.segmentForVideo(analysisFrame, now, result => composite(result.confidenceMasks))
          } else {
            composite()
          }
        }
        timer = setTimeout(render, Math.max(0, 1000 / frameRate - (performance.now() - now)))
      } catch (error) {
        stop()
        onError(error)
      }
    }
    timer = setTimeout(render, 0)
    return track
  } catch (error) {
    stop()
    throw error
  }
}
