figma.showUI(__html__, { width: 420, height: 520 })

let loadedTextFont = { family: 'Inter', style: 'Regular' }
const loadedFontCache = new Map()

figma.ui.onmessage = async (message) => {
  if (message.type === 'cancel') {
    figma.closePlugin()
    return
  }

  if (message.type !== 'apply-bundle') {
    return
  }

  try {
    const bundle = message.bundle
    validateBundle(bundle)
    await applyBundle(bundle)
    figma.notify('StoryForge sync bundle applied with parity positioning.')
    figma.closePlugin()
  } catch (error) {
    figma.notify(error instanceof Error ? error.message : String(error), {
      error: true,
    })
  }
}

async function applyBundle(bundle) {
  loadedTextFont = await loadPreferredTextFont()
  const page = figma.currentPage
  const removed = removeExistingStoryForgeNodes(page)
  let x = nextCanvasX(page)
  let y = 0
  let created = 0

  for (const group of bundle.figmaIr.componentGroups) {
    const components = []
    let groupWidth = 0

    for (const componentPlan of group.components) {
      const component = figma.createComponent()
      component.name = componentName(group, componentPlan)
      component.x = x
      component.y = y
      component.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }]
      component.strokes = [
        { type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 } },
      ]
      component.strokeWeight = 1
      component.cornerRadius = 8
      component.clipsContent = false

      const rendered = await createNodeFromPlan(componentPlan.nodeTree)
      rendered.x = 16
      rendered.y = 16
      component.appendChild(rendered)
      component.resize(
        Math.max(240, rendered.width + 32),
        Math.max(96, rendered.height + 32),
      )

      applyPluginMetadata(component, componentPlan)
      page.appendChild(component)
      components.push(component)
      groupWidth = Math.max(groupWidth, component.width)
      y += Math.max(128, component.height + 32)
      created += 1
    }

    if (group.mode === 'componentSet' && components.length > 1) {
      const componentSet = figma.combineAsVariants(components, page)
      componentSet.name = group.componentName
      componentSet.x = x
      componentSet.y = 0
      componentSet.setPluginData('storyforge.bundleVersion', bundle.generatedAt)
      componentSet.setPluginData(
        'storyforge.createdCount',
        String(components.length),
      )
      x += componentSet.width + 120
      y = 0
    } else {
      x += Math.max(360, groupWidth + 120)
      y = 0
    }
  }

  if ('setPluginData' in page) {
    page.setPluginData(
      'storyforge.lastSync',
      JSON.stringify({
        bundleVersion: bundle.generatedAt,
        removed,
        created,
      }),
    )
  }
}

function removeExistingStoryForgeNodes(page) {
  const removable = []
  for (const child of page.children) {
    if (!('getPluginData' in child)) {
      continue
    }
    const storyId = child.getPluginData('storyforge.storyId')
    const bundleVersion = child.getPluginData('storyforge.bundleVersion')
    if (storyId || bundleVersion) {
      removable.push(child)
    }
  }

  for (const node of removable) {
    node.remove()
  }

  return removable.length
}

async function createNodeFromPlan(plan) {
  if (!plan || plan.type === 'TEXT') {
    return await makeText(plan)
  }

  if (plan.tagName === 'svg' && plan.svgMarkup) {
    return makeSvgNode(plan)
  }

  if (plan.type === 'IMAGE') {
    return await makeImageNode(plan)
  }

  if (plan.name === 'PATH') {
    return makePathPlaceholder(plan)
  }

  const node = figma.createFrame()
  const box = applyFrameBasics(node, plan)

  for (const child of plan.children || []) {
    const childNode = await createNodeFromPlan(child)
    const childBox = normalizeBox(child && child.box)
    node.appendChild(childNode)
    childNode.x = round(childBox.rawX - box.rawX)
    childNode.y = round(childBox.rawY - box.rawY)
  }

  return node
}

function applyFrameBasics(node, plan) {
  const box = normalizeBox(plan && plan.box)
  const style = plan && plan.style ? plan.style : {}
  node.name =
    plan && plan.name != null
      ? plan.name
      : plan && plan.type != null
        ? plan.type
        : 'Frame'
  node.resize(box.width, box.height)
  node.clipsContent = Boolean(style.clipsContent)
  node.fills = toFigmaPaints(style.fills, null)
  node.strokes =
    style.strokeWeight && style.strokeWeight > 0
      ? toFigmaPaints(style.strokes, null)
      : []
  node.strokeWeight = style.strokeWeight != null ? style.strokeWeight : 0
  node.cornerRadius = style.cornerRadius != null ? style.cornerRadius : 0
  node.opacity = style.opacity != null ? clamp(Number(style.opacity), 0, 1) : 1
  node.effects = toFigmaEffects(style.effects)

  return box
}

