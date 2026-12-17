import { Context, Service } from 'cordis'
import h from '@satorijs/element'
import { type ChatBlock, type ChatFileBlock, ModelError } from '@chatluna/ai'
import { Schema, withoutDefault } from '@chatluna/schema'
import type {} from '@chatluna/core'
import type {} from '@chatluna/ai-runtime/ops'
import { Config } from '../../config'
import { fillPrompt } from '../../service/llm'
import { GroupAnalysisResult, SummaryTopic, UserStats } from '../../types'
import { getAvatarUrl } from '../../utils'

export interface ComicOptions {
  topic?: string
  scopeKey?: string
}

export interface ComicCharacter {
  name: string
  userId?: string
  avatarIsCharacter?: boolean
  look: string
}

export interface ComicPanel {
  scene: string
  speaker?: string
  speech?: string
  caption?: string
}

export interface ComicStoryboard {
  title: string
  characters: ComicCharacter[]
  panels: ComicPanel[]
}

export interface ComicResult {
  storyboard: ComicStoryboard
  image?: ChatFileBlock
  error?: string
}

interface CastMember {
  userId: string
  name: string
  avatar?: string
}

interface TopicSelection {
  requested?: string
  selected?: SummaryTopic
  matched: SummaryTopic[]
}

const storyboardSchema = Schema.intersect([
  withoutDefault(
    Schema.args({
      title: Schema.string(),
      characters: Schema.array(
        Schema.intersect([
          withoutDefault(
            Schema.args({
              name: Schema.string(),
              userId: Schema.union([Schema.string(), Schema.number()]).optional(),
              avatarIsCharacter: Schema.boolean().optional(),
              look: Schema.string()
            }).role('')
          )
        ]).required()
      ).required(),
      panels: Schema.array(
        Schema.intersect([
          withoutDefault(
            Schema.args({
              scene: Schema.string(),
              speaker: Schema.string().optional(),
              speech: Schema.string().optional(),
              caption: Schema.string().optional()
            }).role('')
          )
        ]).required()
      ).required()
    }).role('')
  )
]).required()

const LAYOUTS: Record<number, string> = {
  1: 'a single full-page panel',
  2: 'two panels stacked vertically',
  3: 'three horizontal panels stacked vertically',
  4: 'a 2x2 grid of four panels, read left-to-right then top-to-bottom',
  6: 'a 2-column, 3-row grid of six panels, read left-to-right then top-to-bottom'
}

export class ComicService extends Service {
  static readonly inject = ['chatluna', 'chatluna_group_analysis_llm']

  private lastTopicByScope = new Map<string, string>()

  constructor(
    ctx: Context,
    public config: Config
  ) {
    super(ctx, 'chatluna_group_analysis_comic')
  }

  async createComic(result: GroupAnalysisResult, platform: string, options: ComicOptions = {}): Promise<ComicResult> {
    const selection = this.selectTopic(result, options)
    const roster = buildRoster(result.userStats, platform)
    const cast = pickCast(result, roster, selection, this.config.comicMaxCharacters)
    const model = this.config.comicTextModel || this.config.model

    const avatarCache = new Map<string, ChatFileBlock>()
    const canSeeAvatars =
      this.config.comicUseAvatars && (await this.ctx.chatluna_group_analysis_llm.supportsVision(model))
    if (canSeeAvatars) await this.prefetchAvatars(cast, avatarCache)

    const storyboard = await this.createStoryboard(
      result,
      cast,
      selection,
      model,
      canSeeAvatars ? avatarCache : undefined
    )
    if (!storyboard.panels.length) throw new Error('分镜生成结果为空。')

    const { references, skipped } = this.config.comicUseAvatars
      ? await this.loadAvatars(storyboard, cast, roster, avatarCache)
      : { references: [], skipped: [] }

    const skippedNote = skipped.length ? `（已跳过非人物头像: ${skipped.join('、')}）` : ''
    if (references.length) {
      this.ctx.logger.info(
        `群漫画已加载 ${references.length} 张头像参考图: ${references.map((item) => item.name).join('、')}${skippedNote}`
      )
    } else if (this.config.comicUseAvatars) {
      this.ctx.logger.warn(
        `群漫画已开启头像参考图，但未加载到可用头像（出场角色: ${storyboard.characters.map((c) => c.name).join('、') || '无'}）${skippedNote}`
      )
    }

    const prompt = buildDrawPrompt(storyboard, this.config, references)
    if (this.config.debug) this.ctx.logger.debug(`群漫画画图提示词:\n${prompt}`)

    try {
      return { storyboard, image: await this.draw(prompt, references) }
    } catch (error) {
      this.ctx.logger.error('群漫画出图失败:', error)
      return { storyboard, error: error instanceof Error ? error.message : String(error) }
    }
  }

