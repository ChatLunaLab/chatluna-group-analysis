import { existsSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import type { ComicTheme, ComicThemeSetting } from './types'

export const DEFAULT_COMIC_STYLE =
  'Japanese manga style, clean line art, cel shading, soft pastel colors, cute chibi-leaning proportions, comedic exaggerated expressions'

export const DEFAULT_COMIC_LAYOUT =
  'Clear black panel borders with white gutters, large readable speech bubbles, expressive faces, consistent character designs.'

const BUILTIN_THEMES: ComicTheme[] = [
  {
    id: 'manga',
    name: '日系彩漫',
    description: '明亮柔彩日系四格漫画、清晰黑框白沟槽、圆润云朵对白气泡与粉彩旁白条（方图 2x2）。',
    aliases: ['日漫', '彩漫', '日系', '经典', 'classic', 'anime'],
    defaultSize: '1024x1024',
    panelLayout: 'grid',
    artStyle:
      'modern vibrant Japanese slice-of-life comedy manga illustration, clean dark ink outlines, bright cel shading, soft pastel-warm color palette, cute expressive chibi-leaning anime proportions, lively comedic reactions',
    layoutRules:
      'Clean crisp black panel borders with neat white gutters, rounded pastel cream title banner at the top, adorable soft-rounded white cloud speech bubbles with clear pointer tails, and slim pastel rounded caption strips at panel bottoms.',
    storyboardTone: '采用轻松明快的日系日常吐槽漫节奏，表情夸张生动，动作干脆有喜感，适合放大群友日常反差与接梗。',
    referenceImage: 'manga/reference.webp'
  },
  {
    id: 'yonkoma',
    name: '萌系猫娘竖四格',
    description: '竖屏单栏纵向四格（芳文社萌系轻漫风）、清透粉彩赛璐璐、猫耳萌系氛围与俏皮云朵气泡（竖图）。',
    aliases: ['猫娘', '四格', '竖四格', '芳文社', '萌系', 'nekomimi', 'catgirl', '4koma'],
    defaultSize: '1024x1536',
    panelLayout: 'vertical',
    artStyle:
      'ultra-cute moe Japanese 4-koma (Kirara slice-of-life) anime comedy illustration, crisp clean ink outlines, luminous pastel cel shading, soft blush, sparkling expressive anime eyes, adorable kemonomimi / catgirl aesthetic touches for characters without fixed avatar traits, cute chibi comedic reactions, tiny decorative paw-print and sparkle accents outside borders',
    layoutRules:
      'Tall vertical single-column 4-koma comic page with wide horizontal panels stacked cleanly from top to bottom on soft pastel-cream paper, cute rounded pastel-pink and cream ribbon title banner at top, fluffy rounded white speech bubbles with clear pointer tails, and slim pastel caption pills at panel bottom corners.',
    storyboardTone:
      '采用轻快软萌的芳文社竖版四格起承转合节奏（第1格起势、第2格推进、第3格转折/炸毛、第4格萌系抖包袱）；对无固定头像的角色可融入猫耳、兽耳等萌系二次元设计，有头像的角色严格忠实于其真实头像。',
    referenceImage: 'yonkoma/reference.webp'
  },
  {
    id: 'webtoon',
    name: '二次元全彩分镜',
    description: '竖屏不规则动态分镜、高完成度二次元动漫厚涂/通透赛璐璐、大格特写与现代渐变标题条（竖图）。',
    aliases: ['条漫', '全彩', '二次元', '彩页', '动态分镜', 'anthology', 'galgame'],
    defaultSize: '1024x1536',
    panelLayout: 'dynamic',
    artStyle:
      'high-polish modern Japanese anime anthology / promotional comic illustration, clean luminous cel shading, soft cinematic rim lighting, crisp colored linework, rich vibrant sky-blue, sakura-pink, and warm golden accents, expressive anime character art with dynamic camera angles',
    layoutRules:
      'Tall vertical dynamic comic page with varied-size asymmetrical panels (wide bright opening panel, energetic side-by-side or slanted mid panels, and a dramatic larger climax panel at bottom), sleek modern rounded gradient title banner at top, clean white rounded speech bubbles with crisp outlines, and subtle translucent tinted caption strips.',
    storyboardTone:
      '充分利用竖屏不规则分镜的镜头张力：交替安排宽景开场、斜切吐槽特写与收尾大格爆发，画面像现代二次元游戏官方宣传四格/轻漫一样精致生动。',
    referenceImage: 'webtoon/reference.webp'
  },
  {
    id: 'doujin',
    name: '黑白日漫同人',
    description: '竖屏黑白网点日漫单页分镜、G笔墨线、斜切破格张力与集中线效果（竖图）。',
    aliases: ['黑白', '日漫同人', '同人', '黑白漫', '网点', '少年漫', 'monochrome', 'bw'],
    defaultSize: '1024x1536',
    panelLayout: 'dynamic',
    artStyle:
      'authentic Japanese black-and-white doujinshi / comedy manga page, crisp G-pen ink linework, rich halftone screentone shading, dramatic speedlines and impact starbursts, pure black ink, white paper, and gray screentone dots ONLY (no color), expressive anime comedy reactions',
    layoutRules:
      'Tall vertical asymmetrical Japanese manga page mixing wide panels, energetic slanted diagonal cuts, and slight character pop-out across crisp white gutters, monochrome manga chapter header box at top, classic clean white hand-drawn manga speech balloons, and crisp ink-bordered monochrome narration boxes.',
    storyboardTone:
      '发挥传统黑白日漫的喜剧分镜表现力：善用震惊特写、集中线、吐槽大头、斜切反打与反差留白，节奏紧凑有冲击力。',
    referenceImage: 'doujin/reference.webp'
  },
  {
    id: 'scrapbook',
    name: '手账拍立得',
    description: '暖米色方格手账纸底、拍立得宽白边相纸、半透明和纸胶带与便利贴对白（方图）。',
    aliases: ['手账', '拍立得', '日记', 'polaroid', 'diary'],
    defaultSize: '1024x1024',
    panelLayout: 'grid',
    artStyle:
      'cozy Japanese Hobonichi scrapbook spread, warm cream dot-grid notebook paper background, bright and clean slice-of-life anime illustration inside each Polaroid photo, soft delicate linework, sunny pastel watercolor-cel tones',
    layoutRules:
      'Arrange panels as Polaroid photo frames with classic wide white bottom margins on flat warm cream dot-grid paper, gently tilted by 1-2 degrees, pinned with translucent pastel washi tape strips at the top edge. Use flat pastel-yellow or sakura-pink sticky notes with tiny drawn arrows for speech bubbles, and write bottom captions cleanly on the wide white Polaroid bottom margin. Keep tape and stickers strictly on outer margins, never covering faces or text.',
    storyboardTone: '以温馨治愈的日常手账拍立得视角记录群聊趣事，画面多用桌面半身、生活化特写与互动瞬间，自然松弛。',
    referenceImage: 'scrapbook/reference.webp'
  },
  {
    id: 'newspaper',
    name: '复古报刊四格',
    description: '暖旧新闻纸纹理、复古四色网点印刷、手绘蘸水笔黑线与经典报刊漫画框（方图）。',
    aliases: ['报纸', '报刊', '复古', 'newsprint', 'vintage'],
    defaultSize: '1024x1024',
    panelLayout: 'grid',
    artStyle:
      'classic vintage Sunday newspaper comic strip printed on warm aged off-white newsprint paper, subtle paper fibers, retro four-color halftone Ben-Day dot texture, confident hand-inked dip-pen black outlines, muted teal, coral red, mustard yellow, warm cream, and ink black palette',
    layoutRules:
      'Classic double-ruled vintage newspaper comic masthead banner at the top, crisp hand-ruled rectangular black panel borders with slightly worn ink edges, classic off-white hand-drawn oval speech balloons, and pale mustard-yellow rectangular narrative caption boxes at panel bottoms.',
    storyboardTone:
      '用带点冷幽默和机智讽刺的复古报刊连环漫画节奏讲故事，镜头利落、肢体语言夸张鲜明，结尾留足抖包袱空间。',
    referenceImage: 'newspaper/reference.webp'
  },
  {
    id: 'pixel',
    name: '像素 RPG 日志',
    description: '16-bit 日式 RPG 像素美术、Q 版像素精灵、复古游戏对白窗口与黑金任务栏（方图）。',
    aliases: ['像素', 'rpg', '游戏', 'pixel_rpg', '16bit'],
    defaultSize: '1024x1024',
    panelLayout: 'grid',
    artStyle:
      'detailed 16-bit SNES/GBA JRPG pixel art comic page, crisp distinct pixel clusters, stepped pixel outlines, rich limited retro color ramps, subtle pixel dithering, adorable chibi pixel character sprites, unified pixel scale across characters and backgrounds',
    layoutRules:
      'Ornate dark-indigo and pixel-gold beveled window frames separating panels, pixel-art gold-bordered RPG quest title header at top, classic dark-blue translucent beveled RPG dialogue windows with crisp white pixel borders for speech bubbles, and slim black-and-gold pixel status strips at panel bottoms.',
    storyboardTone:
      '把群聊日常包装成轻松可爱的 16-bit RPG 支线冒险日志（例如翻道具、接委托、遇到怪事、属性波动），但保留真实群聊事实，不强行改成打怪战斗。',
    referenceImage: 'pixel/reference.webp'
  },
  {
    id: 'noir',
    name: '黑色侦探漫画',
    description: '高反差黑白炭灰电影光影、百叶窗明暗、克制猩红/暖棕点缀与硬派案件框（方图）。',
    aliases: ['侦探', '黑色电影', 'detective', 'film_noir'],
    defaultSize: '1024x1024',
    panelLayout: 'grid',
    artStyle:
      'cinematic Japanese film noir detective graphic novel illustration, dramatic chiaroscuro lighting, venetian-blind shadow stripes, crisp ink crosshatching, subtle film grain, desaturated charcoal, deep ink black, cool silver-gray highlights with selective muted crimson-red and warm amber desk-lamp accents',
    layoutRules:
      'Bold black ink panel borders with dark charcoal gutters, stark noir title bar with thin cream rule at top, sharp hand-inked off-white angular speech balloons, and low-saturation sepia-tan case-file caption strips at panel bottoms. Keep faces, hands, and text brightly lit and clearly legible.',
    storyboardTone:
      '采用冷面硬派侦探独白与电影感明暗镜头，用一本正经的“查案/推理”反差感来演绎群友日常吐槽，制造高级冷幽默。',
    referenceImage: 'noir/reference.webp'
  },
  {
    id: 'cyberpunk',
    name: '赛博全息日志',
    description: '深空霓虹夜景、青/品红轮廓光、切角金属分格与半透明全息 HUD 对白框（方图）。',
    aliases: ['赛博', '赛博朋克', '科幻', 'hud', 'cyber'],
    defaultSize: '1024x1024',
    panelLayout: 'grid',
    artStyle:
      'sleek high-contrast cyberpunk anime illustration, sharp crisp linework, neon noir night lighting, deep midnight navy and dark slate palette lit by glowing electric cyan, hot magenta, and acid-amber rim lights',
    layoutRules:
      'Chamfered angular panel borders separated by dark metallic slate-black gutters with fine glowing circuit trim, slim angular holographic HUD title header with cyan corner brackets, semi-transparent dark-cyan holographic HUD speech windows with crisp bright borders, and narrow dark terminal status strips at panel bottoms. Keep HUD lines subtle and never obscure faces or text.',
    storyboardTone:
      '以未来都市全息终端与街头霓虹氛围包装群聊话题（操作全息屏、调试设备、雨夜街头互动等），保留真实事件与幽默吐槽，不强行改写成暴力枪战。',
    referenceImage: 'cyberpunk/reference.webp'
  }
]

class ComicThemeRegistry {
  private themes = new Map<string, ComicTheme>()

  constructor() {
    for (const theme of BUILTIN_THEMES) this.register(theme)
  }

  register(theme: ComicTheme) {
    this.themes.set(theme.id, theme)
  }

  ids(): string[] {
    return [...this.themes.keys()]
  }

  list(): ComicTheme[] {
    return [...this.themes.values()]
  }

  get(id: string): ComicTheme | undefined {
    return this.themes.get(id)
  }

  match(query: string): ComicTheme | undefined {
    const needle = query.trim().toLowerCase()
    if (!needle) return undefined
    const direct = this.themes.get(needle)
    if (direct) return direct
    return this.list().find(
      (theme) => theme.name.toLowerCase() === needle || theme.aliases?.some((alias) => alias.toLowerCase() === needle)
    )
  }

  getSafe(id?: string): ComicTheme {
    return (id && this.themes.get(id)) || this.themes.get('manga')
  }

  resolve(
    setting: ComicThemeSetting | string | undefined,
    options: {
      customStyle?: string
      customReference?: string
      excludeId?: string
    } = {}
  ): ComicTheme {
    const normalized = setting?.trim().toLowerCase() || 'manga'
    if (normalized === 'custom' || normalized === '自定义') {
      return {
        id: 'custom',
        name: '自定义风格',
        description: '使用配置中的自定义画风描述与参考图。',
        defaultSize: '1024x1024',
        panelLayout: 'grid',
        artStyle: options.customStyle?.trim() || DEFAULT_COMIC_STYLE,
        layoutRules: DEFAULT_COMIC_LAYOUT,
        referenceImage: options.customReference?.trim() || undefined
      }
    }
    if (normalized === 'random' || normalized === '随机') {
      const all = this.list()
      const pool = all.length > 1 && options.excludeId ? all.filter((item) => item.id !== options.excludeId) : all
      const candidates = pool.length ? pool : all
      return candidates[Math.floor(Math.random() * candidates.length)] || this.getSafe('manga')
    }
    return this.match(normalized) || this.getSafe('manga')
  }
}

export const comicThemeRegistry = new ComicThemeRegistry()

let cachedComicResourcesDir: string | undefined

export function getComicResourcesDir(): string {
  if (cachedComicResourcesDir) return cachedComicResourcesDir
  let current = path.dirname(fileURLToPath(import.meta.url))
  for (let depth = 0; depth < 6; depth++) {
    const candidate = path.resolve(current, 'resources', 'comic')
    if (existsSync(candidate)) {
      cachedComicResourcesDir = candidate
      return candidate
    }
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../resources/comic')
}

export type ThemeReferenceSource = { type: 'url'; url: string } | { type: 'file'; path: string }

export function resolveThemeReference(
  reference: string | undefined,
  options: { builtin?: boolean; baseDir?: string } = {}
): ThemeReferenceSource | undefined {
  const raw = reference?.trim()
  if (!raw) return undefined
  if (/^https?:\/\//i.test(raw)) return { type: 'url', url: raw }
  if (path.isAbsolute(raw)) return { type: 'file', path: raw }
  if (options.builtin) return { type: 'file', path: path.resolve(getComicResourcesDir(), raw) }
  if (options.baseDir) return { type: 'file', path: path.resolve(options.baseDir, raw) }
  return { type: 'file', path: path.resolve(getComicResourcesDir(), raw) }
}

export type { BuiltinComicThemeId, ComicPanelLayout, ComicTheme, ComicThemeSetting } from './types'