function makeSvgNode(plan) {
  const box = normalizeBox(plan && plan.box)
  try {
    const node = figma.createNodeFromSvg(plan.svgMarkup)
    node.name = plan.name || 'SVG'
    if ('resize' in node) {
      node.resize(box.width, box.height)
    }
    return node
  } catch (error) {
    return makePathPlaceholder(plan)
  }
}

async function makeImageNode(plan) {
  const node = figma.createFrame()
  const box = applyFrameBasics(node, plan)
  node.name = plan.name || 'IMAGE'
  node.resize(box.width, box.height)

  const src = plan && plan.attributes ? plan.attributes.src : null
  const svgText = imageSourceToSvg(src)
  if (svgText) {
    try {
      const svgNode = figma.createNodeFromSvg(svgText)
      svgNode.name = node.name
      if ('resize' in svgNode) {
        svgNode.resize(box.width, box.height)
      }
      return svgNode
    } catch (error) {
      // Fall through to image/placeholder handling.
    }
  }

  try {
    const bytes = await fetchImageBytes(src)
    const image = figma.createImage(bytes)
    node.fills = [
      {
        type: 'IMAGE',
        imageHash: image.hash,
        scaleMode:
          plan.style && plan.style.objectFit === 'contain' ? 'FIT' : 'FILL',
      },
    ]
  } catch (error) {
    node.name = `${node.name} (image placeholder)`
    if (!node.fills.length) {
      node.fills = [{ type: 'SOLID', color: { r: 0.94, g: 0.94, b: 0.94 } }]
    }
  }

  return node
}

async function makeText(plan) {
  const textStyle = plan && plan.style ? plan.style : {}
  const typography = textStyle.typography || {}
  const box = normalizeBox(plan && plan.box)
  const characters = String(
    plan && plan.characters != null ? plan.characters : 'StoryForge layer',
  )
  const node = figma.createText()
  node.name = plan && plan.name ? plan.name : 'Text'
  node.fontName = await loadTextFontForTypography(typography)
  node.characters = characters
  node.fontSize = typography.fontSize || 14
  node.textAutoResize = 'NONE'
  node.textAlignHorizontal = toTextAlignHorizontal(typography.textAlign)
  node.textAlignVertical = 'CENTER'
  node.lineHeight = toLineHeight(typography.lineHeight, node.fontSize)
  node.fills = toFigmaPaints(
    [
      {
        value: typography.color != null ? typography.color : 'rgb(31, 35, 40)',
      },
    ],
    { r: 0.12, g: 0.14, b: 0.16 },
  )
  node.opacity =
    textStyle.opacity != null ? clamp(Number(textStyle.opacity), 0, 1) : 1
  node.resize(box.width, box.height)
  return node
}

function makePathPlaceholder(plan) {
  const box = normalizeBox(plan && plan.box)
  const style = plan && plan.style ? plan.style : {}
  const typography = style.typography || {}
  const node = figma.createFrame()
  node.name = 'PATH'
  node.resize(Math.max(1, box.width), Math.max(1, box.height))
  node.cornerRadius = Math.min(node.width, node.height) / 2
  node.fills = toFigmaPaints(
    [{ value: typography.color || 'rgb(23, 23, 23)' }],
    { r: 0.09, g: 0.09, b: 0.09 },
  )
  node.strokes = []
  node.strokeWeight = 0
  return node
}

function componentName(group, componentPlan) {
  const variants = Object.entries(componentPlan.variantProperties || {})
    .map(([key, value]) => `${key}=${value}`)
    .join(', ')
  return variants
    ? `${group.componentName}, ${variants}`
    : `${group.componentName} / ${componentPlan.name}`
}

function applyPluginMetadata(component, componentPlan) {
  component.setPluginData('storyforge.storyId', componentPlan.storyId)
  component.setPluginData(
    'storyforge.iframeUrl',
    componentPlan.source && componentPlan.source.iframeUrl
      ? componentPlan.source.iframeUrl
      : '',
  )
  component.setPluginData(
    'storyforge.variantProperties',
    JSON.stringify(componentPlan.variantProperties || {}),
  )
}

function validateBundle(bundle) {
  if (!bundle || bundle.schemaVersion !== 'storyforge.sync-bundle.v1') {
    throw new Error('Invalid StoryForge sync bundle.')
  }
  if (!bundle.figmaIr || !bundle.figmaIr.componentGroups) {
    throw new Error('Sync bundle does not contain Figma IR component groups.')
  }
}

function normalizeBox(box) {
  const rawX = box && isFiniteNumber(box.x) ? box.x : 0
  const rawY = box && isFiniteNumber(box.y) ? box.y : 0
  return {
    rawX,
    rawY,
    width: Math.max(
      1,
      round(box && isFiniteNumber(box.width) ? box.width : 208),
    ),
    height: Math.max(
      1,
      round(box && isFiniteNumber(box.height) ? box.height : 56),
    ),
  }
}

