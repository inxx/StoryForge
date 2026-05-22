import { nowIso } from '../../core/src/index.js'

const VARIANT_AXIS_PRIORITY = ['variant', 'size', 'state', 'tone', 'disabled']

export function buildFigmaIr(manifest, snapshotsDocument = null) {
  const snapshots = new Map(
    (snapshotsDocument?.snapshots ?? []).map((snapshot) => [
      snapshot.storyId,
      snapshot,
    ]),
  )
  const groups = groupStoriesByTitle(manifest.stories)

  return {
    schemaVersion: 'storyforge.figma-ir.v1',
    generatedAt: nowIso(),
    source: manifest.source,
    snapshotStatus: snapshotsDocument?.status ?? 'missing',
    componentGroups: Array.from(groups.entries()).map(([title, stories]) =>
      buildComponentGroup(title, stories, snapshots),
    ),
  }
}

export function inferVariantProperties(story) {
  const properties = {}
  const keys = new Set([
    ...VARIANT_AXIS_PRIORITY,
    ...Object.keys(story.argTypes ?? {}),
    ...Object.keys(story.args ?? {}),
  ])

  for (const key of keys) {
    const value = story.args?.[key]
    const argType = story.argTypes?.[key]
    if (!isVariantCandidate(key, value, argType)) {
      continue
    }
    if (value !== undefined && value !== null) {
      properties[key] = String(value)
    }
  }

  return properties
}

function buildComponentGroup(title, stories, snapshots) {
  const components = stories.map((story) => {
    const snapshot = snapshots.get(story.id)
    return {
      id: story.id,
      name: story.name,
      storyId: story.id,
      source: story.source,
      variantProperties: inferVariantProperties(story),
      nodeTree: snapshot?.root
        ? toFigmaNode(snapshot.root, story.name)
        : placeholderNode(story),
    }
  })

  const variantAxes = inferVariantAxes(components, stories)
  const canCombineAsVariants = components.length > 1 && variantAxes.length > 0

  return {
    title,
    componentName: stories[0]?.componentName ?? title,
    mode: canCombineAsVariants ? 'componentSet' : 'componentGroup',
    variantAxes,
    components,
  }
}

function inferVariantAxes(components, stories) {
  const axisValues = new Map()
  const optionsByKey = new Map()

  for (const story of stories) {
    for (const [key, argType] of Object.entries(story.argTypes ?? {})) {
      if (Array.isArray(argType.options) && argType.options.length > 0) {
        optionsByKey.set(key, argType.options.map(String))
      }
    }
  }

  for (const component of components) {
    for (const [key, value] of Object.entries(component.variantProperties)) {
      if (!axisValues.has(key)) {
        axisValues.set(key, new Set())
      }
      axisValues.get(key).add(value)
    }
  }

  return Array.from(axisValues.entries())
    .filter(([, values]) => values.size > 0)
    .map(([name, values]) => ({
      name,
      values: optionsByKey.get(name) ?? Array.from(values).sort(),
    }))
    .sort((a, b) => axisSortScore(a.name) - axisSortScore(b.name))
}

function toFigmaNode(node, fallbackName = 'Layer') {
  if (node.type === 'text') {
    return {
      type: 'TEXT',
      name: 'Text',
      characters: node.text,
      box: node.box,
      style: mapStyle(node.style),
    }
  }

  const children = (node.children ?? [])
    .map((child) => toFigmaNode(child))
    .filter(Boolean)
  const base = {
    type: node.tagName === 'img' ? 'IMAGE' : 'FRAME',
    name: readableLayerName(node, fallbackName),
    tagName: node.tagName,
    attributes: node.attributes ?? {},
    svgMarkup: node.svgMarkup,
    box: node.box,
    style: mapStyle(node.style),
    children,
  }

  if (node.tagName === 'input' && node.text) {
    base.children = [
      { type: 'TEXT', name: 'Input value', characters: node.text },
    ]
  }

  return base
}

function placeholderNode(story) {
  return {
    type: 'FRAME',
    name: `${story.name} Placeholder`,
    placeholder: true,
    children: [
      {
        type: 'TEXT',
        name: 'Story label',
        characters: `${story.title} / ${story.name}`,
      },
    ],
  }
}