  toMessage(comic: ComicResult): h[] {
    const { storyboard, image } = comic
    if (image) return [imageElement(image)]
    const lines = [`漫画出图失败${comic.error ? `（${comic.error}）` : ''}，以下是分镜：`, `《${storyboard.title}》`]
    storyboard.panels.forEach((panel, index) => {
      const parts = [`第 ${index + 1} 格`]
      if (panel.speech) parts.push(`${panel.speaker ? `${panel.speaker}：` : ''}「${panel.speech}」`)
      if (panel.caption) parts.push(`—— ${panel.caption}`)
      if (parts.length === 1) parts.push(`（${panel.scene}）`)
      lines.push(parts.join(' '))
    })
    return [h.text(lines.join('\n'))]
  }

  private selectTopic(result: GroupAnalysisResult, options: ComicOptions): TopicSelection {
    const requested = options.topic?.trim() || undefined
    if (requested) {
      const needle = requested.toLowerCase()
      const matched = result.topics.filter(
        (item) =>
          item.topic.toLowerCase().includes(needle) ||
          item.detail.toLowerCase().includes(needle) ||
          item.contributors.some((contributor) => contributor.toLowerCase().includes(needle))
      )
      return { requested, selected: matched[0], matched }
    }

    if (!result.topics.length) return { matched: [] }

    const previous = options.scopeKey ? this.lastTopicByScope.get(options.scopeKey) : undefined
    const pool =
      result.topics.length > 1 && previous ? result.topics.filter((item) => item.topic !== previous) : result.topics
    const candidates = pool.length ? pool : result.topics
    const selected = candidates[Math.floor(Math.random() * candidates.length)]

    if (options.scopeKey) {
      if (this.lastTopicByScope.size >= 200) {
        const oldest = this.lastTopicByScope.keys().next().value
        if (oldest) this.lastTopicByScope.delete(oldest)
      }
      this.lastTopicByScope.set(options.scopeKey, selected.topic)
    }

    return { selected, matched: [selected] }
  }

  private async prefetchAvatars(cast: CastMember[], cache: Map<string, ChatFileBlock>) {
    await Promise.all(
      cast.map(async (member) => {
        if (!member.avatar || cache.has(member.userId)) return
        const image = await this.fetchImage(member.avatar)
        if (image) cache.set(member.userId, image)
      })
    )
  }

