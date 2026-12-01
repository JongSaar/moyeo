const visionPackage = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14'
const model = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/1/selfie_segmenter_landscape.tflite'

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

export async function backgroundTrack(camera, source, signal, onError) {
  const output = document.createElement('canvas')
  const foreground = document.createElement('canvas')
  const mask = document.createElement('canvas')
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
      loadImage(source), import(visionPackage + '/vision_bundle.mjs'),
    ])
    signal.throwIfAborted()
    const files = await FilesetResolver.forVisionTasks(visionPackage + '/wasm')
    signal.throwIfAborted()
    segmenter = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: model },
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
    drawCover(context, image, width, height)
    ;[track] = output.captureStream(15).getVideoTracks()
    if (!track) throw new Error('Canvas track unavailable')
    let lastFrame = -1
    function render() {
      if (signal.aborted) return
      try {
        if (video.readyState >= 2 && video.currentTime !== lastFrame) {
          lastFrame = video.currentTime
          segmenter.segmentForVideo(video, performance.now(), result => {
            const confidence = result.confidenceMasks?.[1]
            if (!confidence) throw new Error('Person mask unavailable')
            if (!pixels || mask.width !== confidence.width || mask.height !== confidence.height) {
              mask.width = confidence.width
              mask.height = confidence.height
              pixels = alpha.createImageData(mask.width, mask.height)
            }
            const values = confidence.getAsFloat32Array()
            for (let i = 0; i < values.length; i++) {
              pixels.data[i * 4 + 3] = 255 * (values[i] - 0.55) / 0.3
            }
            alpha.putImageData(pixels, 0, 0)
            person.clearRect(0, 0, width, height)
            person.drawImage(mask, 0, 0, width, height)
            person.globalCompositeOperation = 'source-in'
            person.drawImage(video, 0, 0, width, height)
            person.globalCompositeOperation = 'source-over'
            drawCover(context, image, width, height)
            context.drawImage(foreground, 0, 0)
          })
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