function mapStyle(style = {}) {
  const layoutMode =
    style.display === 'flex'
      ? style.flexDirection === 'row'
        ? 'HORIZONTAL'
        : 'VERTICAL'
      : 'NONE'
  return {
    layoutMode,
    primaryAxisAlignItems: style.justifyContent,
    counterAxisAlignItems: style.alignItems,
    itemSpacing: parsePx(style.gap),
    padding: {
      top: parsePx(style.paddingTop),
      right: parsePx(style.paddingRight),
      bottom: parsePx(style.paddingBottom),
      left: parsePx(style.paddingLeft),
    },
    fills: normalizePaint(style.backgroundColor),
    strokes: normalizePaint(style.borderTopColor),
    strokeWeight: Math.max(
      parsePx(style.borderTopWidth),
      parsePx(style.borderRightWidth),
      parsePx(style.borderBottomWidth),
      parsePx(style.borderLeftWidth),
    ),
    cornerRadius: parsePx(style.borderRadius),
    opacity: parseNumber(style.opacity, 1),
    clipsContent: style.overflow === 'hidden',
    objectFit: style.objectFit,
    effects: parseEffects(style.boxShadow),
    typography: {
      color: style.color,
      fontFamily: style.fontFamily,
      fontSize: parsePx(style.fontSize),
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
      textAlign: style.textAlign,
    },
  }
}

function isVariantCandidate(key, value, argType) {
  if (
    !VARIANT_AXIS_PRIORITY.includes(key) &&
    !Array.isArray(argType?.options)
  ) {
    return false
  }
  if (Array.isArray(argType?.options) && argType.options.length > 0) {
    return true
  }
  return ['string', 'boolean', 'number'].includes(typeof value)
}

function normalizePaint(value) {
  if (!value || value === 'rgba(0, 0, 0, 0)' || value === 'transparent') {
    return []
  }
  return [{ type: 'SOLID', value }]
}

function parseEffects(value) {
  if (!value || value === 'none') {
    return []
  }

  return splitShadowList(value).map(parseShadow).filter(Boolean)
}

function splitShadowList(value) {
  const shadows = []
  let current = ''
  let depth = 0
  for (const char of String(value)) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) {
      shadows.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  if (current.trim()) {
    shadows.push(current.trim())
  }
  return shadows
}

function parseShadow(value) {
  const shadow = String(value).trim()
  if (!shadow || shadow.includes(' inset')) {
    return null
  }

  const colorMatch = shadow.match(
    /(rgba?\([^)]+\)|#[0-9a-fA-F]{3,8}|oklch\([^)]+\)|oklab\([^)]+\)|color\([^)]+\))/,
  )
  const color = colorMatch ? colorMatch[1] : 'rgba(0, 0, 0, 0.15)'
  const lengthText = colorMatch ? shadow.replace(colorMatch[1], '') : shadow
  const lengths = lengthText.match(/-?\d*\.?\d+px/g)?.map(parsePx) ?? []
  if (lengths.length < 2) {
    return null
  }

  return {
    type: 'DROP_SHADOW',
    color,
    offset: {
      x: lengths[0],
      y: lengths[1],
    },
    radius: lengths[2] ?? 0,
    spread: lengths[3] ?? 0,
  }
}

function parsePx(value) {
  if (!value) {
    return 0
  }
  const match = String(value).match(/-?\d+(\.\d+)?/)
  return match ? Number(match[0]) : 0
}

function parseNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function groupStoriesByTitle(stories) {
  const groups = new Map()
  for (const story of stories) {
    if (!groups.has(story.title)) {
      groups.set(story.title, [])
    }
    groups.get(story.title).push(story)
  }
  return groups
}

function axisSortScore(name) {
  const index = VARIANT_AXIS_PRIORITY.indexOf(name)
  return index === -1 ? 100 : index
}

function readableLayerName(node, fallbackName) {
  if (node.attributes?.['aria-label']) {
    return node.attributes['aria-label']
  }
  if (node.attributes?.class) {
    return node.attributes.class.split(/\s+/)[0]
  }
  return node.tagName ? node.tagName.toUpperCase() : fallbackName
}