function toFigmaPaints(paints, fallback) {
  const first = Array.isArray(paints) ? paints[0] : null
  const parsed = parseCssColor(first ? first.value : null)
  if (parsed && parsed.opacity !== 0) {
    const paint = { type: 'SOLID', color: parsed.color }
    if (parsed.opacity != null && parsed.opacity < 1) {
      paint.opacity = parsed.opacity
    }
    return [paint]
  }
  return fallback ? [{ type: 'SOLID', color: fallback }] : []
}

function toFigmaEffects(effects) {
  if (!Array.isArray(effects)) {
    return []
  }

  return effects
    .map((effect) => {
      if (!effect || effect.type !== 'DROP_SHADOW') {
        return null
      }
      const parsed = parseCssColor(effect.color)
      return {
        type: 'DROP_SHADOW',
        color: {
          r: parsed ? parsed.color.r : 0,
          g: parsed ? parsed.color.g : 0,
          b: parsed ? parsed.color.b : 0,
          a: parsed && parsed.opacity != null ? parsed.opacity : 0.15,
        },
        offset: {
          x: Number(effect.offset && effect.offset.x) || 0,
          y: Number(effect.offset && effect.offset.y) || 0,
        },
        radius: Number(effect.radius) || 0,
        spread: Number(effect.spread) || 0,
        visible: true,
        blendMode: 'NORMAL',
      }
    })
    .filter(Boolean)
}

async function loadPreferredTextFont() {
  const candidates = [
    { family: 'Pretendard Std Variable', style: 'Regular' },
    { family: 'Pretendard', style: 'Regular' },
    { family: 'Pretendard Std', style: 'Regular' },
    { family: 'Inter', style: 'Regular' },
  ]

  for (const font of candidates) {
    try {
      await figma.loadFontAsync(font)
      return font
    } catch (error) {
      // Try the next candidate.
    }
  }

  await figma.loadFontAsync({ family: 'Inter', style: 'Regular' })
  return { family: 'Inter', style: 'Regular' }
}

async function loadTextFontForTypography(typography) {
  const families = fontFamilyCandidates(typography.fontFamily)
  const styles = fontStyleCandidates(typography.fontWeight)

  for (const family of families) {
    for (const style of styles) {
      const font = { family, style }
      const key = `${font.family}:${font.style}`
      try {
        if (!loadedFontCache.has(key)) {
          await figma.loadFontAsync(font)
          loadedFontCache.set(key, true)
        }
        return font
      } catch (error) {
        // Try the next candidate.
      }
    }
  }

  return loadedTextFont
}

function fontFamilyCandidates(fontFamily) {
  const families = []
  const text = String(fontFamily || '')
  if (text.includes('Pretendard')) {
    families.push('Pretendard Std Variable', 'Pretendard Std', 'Pretendard')
  }
  if (text.includes('IBM Plex Sans')) {
    families.push('IBM Plex Sans')
  }
  if (text.includes('monospace') || text.includes('SFMono')) {
    families.push('SF Mono', 'Menlo')
  }
  families.push(loadedTextFont.family, 'Inter')
  return Array.from(new Set(families))
}

function fontStyleCandidates(fontWeight) {
  const weight = Number(fontWeight) || 400
  const preferred =
    weight >= 700
      ? 'Bold'
      : weight >= 600
        ? 'SemiBold'
        : weight >= 500
          ? 'Medium'
          : 'Regular'
  return Array.from(new Set([preferred, 'Regular', loadedTextFont.style]))
}

