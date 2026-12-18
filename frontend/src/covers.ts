/**
 * Default project art: bold, flat, curvy covers in Khotta's colors, picked from the project's id so
 * every phone shows the same one. A project shows its photo instead once someone adds one.
 */

type Pal = [bg: string, a: string, b: string]

const PALETTES: Pal[] = [
  ['#2F5D8C', '#F2C14E', '#FBF5EC'], // sky blue, mustard, cream
  ['#14213D', '#FF6F59', '#FBF5EC'], // navy, coral, cream
  ['#F2C14E', '#14213D', '#FBF5EC'], // mustard, navy, cream
  ['#8FB09A', '#FBF5EC', '#14213D'], // sage, cream, navy
  ['#FF8A70', '#FBF5EC', '#14213D'], // coral, cream, navy
  ['#F3E9D8', '#2F5D8C', '#FF6F59'], // cream, sky blue, coral
  ['#5B3F7A', '#F4A6B8', '#FBF5EC'], // plum, pink, cream
  ['#2C7A7B', '#F2C14E', '#FBF5EC'], // teal, mustard, cream
]

/** Small deterministic random numbers from a seed (mulberry32). */
function rng(seed: number) {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

const W = 400
const H = 200
const f = (n: number) => Math.round(n * 10) / 10

/** A wavy line across the cover as a path, for thick rounded strokes. */
function wave(y: number, amp: number, len: number, phase: number) {
  let d = `M${f(-len + phase)} ${f(y)}`
  for (let x = -len + phase; x < W + len; x += len) d += ` q${f(len / 4)} ${f(-amp)} ${f(len / 2)} 0 t${f(len / 2)} 0`
  return d
}

type Draw = (r: () => number, p: Pal) => string

const PATTERNS: Draw[] = [
  // 1. Scallops: a band with rounded edges, top and bottom
  (r, [bg, a, b]) => {
    const rad = 16 + r() * 6
    const y1 = 70 + r() * 14, y2 = y1 + 46
    let s = `<rect width="${W}" height="${H}" fill="${bg}"/><rect y="${f(y1)}" width="${W}" height="${f(y2 - y1)}" fill="${a}"/>`
    for (let x = -rad; x < W + rad; x += rad * 2) {
      s += `<circle cx="${f(x)}" cy="${f(y1)}" r="${f(rad)}" fill="${a}"/><circle cx="${f(x + rad)}" cy="${f(y2)}" r="${f(rad)}" fill="${a}"/>`
    }
    return s + `<circle cx="${f(150 + r() * 100)}" cy="${f(y1 + 23)}" r="8" fill="${b}"/>`
  },
  // 2. Thick waves, two colors
  (r, [bg, a, b]) => {
    const len = 90 + r() * 50, amp = 26 + r() * 14, ph = r() * len
    let s = `<rect width="${W}" height="${H}" fill="${bg}"/>`
    ;[40, 95, 150, 205].forEach((y, i) => {
      s += `<path d="${wave(y, amp, len, ph + i * len * 0.25)}" fill="none" stroke="${i % 2 ? b : a}" stroke-width="26" stroke-linecap="round"/>`
    })
    return s
  },
  // 3. Diagonal capsules
  (r, [bg, a, b]) => {
    let s = `<rect width="${W}" height="${H}" fill="${bg}"/><g transform="rotate(-28 200 100)">`
    let row = 0
    for (let y = -80; y < 300; y += 34, row++) {
      let x = 20 + r() * 40 - (row % 2) * 30
      while (x < 380) {
        const w = 50 + r() * 70
        s += `<rect x="${f(x)}" y="${y}" width="${f(w)}" height="22" rx="11" fill="${(row + Math.floor(x / 90)) % 3 === 0 ? b : a}"/>`
        x += w + 16 + r() * 14
      }
    }
    return s + '</g>'
  },
  // 4. Rainbow arcs from the bottom
  (r, [bg, a, b]) => {
    const cx = 120 + r() * 160
    let s = `<rect width="${W}" height="${H}" fill="${bg}"/>`
    const colors = [a, b, a, bg, a, b]
    for (let i = 0; i < 6; i++) {
      const rad = 190 - i * 30
      s += `<circle cx="${f(cx)}" cy="${H + 10}" r="${rad}" fill="${colors[i]}"/>`
    }
    return s
  },
  // 5. One big squiggle and a few dots
  (r, [bg, a, b]) => {
    const y = 80 + r() * 40, amp = 50 + r() * 20, len = 120 + r() * 40
    let s = `<rect width="${W}" height="${H}" fill="${bg}"/>`
    s += `<path d="${wave(y, amp, len, r() * len)}" fill="none" stroke="${a}" stroke-width="34" stroke-linecap="round"/>`
    for (let i = 0; i < 7; i++) s += `<circle cx="${f(r() * W)}" cy="${f(r() * H)}" r="${f(5 + r() * 6)}" fill="${b}"/>`
    return s
  },
  // 6. Polka grid, offset rows
  (r, [bg, a, b]) => {
    const gap = 46 + r() * 12, rad = gap * 0.3
    let s = `<rect width="${W}" height="${H}" fill="${bg}"/>`
    let row = 0
    for (let y = -gap / 2; y < H + gap; y += gap * 0.8, row++) {
      for (let x = (row % 2) * gap / 2 - gap; x < W + gap; x += gap) {
        s += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rad)}" fill="${(Math.round(x / gap) + row) % 5 === 0 ? b : a}"/>`
      }
    }
    return s
  },
  // 7. Rolling hills
  (r, [bg, a, b]) => {
    let s = `<rect width="${W}" height="${H}" fill="${bg}"/>`
    s += `<circle cx="${f(160 + r() * 80)}" cy="${f(50 + r() * 20)}" r="22" fill="${b}"/>`
    const layer = (base: number, col: string) => {
      const p = r() * 120
      return `<path d="M0 ${H} L0 ${base} C${f(80 + p)} ${base - 60} ${f(160 + p)} ${base + 40} ${f(260 + p / 2)} ${base - 10} S${W} ${base - 40} ${W} ${base} L${W} ${H}Z" fill="${col}"/>`
    }
    return s + layer(120, a) + layer(160, b) + layer(190, a)
  },
  // 8. Sun over waves
  (r, [bg, a, b]) => {
    let s = `<rect width="${W}" height="${H}" fill="${bg}"/>`
    s += `<circle cx="${f(160 + r() * 80)}" cy="${f(80 + r() * 15)}" r="${f(36 + r() * 8)}" fill="${b}"/>`
    const len = 80 + r() * 30
    s += `<path d="${wave(140, 18, len, r() * len)} L${W + len} ${H + 20} L${-len} ${H + 20}Z" fill="${a}"/>`
    return s + `<path d="${wave(172, 14, len * 0.8, r() * len)}" fill="none" stroke="${bg}" stroke-width="8" stroke-linecap="round"/>`
  },
]

