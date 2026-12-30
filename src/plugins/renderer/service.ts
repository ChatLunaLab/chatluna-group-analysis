import { Context, Service } from 'cordis'
import type {} from '@cordisjs/fs'
import type { Puppeteer } from 'chatluna-plugin-puppeteer'
import { loggerOf, resolveDataPath } from '@chatluna/utils'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import { Config } from '../../config'
import { GroupAnalysisResult, UserPersonaProfile } from '../../types'
import { skinRegistry, type SkinRenderer } from './skins'

type Page = Awaited<ReturnType<Context['puppeteer']['page']>>

const FALLBACK_AVATAR = 'https://cravatar.cn/avatar/00000000000000000000000000000000?d=mp'

export class RendererService extends Service {
  static inject = ['puppeteer', 'std:fs']

  private templateDir: string
  private skinSyncTasks = new Map<string, Promise<void>>()

  constructor(
    ctx: Context,
    public config: Config
  ) {
    super(ctx, 'chatluna:group_analysis_renderer')
    this.templateDir = resolveDataPath(ctx, undefined, 'group_analysis')
  }

  async renderGroupAnalysisToPdf(data: GroupAnalysisResult): Promise<Buffer> {
    const renderer = skinRegistry.resolve(this.config.skin)
    const values = await this.createGroupValues(data, this.getTheme(this.config.theme), renderer)
    return this.renderPage(renderer.id, 'template_group.html', values, async (page) =>
      Buffer.from(await page.pdf({ format: 'A4' }))
    )
  }

  async renderGroupAnalysis(data: GroupAnalysisResult): Promise<Buffer> {
    const renderer = skinRegistry.resolve(this.config.skin)
    const values = await this.createGroupValues(data, this.getTheme(this.config.theme), renderer)
    return this.renderPage(renderer.id, 'template_group.html', values, (page) =>
      this.screenshot(page, renderer.containerSelector)
    )
  }

  async renderUserPersona(data: UserPersonaProfile, username: string, avatar: string | undefined): Promise<Buffer> {
    const renderer = skinRegistry.resolve(this.config.skin)
    const values = {
      avatar: await this.imageToBase64(avatar || FALLBACK_AVATAR),
      username,
      analysisDate: data.analysisDate || '暂无记录',
      summary: data.summary || '暂无摘要',
      keyTraits: renderer.formatTags(data.keyTraits),
      interests: renderer.formatTags(data.interests),
      communicationStyle: data.communicationStyle || '暂无记录',
      evidence: renderer.formatEvidence(data.evidence),
      theme: this.getTheme(this.config.theme)
    }
    return this.renderPage(renderer.id, 'template_user.html', values, (page) =>
      this.screenshot(page, renderer.containerSelector)
    )
  }

  async [Service.init]() {
    const skins = this.config.skin === 'random' ? skinRegistry.ids() : [skinRegistry.getSafe(this.config.skin).id]
    await Promise.all(skins.map((skin) => this.ensureSkinTemplates(skin)))
  }

  private ensureSkinTemplates(skin: string) {
    let task = this.skinSyncTasks.get(skin)
    if (!task) {
      task = this.syncSkinTemplates(skin).catch((error) => {
        this.skinSyncTasks.delete(skin)
        throw error
      })
      this.skinSyncTasks.set(skin, task)
    }
    return task
  }

  private async syncSkinTemplates(skin: string) {
    const dirname = path.dirname(fileURLToPath(import.meta.url))
    const source = path.resolve(dirname, '../resources', skin)
    const destination = path.resolve(this.templateDir, skin)

    await this.ctx.std.fs.mkdir(destination, { recursive: true })
    await this.ctx.std.fs.copy(source, destination, { recursive: true })

    const removals: Promise<void>[] = []
    for await (const entry of this.ctx.std.fs.readdir(destination)) {
      if (entry.name.endsWith('.html') && !entry.name.startsWith('template')) {
        removals.push(this.ctx.std.fs.remove(path.resolve(destination, entry.name), { force: true }))
      }
    }
    await Promise.all(removals)
  }

  private async createGroupValues(data: GroupAnalysisResult, theme: string, renderer: SkinRenderer) {
    const users = data.userStats
    const randomUser = users.length ? users[Math.floor(Math.random() * users.length)] : undefined
    const avatar = randomUser && randomUser.avatar ? randomUser.avatar : FALLBACK_AVATAR

    return {
      groupName: data.groupName,
      analysisDate: data.analysisDate,
      totalMessages: String(data.totalMessages),
      totalParticipants: String(data.totalParticipants),
      totalChars: String(data.totalChars),
      mostActivePeriod: data.mostActivePeriod,
      emojiCount: String(data.emojiCount || 0),
      userStats: renderer.formatUserStats(users),
      topics: renderer.formatTopics(data.topics || []),
      userTitles: renderer.formatUserTitles(data.userTitles || []),
      activeHoursChart: renderer.generateActiveHoursChart(data.activeHoursData || {}),
      goldenQuotes: renderer.formatGoldenQuotes(data.goldenQuotes || []),
      theme,
      dynamicAvatarUrl: await this.imageToBase64(avatar)
    }
  }

  private async renderPage<T>(
    skin: string,
    templateName: string,
    values: Record<string, string>,
    action: (page: Page) => Promise<T>
  ): Promise<T> {
    await this.ensureSkinTemplates(skin)
    const directory = path.resolve(this.templateDir, skin)
    const template = await this.ctx.std.fs.file(path.resolve(directory, templateName)).text()
    const output = path.resolve(directory, `${Math.random().toString(36).slice(2, 15)}.html`)
    await this.ctx.std.fs.file(output).write(renderTemplate(template, values))

    let page: Page | undefined
    try {
      page = await this.ctx.puppeteer.page()
      await page.goto(pathToFileURL(output).href, {
        waitUntil: 'domcontentloaded'
      })
      await page.evaluate(() => document.fonts.ready)
      return await action(page)
    } finally {
      await Promise.allSettled([
        page ? page.close() : Promise.resolve(),
        this.ctx.std.fs.remove(output, { force: true })
      ])
    }
  }

  private async screenshot(page: Page, selector: string) {
    const element = await page.$(selector)
    if (!element) throw new Error(`无法在渲染的 HTML 中找到 ${selector} 元素。`)
    return Buffer.from(await element.screenshot())
  }

  private getTheme(theme: Config['theme']) {
    if (theme !== 'auto') return theme
    const hour = new Date().getHours()
    return hour >= 19 || hour < 6 ? 'dark' : 'light'
  }

  private async imageToBase64(url: string) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(10000)
      })
      if (!response.ok) throw new Error(`Failed to fetch image: ${response.statusText}`)
      const contentType = response.headers.get('content-type') || 'image/png'
      const base64 = Buffer.from(await response.arrayBuffer()).toString('base64')
      return `data:${contentType};base64,${base64}`
    } catch (error) {
      loggerOf(this.ctx).warn(`图片转换 Base64 失败: ${url}`, error)
      return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    }
  }
}

function renderTemplate(template: string, data: Record<string, string>) {
  return template.replace(/\$\{(.*?)\}/g, (_, key) => data[key] || '')
}

export type {} from 'chatluna/namespace'

declare module 'cordis' {
  interface Context {
    puppeteer: Puppeteer
    'chatluna:group_analysis_renderer': RendererService
  }
}
