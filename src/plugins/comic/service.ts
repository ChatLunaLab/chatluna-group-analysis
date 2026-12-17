import { Context, Service } from 'cordis'
import h from '@satorijs/element'
import { type ChatFileBlock, ModelError } from '@chatluna/ai'
import { Schema, withoutDefault } from '@chatluna/schema'
import type {} from '@chatluna/core'
import type {} from '@chatluna/ai-runtime/ops'
import { Config } from '../../config'
import { fillPrompt } from '../../service/llm'
import { GroupAnalysisResult, UserStats } from '../../types'
import { getAvatarUrl } from '../../utils'

export interface ComicCharacter {
  name: string
  userId?: string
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

  constructor(
    ctx: Context,
    public config: Config
  ) {
    super(ctx, 'chatluna_group_analysis_comic')
  }

  async createComic(result: GroupAnalysisResult, platform: string): Promise<ComicResult> {
    const cast = this.pickCast(result, platform)
    const storyboard = await this.createStoryboard(result, cast)
    if (!storyboard.panels.length) throw new Error('分镜生成结果为空。')

    const references = this.config.comicUseAvatars ? await this.loadAvatars(storyboard, cast) : []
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

  private pickCast(result: GroupAnalysisResult, platform: string): CastMember[] {
    const members = new Map<string, CastMember>()
    const add = (user: Pick<UserStats, 'userId' | 'nickname' | 'avatar'>) => {
      if (members.has(user.userId) || members.size >= this.config.comicMaxCharacters) return
      const avatar = platform === 'onebot' ? getAvatarUrl(user.userId) : user.avatar
      members.set(user.userId, { userId: user.userId, name: user.nickname, avatar: avatar || undefined })
    }

    const byName = new Map(result.userStats.map((user) => [user.nickname, user]))
    for (const quote of result.goldenQuotes) {
      const user = byName.get(quote.sender)
      if (user) add(user)
    }
    for (const title of result.userTitles) {
      const user = result.userStats.find((item) => item.userId === String(title.id)) || byName.get(title.name)
      if (user) add(user)
    }
    for (const user of result.userStats) add(user)
    return [...members.values()]
  }

  private async createStoryboard(result: GroupAnalysisResult, cast: CastMember[]): Promise<ComicStoryboard> {
    const prompt = fillPrompt(this.config.promptComicStoryboard, {
      panels: this.config.comicPanels,
      groupName: result.groupName,
      cast: cast.length ? cast.map((member) => `- ${member.name} (ID: ${member.userId})`).join('\n') : '（无）',
      topics: result.topics.length
        ? result.topics
            .map((topic) => `- ${topic.topic}（${topic.contributors.join('、')}）：${topic.detail}`)
            .join('\n')
        : '（无）',
      goldenQuotes: result.goldenQuotes.length
        ? result.goldenQuotes.map((quote) => `- ${quote.sender}：「${quote.content}」`).join('\n')
        : '（无）',
      userTitles: result.userTitles.length
        ? result.userTitles.map((title) => `- ${title.name}：${title.title}（${title.reason}）`).join('\n')
        : '（无）'
    })
    const model = this.config.comicTextModel || this.config.model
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
        look: character.look
      })),
      panels: storyboard.panels.slice(0, this.config.comicPanels)
    }
  }

  private async loadAvatars(storyboard: ComicStoryboard, cast: CastMember[]): Promise<Reference[]> {
    const byId = new Map(cast.map((member) => [member.userId, member]))
    const byName = new Map(cast.map((member) => [member.name, member]))
    const wanted = storyboard.characters
      .map((character) => (character.userId && byId.get(character.userId)) || byName.get(character.name))
      .filter((member, index, list): member is CastMember => !!member?.avatar && list.indexOf(member) === index)

    const loaded = await Promise.all(
      wanted.map(async (member) => {
        const image = await this.fetchImage(member.avatar)
        return image && { name: member.name, image }
      })
    )
    return loaded.filter((item): item is Reference => !!item)
  }

  private async fetchImage(url: string): Promise<ChatFileBlock | undefined> {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const mediaType = response.headers.get('content-type')?.split(';')[0] || 'image/png'
      const data = Buffer.from(await response.arrayBuffer()).toString('base64')
      return { type: 'file', mediaType, data: { type: 'data', data } }
    } catch (error) {
      this.ctx.logger.warn(`下载头像失败，将不使用该参考图: ${url}`, error)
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
  name: string
  image: ChatFileBlock
}

export function buildDrawPrompt(storyboard: ComicStoryboard, config: Config, references: Reference[]) {
  const count = storyboard.panels.length
  const layout = LAYOUTS[count] || `${count} panels arranged in a clean grid`
  const lines = [
    `A ${count}-panel comic page, ${layout}. Art style: ${config.comicStyle}.`,
    `At the top, a title banner with the exact Chinese text "${storyboard.title}".`,
    '',
    'Characters (keep each one identical across every panel):'
  ]

  for (const character of storyboard.characters) {
    const index = references.findIndex((reference) => reference.name === character.name)
    const reference =
      index < 0
        ? ''
        : ` Reference image ${index + 1} is this character's avatar: match the face, hairstyle, hair color and signature outfit or accessories, and turn it into a comic character; use it for identity only, not for pose or background.`
    lines.push(`- ${character.name}: ${character.look}.${reference}`)
  }

  lines.push('')
  storyboard.panels.forEach((panel, index) => {
    const parts = [`Panel ${index + 1}: ${panel.scene}.`]
    if (panel.speech) {
      const speaker = panel.speaker ? ` from ${panel.speaker}` : ''
      parts.push(`Speech bubble${speaker} with the exact Chinese text "${panel.speech}".`)
    }
    if (panel.caption) parts.push(`Caption box at the bottom with the exact Chinese text "${panel.caption}".`)
    lines.push(parts.join(' '))
  })

  lines.push(
    '',
    'Clear black panel borders with white gutters, large readable speech bubbles, expressive faces, consistent character designs.',
    'STRICT RULES: render only the quoted Chinese text, exactly as written and fully legible; do not add any other text, letters, watermarks, signatures or user IDs.'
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