async function fetchImageBytes(src) {
  if (!src || String(src).startsWith('blob:')) {
    throw new Error('Image source is not fetchable.')
  }

  if (String(src).startsWith('data:')) {
    return dataUrlToBytes(src)
  }

  const response = await fetch(src)
  if (!response.ok) {
    throw new Error(`Image request failed: ${response.status}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

function imageSourceToSvg(src) {
  const text = String(src || '')
  if (!text.startsWith('data:image/svg+xml')) {
    return null
  }
  const commaIndex = text.indexOf(',')
  if (commaIndex === -1) {
    return null
  }
  const meta = text.slice(0, commaIndex)
  const payload = text.slice(commaIndex + 1)
  return meta.endsWith(';base64') ? atob(payload) : decodeURIComponent(payload)
}

function dataUrlToBytes(src) {
  const commaIndex = src.indexOf(',')
  if (commaIndex === -1) {
    throw new Error('Invalid data URL.')
  }
  const meta = src.slice(0, commaIndex)
  const payload = src.slice(commaIndex + 1)
  const binary = meta.endsWith(';base64')
    ? atob(payload)
    : decodeURIComponent(payload)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function nextCanvasX(page) {
  let right = 0
  for (const child of page.children) {
    if (typeof child.x === 'number' && typeof child.width === 'number') {
      right = Math.max(right, child.x + child.width)
    }
  }
  return right + 240
}

function parseCssColor(value) {
  if (!value) {
    return null
  }

  const color = String(value).trim()
  if (!color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)') {
    return { color: { r: 0, g: 0, b: 0 }, opacity: 0 }
  }

  const hex = color.match(
    /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
  )
  if (hex) {
    const raw = [3, 4].includes(hex[1].length)
      ? hex[1]
          .split('')
          .map((part) => part + part)
          .join('')
      : hex[1]
    return {
      color: {
        r: parseInt(raw.slice(0, 2), 16) / 255,
        g: parseInt(raw.slice(2, 4), 16) / 255,
        b: parseInt(raw.slice(4, 6), 16) / 255,
      },
      opacity: raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1,
    }
  }

  const rgb = color.match(/rgba?\(([^)]+)\)/)
  if (rgb) {
    const parts = parseCssColorChannels(rgb[1])
    return {
      color: {
        r: parseCssNumber(parts[0], 255) / 255,
        g: parseCssNumber(parts[1], 255) / 255,
        b: parseCssNumber(parts[2], 255) / 255,
      },
      opacity: parts[3] != null ? parseCssNumber(parts[3], 1) : 1,
    }
  }

  const srgb = color.match(/color\(\s*srgb\s+([^)]+)\)/)
  if (srgb) {
    const parts = parseCssColorChannels(srgb[1])
    return {
      color: {
        r: clamp(Number(parts[0]), 0, 1),
        g: clamp(Number(parts[1]), 0, 1),
        b: clamp(Number(parts[2]), 0, 1),
      },
      opacity: parts[3] != null ? parseCssNumber(parts[3], 1) : 1,
    }
  }

  const oklab = color.match(
    /oklab\(\s*([0-9.]+%?)\s+(-?[0-9.]+)\s+(-?[0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\s*\)/,
  )
  if (oklab) {
    const l = parseCssNumber(oklab[1], 1)
    const a = Number(oklab[2])
    const b = Number(oklab[3])
    const opacity = oklab[4] ? parseCssNumber(oklab[4], 1) : 1
    return { color: oklabToRgb(l, a, b), opacity }
  }

  const oklch = color.match(
    /oklch\(\s*([0-9.]+%?)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\s*\)/,
  )
  if (oklch) {
    const l = parseCssNumber(oklch[1], 1)
    const c = Number(oklch[2])
    const h = Number(oklch[3])
    const opacity = oklch[4] ? parseCssNumber(oklch[4], 1) : 1
    return {
      color: oklabToRgb(
        l,
        c * Math.cos((h / 180) * Math.PI),
        c * Math.sin((h / 180) * Math.PI),
      ),
      opacity,
    }
  }

  return null
}

function oklabToRgb(l, a, b) {
  const lPrime = l + 0.3963377774 * a + 0.2158037573 * b
  const mPrime = l - 0.1055613458 * a - 0.0638541728 * b
  const sPrime = l - 0.0894841775 * a - 1.291485548 * b
  const l3 = lPrime * lPrime * lPrime
  const m3 = mPrime * mPrime * mPrime
  const s3 = sPrime * sPrime * sPrime

  return {
    r: linearToSrgb(4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3),
    g: linearToSrgb(-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3),
    b: linearToSrgb(-0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3),
  }
}

function linearToSrgb(value) {
  const normalized =
    value <= 0.0031308
      ? 12.92 * value
      : 1.055 * Math.pow(value, 1 / 2.4) - 0.055
  return clamp(normalized, 0, 1)
}

function toLineHeight(value, fontSize) {
  if (typeof value === 'number') {
    return { unit: 'PIXELS', value }
  }
  const numeric = parseFloat(String(value || ''))
  if (Number.isFinite(numeric)) {
    return { unit: 'PIXELS', value: numeric }
  }
  return { unit: 'PIXELS', value: Math.round(fontSize * 1.4) }
}

function toTextAlignHorizontal(value) {
  if (value === 'center') return 'CENTER'
  if (value === 'right' || value === 'end') return 'RIGHT'
  return 'LEFT'
}

function parseCssColorChannels(value) {
  return String(value)
    .trim()
    .replace(/\s*\/\s*/, ' ')
    .split(/[,\s]+/)
    .filter(Boolean)
}

function parseCssNumber(value, percentBase) {
  const text = String(value)
  const number = parseFloat(text)
  return text.endsWith('%') ? (number / 100) * percentBase : number
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function round(value) {
  return Math.round(value * 100) / 100
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}
