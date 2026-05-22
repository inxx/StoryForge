// Focused extractor for the 17 target stories.
// Re-uses StoryForge symlinked playwright. Opens each iframe in a fresh page,
// snapshots DOM + computed styles, and writes a single JSON keyed by storyId.

import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'

const BASE = 'http://localhost:6006'
const TARGETS = [
  'primitives-button--default',
  'primitives-button--all-variants',
  'primitives-button--all-sizes',
  'primitives-button--disabled',
  'primitives-button--loading',
  'primitives-input--text-input',
  'primitives-input--textarea-story',
  'primitives-input--native-select-story',
  'primitives-input--disabled',
  'primitives-select--default',
  'primitives-select--disabled',
  'primitives-select--with-groups',
  'primitives-dialog--dialog-story',
  'primitives-dialog--alert-dialog-story',
  'primitives-dialog--confirm',
  'primitives-table--default',
  'primitives-table--empty',
]

const PROPS = [
  'display',
  'flexDirection',
  'justifyContent',
  'alignItems',
  'gap',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'width',
  'height',
  'color',
  'backgroundColor',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderTopStyle',
  'borderTopColor',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'textAlign',
  'boxShadow',
  'opacity',
  'position',
  'zIndex',
]

async function extract(page) {
  return await page.evaluate((PROPS) => {
    const MAX_DEPTH = 10
    const MAX_CHILDREN = 200
    function nodeShape(el, depth) {
      if (depth > MAX_DEPTH) return null
      if (!(el instanceof Element)) return null
      const cs = window.getComputedStyle(el)
      const rect = el.getBoundingClientRect()
      const style = {}
      for (const k of PROPS) style[k] = cs[k]
      const role = el.getAttribute('role')
      const ariaLabel = el.getAttribute('aria-label')
      const dataState = el.getAttribute('data-state')
      const dataSlot = el.getAttribute('data-slot')
      // Inline SVG → preserve path data for lucide vector reconstruction
      let svg = null
      if (el.tagName.toLowerCase() === 'svg') {
        svg = {
          viewBox: el.getAttribute('viewBox'),
          width: el.getAttribute('width'),
          height: el.getAttribute('height'),
          strokeWidth: el.getAttribute('stroke-width') || cs.strokeWidth,
          innerHTML: el.innerHTML,
        }
      }
      const lucideClass =
        (el.getAttribute('class') || '')
          .split(/\s+/)
          .find((c) => c.startsWith('lucide-')) || null
      const childNodes = Array.from(el.childNodes).slice(0, MAX_CHILDREN)
      const children = []
      let textContent = null
      for (const c of childNodes) {
        if (c.nodeType === Node.TEXT_NODE) {
          const t = c.nodeValue
          if (t && t.trim()) {
            // Only attach direct-child text once
            if (textContent === null) textContent = ''
            textContent += t
          }
        } else if (c.nodeType === Node.ELEMENT_NODE) {
          const s = nodeShape(c, depth + 1)
          if (s) children.push(s)
        }
      }
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        className: el.getAttribute('class') || undefined,
        role: role || undefined,
        ariaLabel: ariaLabel || undefined,
        dataState: dataState || undefined,
        dataSlot: dataSlot || undefined,
        lucideClass: lucideClass || undefined,
        svg: svg || undefined,
        text:
          textContent && textContent.trim() ? textContent.trim() : undefined,
        box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        style,
      }
    }
    const root = document.getElementById('storybook-root') || document.body
    return nodeShape(root, 0)
  }, PROPS)
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const results = {
    schemaVersion: 'nova-targets.v1',
    generatedAt: new Date().toISOString(),
    base: BASE,
    stories: {},
  }
  const errors = {}
  try {
    for (const id of TARGETS) {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
      })
      const page = await context.newPage()
      const url = `${BASE}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story&shortcuts=false&singleStory=true`
      try {
        await page.goto(url, { waitUntil: 'load', timeout: 30000 })
        await page.waitForSelector('#storybook-root *, #storybook-root', {
          timeout: 15000,
        })
        // small settle delay to allow Pretendard load + async content render
        await page.waitForTimeout(800)
        const tree = await extract(page)
        // Detect text-glyph icons in tree
        let brokenIconTextNodes = 0
        const GLYPHS = new Set(['⌕', '⌄', '✓', '×', '···', '...'])
        let lucideVectorCount = 0
        const fonts = new Set()
        function walk(n) {
          if (!n) return
          if (n.text && GLYPHS.has(n.text.trim())) brokenIconTextNodes++
          if (n.lucideClass) lucideVectorCount++
          if (n.style?.fontFamily) fonts.add(n.style.fontFamily)
          ;(n.children || []).forEach(walk)
        }
        walk(tree)
        results.stories[id] = {
          status: 'captured',
          url,
          tree,
          stats: {
            brokenIconTextNodes,
            lucideVectorCount,
            fontFamilies: Array.from(fonts),
          },
        }
        console.log(
          `✓ ${id}  lucide=${lucideVectorCount}  brokenGlyph=${brokenIconTextNodes}`,
        )
      } catch (e) {
        results.stories[id] = { status: 'failed', url, error: e.message }
        errors[id] = e.message
        console.log(`✗ ${id}  ${e.message}`)
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
  // aggregate
  const fonts = new Set()
  let totalLucide = 0,
    totalGlyph = 0
  for (const id of TARGETS) {
    const s = results.stories[id]
    if (s?.status === 'captured') {
      totalLucide += s.stats.lucideVectorCount
      totalGlyph += s.stats.brokenIconTextNodes
      s.stats.fontFamilies.forEach((f) => fonts.add(f))
    }
  }
  results.aggregate = {
    totalLucideIconCandidates: totalLucide,
    totalBrokenIconTextNodes: totalGlyph,
    fontFamiliesObserved: Array.from(fonts),
  }
  writeFileSync(
    process.argv[2] || './targets.json',
    JSON.stringify(results, null, 2),
  )
  console.log('\nWritten:', process.argv[2])
  console.log('Aggregate:', JSON.stringify(results.aggregate, null, 2))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