export const COVER_COUNT = PATTERNS.length * PALETTES.length

/** The cover's SVG markup. Same id, same cover, everywhere. */
export function coverSvg(id: number) {
  const r = rng(id * 2654435761)
  // Steps of 3 and 5 through 8 choices: projects made one after another never share a pattern or colors,
  // and the pattern shifts every 8 projects so the pairs don't repeat for 64 projects.
  const pattern = PATTERNS[(id * 3 + Math.floor(id / PATTERNS.length)) % PATTERNS.length]
  const palette = PALETTES[(id * 5 + 1) % PALETTES.length]
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 0 200 200" preserveAspectRatio="xMidYMid slice">${pattern(r, palette)}</svg>`
}

const cache = new Map<number, string>()

/** A data URL for <img src>, cached per project. */
export function projectCover(id: number) {
  let url = cache.get(id)
  if (!url) {
    url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(coverSvg(id))}`
    cache.set(id, url)
  }
  return url
}

/** The cover's main color, for a project's color bar (navy follows the theme so it shows in dark). */
export function coverColor(id: number) {
  const pal = PALETTES[(id * 5 + 1) % PALETTES.length]
  const c = pal.find((x) => !['#FBF5EC', '#F3E9D8'].includes(x)) || pal[0]
  return c === '#14213D' ? 'var(--tint)' : c
}
