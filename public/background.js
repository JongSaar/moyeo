const visionPackage = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14'
const modelRoot = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/'
const personModel = modelRoot + 'selfie_segmenter_landscape/float16/1/selfie_segmenter_landscape.tflite'
const skinModel = modelRoot + 'selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite'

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
  const context = output.getContext('2d', { alpha: false })
  const person = foreground.getContext('2d')
  const alpha = mask.getContext('2d')
  if (!output.captureStream || !context || !person || !alpha) throw new Error('Canvas capture unavailable')
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  let segmenter, track, timer, pixels
  function stop() {
    clearTimeout(timer)
    track?.stop()
    segmenter?.close()
    segmenter = null
    video.pause()
    video.srcObject = null
    signal.removeEventListener('abort', stop)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const [image, { FilesetResolver, ImageSegmenter }] = await Promise.all([
      source ? loadImage(source) : null, import(visionPackage + '/vision_bundle.mjs'),
    ])
    signal.throwIfAborted()
    const files = await FilesetResolver.forVisionTasks(visionPackage + '/wasm')
    signal.throwIfAborted()
    segmenter = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: skinStrength ? skinModel : personModel },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
    })
    signal.throwIfAborted()
    video.srcObject = new MediaStream([camera])
    await video.play()
    signal.throwIfAborted()
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight))
    output.width = foreground.width = Math.max(1, Math.round(video.videoWidth * scale))
    output.height = foreground.height = Math.max(1, Math.round(video.videoHeight * scale))
    const { width, height } = output
    const softContext = skinStrength && softened.getContext('2d')
    const smallContext = skinStrength && smallFrame.getContext('2d')
    if (skinStrength && (!softContext || !smallContext)) throw new Error('Skin effect unavailable')
    softened.width = width
    softened.height = height
    smallFrame.width = Math.max(1, Math.round(width / 5))
    smallFrame.height = Math.max(1, Math.round(height / 5))
    if (image) drawCover(context, image, width, height)
    track = output.captureStream(15).getVideoTracks()[0]
    if (!track) throw new Error('Canvas track unavailable')
    let lastFrame = -1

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
      if (skinStrength) {
        const amount = skinStrength() / 100
        if (amount > 0) {
          // Downsample the frame, then blend it only into high-confidence facial skin.
          writeMask(masks?.[3], value => 255 * amount * 0.85 * Math.min(1, (value - 0.65) / 0.3))
          smallContext.drawImage(video, 0, 0, smallFrame.width, smallFrame.height)
          softContext.clearRect(0, 0, width, height)
          softContext.drawImage(mask, 0, 0, width, height)
          softContext.globalCompositeOperation = 'source-in'
          softContext.drawImage(smallFrame, 0, 0, width, height)
          softContext.globalCompositeOperation = 'source-over'
          person.drawImage(softened, 0, 0)
        }
      }
      if (image) {
        if (skinStrength) writeMask(masks?.[0], value => 255 * (0.45 - value) / 0.3)
        else writeMask(masks?.[1], value => 255 * (value - 0.55) / 0.3)
        person.globalCompositeOperation = 'destination-in'
        person.drawImage(mask, 0, 0, width, height)
        person.globalCompositeOperation = 'source-over'
        drawCover(context, image, width, height)
      }
      context.drawImage(foreground, 0, 0)
    }

    function render() {
      if (signal.aborted) return
      try {
        if (video.readyState >= 2 && video.currentTime !== lastFrame) {
          lastFrame = video.currentTime
          segmenter.segmentForVideo(video, performance.now(), result => composite(result.confidenceMasks))
        }
        timer = setTimeout(render, 1000 / 15)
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