  private async createStoryboard(
    result: GroupAnalysisResult,
    cast: CastMember[],
    selection: TopicSelection,
    model: string,
    avatarCache?: Map<string, ChatFileBlock>
  ): Promise<ComicStoryboard> {
    const focusTopic = buildFocusTopicInstruction(selection)
    const visibleAvatars = avatarCache ? cast.filter((member) => avatarCache.has(member.userId)) : []
    const useAvatars = this.config.comicUseAvatars && cast.some((member) => member.avatar)
    const avatarGuidance = visibleAvatars.length
      ? '下面附上了出场群友的真实头像图片，请逐个观察并在 characters 里填写 avatarIsCharacter（true/false）：' +
        '如果头像里是明确的人物、二次元角色、兽耳娘或可拟人吉祥物，avatarIsCharacter 填 true，look 用英文准确描述头像里看到的真实特征（发色、发型、瞳色、头饰/兽耳/发卡、主服装）外加本篇剧情道具，绝不要篡改头像外观；' +
        '如果头像是风景、建筑、物品、纯文字或不含人物的照片，avatarIsCharacter 填 false，look 用英文为该群友设计一套与其他群友外观明显区分开的独立漫画角色形象（发型、发色、服装、性别气质，可融入头像元素/配色），绝不要与其他群友的头像特征撞车。'
      : useAvatars
        ? '已开启群友头像参考图，画图模型会直接按群友真实头像还原人物的脸型、发色、发型、头饰/兽耳与主服装。因此 characters.look 里严禁编造或覆盖发色、发型、瞳色、头饰或主服装，只用简短英文写与本篇剧情相关的表情气质、动作状态或手持小道具（例如 "holding a tablet, smug grin, dark eye bags"）。'
        : '每个角色要在 characters 里写清外观：发型、发色、服装、标志性道具或表情，并结合其称号或聊天特点做夸张设定。'

    const topicsList = selection.matched.length ? selection.matched : result.topics
    const quotesList = selectRelevantQuotes(result.goldenQuotes, cast, selection)
    const template = this.config.promptComicStoryboard
    let promptText = fillPrompt(template, {
      panels: this.config.comicPanels,
      groupName: result.groupName,
      focusTopic,
      avatarGuidance,
      cast: cast.length ? cast.map((member) => `- ${member.name} (ID: ${member.userId})`).join('\n') : '（无）',
      topics: topicsList.length
        ? topicsList.map((topic) => `- ${topic.topic}（${topic.contributors.join('、')}）：${topic.detail}`).join('\n')
        : '（无）',
      goldenQuotes: quotesList.length
        ? quotesList.map((quote) => `- ${quote.sender}：「${quote.content}」`).join('\n')
        : '（无，请完全围绕上方话题创作）',
      userTitles: result.userTitles.length
        ? result.userTitles.map((title) => `- ${title.name}：${title.title}（${title.reason}）`).join('\n')
        : '（无）'
    })
    if (!template.includes('{focusTopic}')) promptText += `\n\n本篇漫画话题要求：\n${focusTopic}`
    if (!template.includes('{avatarGuidance}') && useAvatars) promptText += `\n\n头像参考图要求：\n${avatarGuidance}`

    let prompt: string | ChatBlock[] = promptText
    if (visibleAvatars.length && avatarCache) {
      const blocks: ChatBlock[] = [{ type: 'text', text: promptText }]
      for (const member of visibleAvatars) {
        const image = avatarCache.get(member.userId)
        if (!image) continue
        blocks.push({ type: 'text', text: `群友头像 — 昵称: ${member.name} (ID: ${member.userId}):` }, image)
      }
      prompt = blocks
    }

    const storyboard = await this.ctx.chatluna_group_analysis_llm.callYaml(
      storyboardSchema,
      prompt,
      '群漫画分镜',
      model
    )
    if (!storyboard) throw new Error(`未找到分镜模型 ${model}，请检查配置。`)

    return {
      title: storyboard.title,
      characters: storyboard.characters.map((character) => ({
        name: character.name,
        userId: character.userId === undefined ? undefined : String(character.userId),
        avatarIsCharacter: character.avatarIsCharacter,
        look: character.look
      })),
      panels: storyboard.panels.slice(0, this.config.comicPanels)
    }
  }

  private async loadAvatars(
    storyboard: ComicStoryboard,
    cast: CastMember[],
    roster: CastMember[],
    avatarCache: Map<string, ChatFileBlock>
  ): Promise<{ references: Reference[]; skipped: string[] }> {
    const pool = dedupeCast([...cast, ...roster])
    const wanted: CastMember[] = []
    const skipped: string[] = []
    for (const character of storyboard.characters) {
      if (character.avatarIsCharacter === false) {
        skipped.push(character.name)
        continue
      }
      if (wanted.length >= this.config.comicMaxCharacters) break
      const member = matchCastMember(character, pool)
      if (member?.avatar && !wanted.includes(member)) wanted.push(member)
    }

    const loaded = await Promise.all(
      wanted.map(async (member) => {
        const image = avatarCache.get(member.userId) || (await this.fetchImage(member.avatar))
        return image && { userId: member.userId, name: member.name, image }
      })
    )
    return {
      references: loaded.filter((item): item is Reference => !!item),
      skipped
    }
  }

  private async fetchImage(url: string): Promise<ChatFileBlock | undefined> {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const mediaType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/png'
        const buffer = Buffer.from(await response.arrayBuffer())
        if (!buffer.length) throw new Error('空图片响应')
        return { type: 'file', mediaType, data: { type: 'data', data: buffer.toString('base64') } }
      } catch (error) {
        if (attempt >= 2) {
          this.ctx.logger.warn(`下载头像失败，将不使用该参考图: ${url}`, error)
        }
      }
    }
  }

  private async draw(prompt: string, references: Reference[]): Promise<ChatFileBlock> {
    const images = references.map((reference) => reference.image)
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await this.ctx.chatluna.draw(prompt, {
          model: this.config.comicModel,
          size: this.config.comicSize,
          images: images.length ? images : undefined,
          timeout: { total: this.config.comicTimeout * 1000 }
        })
        const image = result.images[0]
        if (!image) throw new Error(`画图模型没有返回图片${result.text ? `：${result.text}` : ''}`)
        return image
      } catch (error) {
        if (attempt >= 2 || !ModelError.is(error) || !error.retryable) throw error
        this.ctx.logger.warn(`群漫画出图失败，正在重试（${attempt}/2）:`, error)
      }
    }
  }
}

interface Reference {
  userId: string
  name: string
  image: ChatFileBlock
}

