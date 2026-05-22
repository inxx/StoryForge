import { hashObject, nowIso } from '../../core/src/index.js'

export async function captureStorySnapshots(manifest, options = {}) {
  const enabled = options.enabled !== false
  if (!enabled) {
    return skippedSnapshotDocument(
      manifest,
      'DOM snapshots were disabled for this scan.',
    )
  }

  let playwright
  try {
    playwright = await import('playwright')
  } catch {
    return skippedSnapshotDocument(
      manifest,
      'Playwright is not installed. Install it to enable iframe rendering and DOM snapshots.',
    )
  }

  const timeoutMs = Number(options.timeoutMs ?? 15000)
  const viewport = options.viewport ?? { width: 1024, height: 768 }
  const browser = await playwright.chromium.launch({ headless: true })
  const snapshots = []

  try {
    const page = await browser.newPage({ viewport })
    for (const story of manifest.stories) {
      snapshots.push(await captureOneStory(page, story, timeoutMs, viewport))
    }
  } finally {
    await browser.close()
  }

  return {
    schemaVersion: 'storyforge.dom-snapshots.v1',
    generatedAt: nowIso(),
    status: 'captured',
    source: manifest.source,
    snapshots,
  }
}

export function collectDomSnapshotInPage() {
  const root =
    document.querySelector('#storybook-root') ||
    document.querySelector('#root') ||
    document.querySelector('[data-storyforge-root]') ||
    document.body

  return {
    url: window.location.href,
    title: document.title,
    root: serializeNode(root),
  }

  function serializeNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.replace(/\s+/g, ' ').trim()
      if (!text) {
        return null
      }
      const range = document.createRange()
      range.selectNodeContents(node)
      const rect = range.getBoundingClientRect()
      const parent = node.parentElement
      const parentStyle = parent ? window.getComputedStyle(parent) : null
      return {
        type: 'text',
        text,
        box: {
          x: round(rect.x),
          y: round(rect.y),
          width: round(rect.width),
          height: round(rect.height),
        },
        style: parentStyle ? pickStyle(parentStyle) : {},
      }
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null
    }

    const element = node
    const tagName = element.tagName.toLowerCase()
    if (tagName === 'script' || tagName === 'style' || tagName === 'noscript') {
      return null
    }

    const children = Array.from(element.childNodes)
      .map(serializeNode)
      .filter(Boolean)
    const rect = element.getBoundingClientRect()
    const computed = window.getComputedStyle(element)

    const serialized = {
      type: 'element',
      tagName,
      attributes: pickAttributes(element),
      text:
        tagName === 'input' ? element.value || element.placeholder || '' : '',
      box: {
        x: round(rect.x),
        y: round(rect.y),
        width: round(rect.width),
        height: round(rect.height),
      },
      style: pickStyle(computed),
      children,
    }

    if (tagName === 'svg') {
      serialized.svgMarkup = serializeSvg(element, computed, rect)
    }

    return serialized
  }

  function pickAttributes(element) {
    const names = [
      'src',
      'alt',
      'role',
      'aria-label',
      'type',
      'placeholder',
      'href',
      'viewBox',
      'width',
      'height',
      'fill',
      'stroke',
      'stroke-width',
      'stroke-linecap',
      'stroke-linejoin',
      'stroke-dasharray',
      'd',
      'cx',
      'cy',
      'r',
      'rx',
      'ry',
      'x',
      'y',
      'x1',
      'y1',
      'x2',
      'y2',
      'points',
    ]
    const attributes = {}
    for (const name of names) {
      if (element.hasAttribute(name)) {
        attributes[name] = element.getAttribute(name)
      }
    }
    if (typeof element.className === 'string' && element.className) {
      attributes.class = element.className
    }
    return attributes
  }

  function serializeSvg(svg, computed, rect) {
    const clone = svg.cloneNode(true)
    const color = computed.color || 'rgb(23, 23, 23)'

    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(Math.max(1, round(rect.width))))
    clone.setAttribute('height', String(Math.max(1, round(rect.height))))

    for (const node of [clone, ...clone.querySelectorAll('*')]) {
      for (const attributeName of ['fill', 'stroke']) {
        if (node.getAttribute(attributeName) === 'currentColor') {
          node.setAttribute(attributeName, color)
        }
      }
      const style = node.getAttribute('style')
      if (style && style.includes('currentColor')) {
        node.setAttribute('style', style.replaceAll('currentColor', color))
      }
    }

    return clone.outerHTML
  }

  function pickStyle(style) {
    const properties = [
      'display',
      'flexDirection',
      'alignItems',
      'justifyContent',
      'gap',
      'rowGap',
      'columnGap',
      'paddingTop',
      'paddingRight',
      'paddingBottom',
      'paddingLeft',
      'marginTop',
      'marginRight',
      'marginBottom',
      'marginLeft',
      'color',
      'backgroundColor',
      'borderTopColor',
      'borderTopWidth',
      'borderRightWidth',
      'borderBottomWidth',
      'borderLeftWidth',
      'borderRadius',
      'fontFamily',
      'fontSize',
      'fontWeight',
      'lineHeight',
      'textAlign',
      'objectFit',
      'boxSizing',
      'opacity',
      'overflow',
      'boxShadow',
      'filter',
      'backgroundImage',
    ]
    return Object.fromEntries(
      properties.map((property) => [property, style[property]]),
    )
  }

  function round(value) {
    return Math.round(value * 100) / 100
  }
}

async function captureOneStory(page, story, timeoutMs, viewport) {
  try {
    await page.goto(story.source.iframeUrl, {
      waitUntil: 'domcontentloaded',
      timeout: timeoutMs,
    })
    await page
      .waitForLoadState('networkidle', { timeout: timeoutMs })
      .catch(() => undefined)
    await page.waitForSelector('#storybook-root, #root, body', {
      timeout: timeoutMs,
    })
    const snapshot = await page.evaluate(collectDomSnapshotInPage)
    return {
      storyId: story.id,
      title: story.title,
      name: story.name,
      status: 'captured',
      capturedAt: nowIso(),
      viewport,
      snapshotHash: hashObject(snapshot.root),
      ...snapshot,
    }
  } catch (error) {
    return {
      storyId: story.id,
      title: story.title,
      name: story.name,
      status: 'failed',
      capturedAt: nowIso(),
      reason: error.message,
    }
  }
}

function skippedSnapshotDocument(manifest, reason) {
  return {
    schemaVersion: 'storyforge.dom-snapshots.v1',
    generatedAt: nowIso(),
    status: 'skipped',
    reason,
    source: manifest.source,
    snapshots: [],
  }
}
