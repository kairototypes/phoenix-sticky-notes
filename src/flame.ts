export type FlameStyle = 'subtle' | 'dramatic'

export function flameEnvelope(ms: number) {
  if (ms < 0 || ms >= 3000) return 0
  return Math.min(1, ms / 450, (3000 - ms) / 700)
}

export function flamePoint(height: number, ms: number) {
  const angle = height * Math.PI * 4 - ms * 0.003
  return {x:Math.sin(angle), depth:Math.cos(angle)}
}

function drawRibbon(ctx: CanvasRenderingContext2D, center: number, bottom: number, radius: number,
  flameHeight: number, ms: number, strength: number) {
  const points = Array.from({length:64}, (_, i) => {
    const h = i / 63
    const point = flamePoint(h, ms)
    const perspective = (point.depth + 1) / 2
    return {
      x:center + point.x * radius * (1 - h * 0.75),
      y:bottom - h * flameHeight,
      depth:point.depth,
      width:9 * (1 - h) * (0.55 + perspective * 0.8)
    }
  })
  const vertices = points.map((point, i) => {
    const previous = points[Math.max(0, i - 1)]
    const next = points[Math.min(points.length - 1, i + 1)]
    const dx = next.x - previous.x
    const dy = next.y - previous.y
    const length = Math.hypot(dx, dy) || 1
    return {...point, nx:-dy / length, ny:dx / length}
  })
  const segments = vertices.slice(0, -1).map((a, i) => ({a, b:vertices[i + 1]}))
    .sort((a, b) => a.a.depth + a.b.depth - b.a.depth - b.b.depth)
  for (const {a,b} of segments) {
    const perspective = (a.depth + b.depth + 2) / 4
    const ribbon = (scale: number) => {
      ctx.beginPath()
      ctx.moveTo(a.x + a.nx * a.width * scale, a.y + a.ny * a.width * scale)
      ctx.lineTo(b.x + b.nx * b.width * scale, b.y + b.ny * b.width * scale)
      ctx.lineTo(b.x - b.nx * b.width * scale, b.y - b.ny * b.width * scale)
      ctx.lineTo(a.x - a.nx * a.width * scale, a.y - a.ny * a.width * scale)
      ctx.closePath()
      ctx.fill()
    }
    ctx.fillStyle = `rgba(255,${Math.round(95 + perspective * 110)},${Math.round(20 + perspective * 80)},${strength * (0.13 + perspective * 0.22)})`
    ribbon(1)
    ctx.fillStyle = `rgba(255,245,210,${strength * (0.06 + perspective * 0.27)})`
    ribbon(0.3)
  }
}

function draw(ctx: CanvasRenderingContext2D, width: number, height: number, ms: number, style: FlameStyle) {
  ctx.clearRect(0, 0, width, height)
  const strength = flameEnvelope(ms)
  const dramatic = style === 'dramatic'
  const rise = Math.min(1, ms / 2300)
  const flameHeight = height * (dramatic ? 0.65 : 0.2) * (0.25 + 0.75 * rise) * Math.min(1, ms / 450)
  const radius = Math.min(width * (dramatic ? 0.24 : 0.09), 90)
  const center = width / 2
  const bottom = height - 4
  const glow = ctx.createRadialGradient(center, bottom, 0, center, bottom, Math.max(1, radius * 2.5))
  glow.addColorStop(0, `rgba(255,110,20,${strength * (dramatic ? 0.22 : 0.12)})`)
  glow.addColorStop(1, 'rgba(255,80,0,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, Math.max(0, bottom - radius * 2.5), width, radius * 2.5)

  if (dramatic) {
    drawRibbon(ctx, center, bottom, radius, flameHeight, ms, strength)
  } else {
    const segments = Array.from({length:64}, (_, i) => {
      const h = i / 63
      const point = flamePoint(h, ms)
      return {h, ...point}
    }).sort((a, b) => a.depth - b.depth)
    ctx.lineCap = 'round'
    for (const {h,x,depth} of segments) {
      const perspective = (depth + 1) / 2
      const taper = 1 - h * 0.75
      const px = center + x * radius * taper
      const py = bottom - h * flameHeight
      const size = 4 * taper * (0.55 + perspective * 0.8)
      ctx.beginPath()
      ctx.strokeStyle = `rgba(255,${Math.round(95 + perspective * 130)},${Math.round(20 + perspective * 155)},${strength * (0.13 + perspective * 0.28) * taper})`
      ctx.lineWidth = size
      ctx.moveTo(px, py)
      ctx.lineTo(px + x * 2, py - Math.max(2, flameHeight / 30))
      ctx.stroke()
    }
  }
  const count = dramatic ? 18 : 6
  for (let i = 0; i < count; i++) {
    const progress = (ms / 2400 + i / count) % 1
    const x = center + Math.sin(i * 19 + ms / 600) * radius * (0.4 + progress)
    const y = bottom - progress * height * (dramatic ? 0.72 : 0.3) * rise
    ctx.beginPath()
    ctx.fillStyle = `rgba(255,190,75,${strength * (1 - progress) * 0.55})`
    ctx.arc(x, y, dramatic ? 1.5 : 1, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function startFlame(root: HTMLElement, style: FlameStyle): () => void {
  const win = root.ownerDocument.defaultView
  if (!win) return () => undefined
  const media = win.matchMedia('(prefers-reduced-motion: reduce)')
  if (media.matches) return () => undefined
  const canvas = root.ownerDocument.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    console.warn('Phoenix: canvas unavailable for revival effect')
    return () => undefined
  }
  canvas.className = 'psn-sparks'
  canvas.setAttribute('aria-hidden', 'true')
  root.appendChild(canvas)
  root.classList.add(style === 'dramatic' ? 'psn-dramatic' : 'psn-subtle')
  let frame = 0
  let stopped = false
  const started = win.performance.now()
  const stop = () => {
    if (stopped) return
    stopped = true
    win.cancelAnimationFrame(frame)
    win.removeEventListener('beforeunload', stop)
    media.removeEventListener('change', motionChanged)
    canvas.remove()
    root.classList.remove(style === 'dramatic' ? 'psn-dramatic' : 'psn-subtle')
  }
  const motionChanged = () => { if (media.matches) stop() }
  const render = (now: number) => {
    if (stopped) return
    if (win.closed || !root.isConnected || now - started >= 3000) {
      stop()
      return
    }
    const width = Math.max(1, root.clientWidth)
    const height = Math.max(1, root.clientHeight)
    const scale = Math.min(win.devicePixelRatio || 1, 1.5, 800 / width, 800 / height)
    const pixelWidth = Math.max(1, Math.round(width * scale))
    const pixelHeight = Math.max(1, Math.round(height * scale))
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    try {
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      draw(ctx, width, height, now - started, style)
      try {
        frame = win.requestAnimationFrame(render)
      } catch (error) {
        stop()
        throw error
      }
    } catch (error) {
      stop()
      console.warn('Phoenix: revival effect failed', error)
    }
  }
  win.addEventListener('beforeunload', stop)
  media.addEventListener('change', motionChanged)
  frame = win.requestAnimationFrame(render)
  return stop
}