function buildRoster(users: UserStats[], platform: string): CastMember[] {
  return users.map((user) => ({
    userId: user.userId,
    name: user.nickname,
    avatar: (platform === 'onebot' ? getAvatarUrl(user.userId) : user.avatar) || undefined
  }))
}

function dedupeCast(list: CastMember[]): CastMember[] {
  const seen = new Set<string>()
  const result: CastMember[] = []
  for (const member of list) {
    if (seen.has(member.userId)) continue
    seen.add(member.userId)
    result.push(member)
  }
  return result
}

function normalizeId(value: string | undefined): string {
  if (!value) return ''
  return value
    .replace(/^(?:id|qq)\s*[:：]\s*/i, '')
    .trim()
    .toLowerCase()
}

function normalizeName(value: string | undefined): string {
  if (!value) return ''
  return value
    .replace(/\s*[（(][^()（）]+[)）]\s*$/, '')
    .trim()
    .toLowerCase()
}

function matchCastMember(target: { userId?: string; name?: string }, pool: CastMember[]): CastMember | undefined {
  const id = normalizeId(target.userId)
  if (id) {
    const byId = pool.find((member) => normalizeId(member.userId) === id)
    if (byId) return byId
  }

  const rawName = target.name?.trim()
  if (!rawName) return undefined
  const exact = pool.find((member) => member.name === rawName || member.name.trim() === rawName)
  if (exact) return exact

  const normalized = normalizeName(rawName)
  if (!normalized) return undefined
  return pool.find((member) => normalizeName(member.name) === normalized)
}

function matchContributor(raw: string, roster: CastMember[]): CastMember | undefined {
  const paren = raw.match(/[（(]([^()（）]+)[)）]/)
  const userId = paren ? paren[1] : undefined
  return matchCastMember({ userId, name: raw }, roster)
}

function pickCast(
  result: GroupAnalysisResult,
  roster: CastMember[],
  selection: TopicSelection,
  limit: number
): CastMember[] {
  const members = new Map<string, CastMember>()
  const add = (member: CastMember | undefined) => {
    if (!member || members.has(member.userId) || members.size >= limit) return
    members.set(member.userId, member)
  }

  if (selection.requested) {
    const requestedLower = selection.requested.toLowerCase()
    const sortedByNameLength = [...roster].sort((a, b) => b.name.trim().length - a.name.trim().length)
    for (const member of sortedByNameLength) {
      const name = member.name.trim().toLowerCase()
      if ((name && requestedLower.includes(name)) || requestedLower.includes(member.userId.toLowerCase())) {
        add(member)
      }
    }
  }

  for (const topic of selection.matched) {
    for (const contributor of topic.contributors) add(matchContributor(contributor, roster))
  }

  for (const quote of result.goldenQuotes) add(matchCastMember({ name: quote.sender }, roster))
  for (const title of result.userTitles) {
    add(matchCastMember({ userId: String(title.id), name: title.name }, roster))
  }
  for (const member of roster) add(member)
  return [...members.values()]
}

function buildFocusTopicInstruction(selection: TopicSelection): string {
  if (selection.requested) {
    if (selection.matched.length) {
      return `用户指定话题：「${selection.requested}」。请紧扣该话题，结合下方匹配到的群聊讨论内容与出场群友创作。`
    }
    return `用户指定话题：「${selection.requested}」。请直接以该指定话题作为漫画核心剧情，使用下方出场群友进行演绎，不要跑题去画其他热门话题。`
  }
  if (selection.selected) {
    return `随机抽中话题：「${selection.selected.topic}」。请完全围绕该话题创作整篇漫画，不要偏题。`
  }
  return '请从下方金句、群友称号和群聊氛围中自由选取最有梗的一个主题创作。'
}

function selectRelevantQuotes(
  quotes: GroupAnalysisResult['goldenQuotes'],
  cast: CastMember[],
  selection: TopicSelection
) {
  if (!quotes.length) return []
  if (!selection.requested && !selection.matched.length) return quotes

  const castNames = new Set(cast.map((member) => normalizeName(member.name)))
  const topicText = [
    selection.requested || '',
    ...selection.matched.flatMap((item) => [item.topic, item.detail, ...item.contributors])
  ]
    .join(' ')
    .toLowerCase()

  const relevant = quotes.filter((quote) => {
    const senderMatch = castNames.has(normalizeName(quote.sender))
    if (!senderMatch) return false
    if (!selection.requested) return true
    return (
      quote.content.toLowerCase().includes(selection.requested.toLowerCase()) ||
      topicText.includes(quote.content.slice(0, 6).toLowerCase())
    )
  })
  return relevant
}

function findReferenceIndex(character: ComicCharacter, references: Reference[]): number {
  if (character.avatarIsCharacter === false) return -1
  const id = normalizeId(character.userId)
  if (id) {
    const byId = references.findIndex((reference) => normalizeId(reference.userId) === id)
    if (byId >= 0) return byId
  }
  const exact = references.findIndex(
    (reference) => reference.name === character.name || reference.name.trim() === character.name.trim()
  )
  if (exact >= 0) return exact
  const normalized = normalizeName(character.name)
  if (!normalized) return -1
  return references.findIndex((reference) => normalizeName(reference.name) === normalized)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function annotateSceneWithRefs(scene: string, labels: { name: string; tag: string }[]): string {
  let result = scene
  const ordered = [...labels].sort((a, b) => b.name.length - a.name.length)
  for (const { name, tag } of ordered) {
    if (!name.trim()) continue
    const pattern = new RegExp(escapeRegExp(name))
    if (pattern.test(result)) {
      result = result.replace(pattern, `${name} ${tag}`)
    }
  }
  return result
}

export function buildDrawPrompt(storyboard: ComicStoryboard, config: Config, references: Reference[]) {
  const count = storyboard.panels.length
  const layout = LAYOUTS[count] || `${count} panels arranged in a clean grid`
  const lines = [
    `A ${count}-panel comic page, ${layout}. Art style: ${config.comicStyle}.`,
    `At the top, a title banner with the exact Chinese text "${storyboard.title}".`
  ]

  if (references.length) {
    lines.push(
      `Reference avatars provided in exact order: ${references.map((ref, idx) => `Reference image ${idx + 1} = ${ref.name}`).join('; ')}.`
    )
  }

  lines.push('', 'Characters (keep each one visually identical across every panel; NEVER swap characters):')

  const characterTags = new Map<string, string>()
  const sceneLabels: { name: string; tag: string }[] = []

  for (const character of storyboard.characters) {
    const index = findReferenceIndex(character, references)
    if (index >= 0) {
      const tag = `[Ref ${index + 1}]`
      characterTags.set(normalizeName(character.name), tag)
      sceneLabels.push({ name: character.name, tag })
      lines.push(
        `- ${character.name} ${tag}: MUST faithfully reproduce Reference image ${index + 1} — keep their exact hair color, hairstyle, eye color, face, headwear/ears/hairclips, and outfit from Reference image ${index + 1}. Details/props: ${character.look}.`
      )
    } else if (references.length) {
      const tag = '[NO ref image]'
      characterTags.set(normalizeName(character.name), tag)
      sceneLabels.push({ name: character.name, tag })
      lines.push(
        `- ${character.name} ${tag}: Draw ONLY from this text description — DO NOT copy or borrow hair, ears, headwear, or outfit from any Reference image: ${character.look}.`
      )
    } else {
      lines.push(`- ${character.name}: ${character.look}.`)
    }
  }

  lines.push('')
  storyboard.panels.forEach((panel, index) => {
    const scene = references.length ? annotateSceneWithRefs(panel.scene, sceneLabels) : panel.scene
    const parts = [`Panel ${index + 1}: ${scene}.`]
    if (panel.speech) {
      const speakerTag = panel.speaker ? characterTags.get(normalizeName(panel.speaker)) : undefined
      const speaker = panel.speaker ? ` from ${panel.speaker}${speakerTag ? ` ${speakerTag}` : ''}` : ''
      parts.push(`Speech bubble${speaker} with the exact Chinese text "${panel.speech}".`)
    }
    if (panel.caption) parts.push(`Caption box at the bottom with the exact Chinese text "${panel.caption}".`)
    lines.push(parts.join(' '))
  })

  lines.push(
    '',
    'Clear black panel borders with white gutters, large readable speech bubbles, expressive faces, consistent character designs.',
    'STRICT RULES: render only the quoted Chinese text, exactly as written and fully legible; do not add any other text, letters, watermarks, signatures, reference tags like [Ref 1], or user IDs.'
  )
  return lines.join('\n')
}

function imageElement(image: ChatFileBlock) {
  if (image.data.type === 'url') return h.image(image.data.url)
  if (image.data.type === 'data') {
    return h.image(Buffer.from(image.data.data.replace(/^data:[^,]*,/, ''), 'base64'), image.mediaType)
  }
  throw new Error('画图模型返回了无法直接发送的图片。')
}

declare module 'cordis' {
  interface Context {
    chatluna_group_analysis_comic: ComicService
  }
}
