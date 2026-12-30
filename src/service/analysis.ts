import { Context, Service } from 'cordis'
import type { Session } from '@satorijs/core'
import h from '@satorijs/element'
import { loggerOf } from '@chatluna/utils'
import type {} from '../plugins/renderer/service'
import { Config } from '../config'
import { AnalysisPromptContext, GroupAnalysisResult, QueryIntent, StoredMessage } from '../types'
import {
  buildGroupAnalysisCacheKey,
  calculateBasicStats,
  generateTextReport,
  getStartTimeByDays,
  isCacheExpired
} from '../utils'

export interface AnalysisTarget {
  guildId?: string
  channelId?: string
}

export class AnalysisService extends Service {
  static readonly inject = ['chatluna:group_analysis_llm', 'chatluna:group_analysis_message']

  private cache = new Map<string, { result: GroupAnalysisResult; analyzedAt: Date }>()

  constructor(
    ctx: Context,
    public config: Config
  ) {
    super(ctx, 'chatluna:group_analysis')
  }

  async executeGroupAnalysis(
    selfId: string,
    target: AnalysisTarget,
    days: number,
    outputFormat?: 'image' | 'pdf' | 'text',
    force = false
  ) {
    const targetChannel = target.channelId || target.guildId
    const bot = this.ctx.satori.bots.find((item) => item.selfId === selfId)
    if (!targetChannel || !bot) {
      loggerOf(this.ctx).warn('执行群分析需要有效的机器人和频道。')
      return
    }

    const guildId = target.channelId && target.guildId ? target.guildId : undefined
    const send = (content: string | h) => bot.sendMessage(targetChannel, content, guildId)

    try {
      const result = await this.analyzeGroup(selfId, target, days, force, (text) => send(text))
      if (!result) return
      await send(await this.createReportMessage(result, outputFormat || this.config.outputFormat))
      return result
    } catch (error) {
      loggerOf(this.ctx).error(`为群组 ${target.guildId || target.channelId} 执行分析失败:`, error)
      const reason = error instanceof Error ? error.message : '未知错误。'
      await send(`分析失败: ${reason}。请检查网络连接和 LLM 配置，或联系管理员。`)
    }
  }

  /** Returns the cached result when fresh; `notify` receives progress and the not-enough-messages notice. */
  async analyzeGroup(
    selfId: string,
    target: AnalysisTarget,
    days: number,
    force = false,
    notify: (text: string) => Promise<unknown> = async () => {},
    context?: AnalysisPromptContext
  ): Promise<GroupAnalysisResult | undefined> {
    const cacheKey = buildGroupAnalysisCacheKey(selfId, target, days, context)
    const cached = this.cache.get(cacheKey)
    if (!force && cached && !isCacheExpired(cached.analyzedAt, this.config.groupAnalysisCacheMinutes * 60 * 1000)) {
      return cached.result
    }

    await notify(`开始分析群聊近 ${days} 天的活动，请稍候...`)
    const messages = await this.getGroupHistory(
      selfId,
      target,
      getStartTimeByDays(days, this.config.useCalendarDayWindow),
      new Date()
    )
    if (messages.length < this.config.minMessages) {
      await notify(`消息数量（${messages.length}/${this.config.minMessages}）不足，无法进行有效分析。`)
      return
    }

    const { result, partialFailure } = await this.runGroupAnalysis(messages, selfId, target, context)
    if (!partialFailure) {
      if (this.cache.size >= 100) {
        const oldest = this.cache.keys().next().value
        if (oldest) this.cache.delete(oldest)
      }
      this.cache.set(cacheKey, { result, analyzedAt: new Date() })
    }
    return result
  }

  async executeGroupQuery(
    session: Session,
    target: AnalysisTarget,
    query: string,
    outputFormat?: 'image' | 'pdf' | 'text'
  ) {
    const targetChannel = target.channelId || target.guildId
    const bot = this.ctx.satori.bots.find((item) => item.selfId === session.selfId)
    if (!targetChannel || !bot) {
      loggerOf(this.ctx).warn('执行群分析需要有效的机器人和频道。')
      return
    }

    const guildId = target.channelId && target.guildId ? target.guildId : undefined
    const send = (content: string | h) => bot.sendMessage(targetChannel, content, guildId)

    try {
      const currentTime = new Date()
      const groupName = await this.resolveGroupName(session.selfId, target)
      const intent = await this.ctx.chatluna.group_analysis_llm.parseGroupQuery({
        query,
        currentTime: currentTime.toLocaleString('zh-CN', {
          hour12: false
        }),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        platform: session.platform,
        groupName,
        guildId: target.guildId,
        channelId: target.channelId,
        currentUserId: session.userId,
        currentUserName: session.username || session.userId
      })
      if (!intent) {
        await send('未能解析你的请求，请换个说法再试。')
        return
      }

      const timeRange = this.getQueryTimeRange(intent)
      const messages = await this.getGroupHistory(session.selfId, target, timeRange.start, timeRange.end)
      if (messages.length < this.config.minMessages) {
        await send(`消息数量（${messages.length}/${this.config.minMessages}）不足，无法进行有效分析。`)
        return
      }

      const context: AnalysisPromptContext = {
        keywords: intent.keywords || [],
        topics: intent.topics || [],
        nicknames: intent.nicknames || [],
        query,
        timeRange
      }
      const result = await this.analyzeGroupMessages(messages, session.selfId, target, context)
      const textReport = generateTextReport(result)
      const action = intent.action === '分析加对话' || intent.action === '只对话' ? intent.action : '只分析'

      if (action !== '只对话') {
        await send(await this.createReportMessage(result, outputFormat || this.config.outputFormat))
      }

      if (action !== '只分析') {
        const reply = await this.ctx.chatluna.group_analysis_llm.replyGroupQuery({
          query,
          analysisResult: textReport,
          currentTime: currentTime.toLocaleString('zh-CN', {
            hour12: false
          }),
          groupName,
          guildId: target.guildId,
          channelId: target.channelId,
          currentUserId: session.userId,
          currentUserName: session.username || session.userId
        })
        await send(reply || '对话生成失败，请稍后再试。')
      }
    } catch (error) {
      loggerOf(this.ctx).error('执行群分析查询失败:', error)
      const reason = error instanceof Error ? error.message : '未知错误。'
      await send(`分析失败: ${reason}。请检查网络连接和 LLM 配置，或联系管理员。`)
    }
  }

  async executeAutoAnalysisForEnabledGroups() {
    const groups = this.config.listenerGroups.filter((group) => group.enabled)
    for (let index = 0; index < groups.length; index += 3) {
      await Promise.allSettled(
        groups.slice(index, index + 3).map(async (group) => {
          try {
            const days = this.config.cronAnalysisDays
            const result = await this.executeGroupAnalysis(group.selfId, group, days)
            if (result) {
              await this.ctx.parallel('chatluna-group-analysis/auto-analysis', {
                selfId: group.selfId,
                target: group,
                days,
                result
              })
            }
          } catch (error) {
            loggerOf(this.ctx).error(`群 ${group.guildId || group.channelId} 自动分析失败:`, error)
          }
        })
      )
    }
  }

  async analyzeGroupMessages(
    messages: StoredMessage[],
    selfId: string,
    target: AnalysisTarget,
    context: AnalysisPromptContext = {}
  ): Promise<GroupAnalysisResult> {
    return (await this.runGroupAnalysis(messages, selfId, target, context)).result
  }

  private async runGroupAnalysis(
    messages: StoredMessage[],
    selfId: string,
    target: AnalysisTarget,
    context: AnalysisPromptContext = {}
  ): Promise<{ result: GroupAnalysisResult; partialFailure: boolean }> {
    const { userStats, totalChars, totalEmojiCount, allMessagesText } = calculateBasicStats(messages)
    const messagesText = allMessagesText.join('\n')
    const users = Object.values(userStats)
    const llm = this.ctx.chatluna.group_analysis_llm
    const results = await Promise.allSettled([
      llm.summarizeTopics(messagesText, context),
      this.config.userTitleAnalysis ? llm.analyzeUserTitles(users, context) : Promise.resolve([]),
      llm.analyzeGoldenQuotes(messagesText, this.config.maxGoldenQuotes, context)
    ])

    const llmResults = this.config.userTitleAnalysis ? results : [results[0], results[2]]
    const errors: unknown[] = []
    for (const result of llmResults) {
      if (result.status === 'fulfilled') continue
      errors.push(result.reason)
      loggerOf(this.ctx).warn('部分 LLM 分析失败:', result.reason)
    }
    if (errors.length === llmResults.length) throw errors[0]
    const [topicsResult, titlesResult, quotesResult] = results
    const topics = topicsResult.status === 'fulfilled' ? topicsResult.value : []
    const rawUserTitles = titlesResult.status === 'fulfilled' ? titlesResult.value : []
    const userById = new Map(users.map((user) => [user.userId, user]))
    const userByName = new Map(users.map((user) => [user.nickname, user]))
    const userTitles = rawUserTitles.map((title) => {
      const matched = userById.get(String(title.id)) || userByName.get(title.name)
      return matched && matched.avatar && !title.avatar ? { ...title, avatar: matched.avatar } : title
    })
    const goldenQuotes = quotesResult.status === 'fulfilled' ? quotesResult.value : []

    const sortedUsers = users.sort((a, b) => b.messageCount - a.messageCount)
    const activeHours: Record<number, number> = {}
    for (const user of users) {
      for (const hour in user.activeHours) {
        activeHours[hour] = (activeHours[hour] || 0) + user.activeHours[hour]
      }
    }

    const mostActive = Object.entries(activeHours).sort((a, b) => b[1] - a[1])[0]
    let mostActivePeriod = 'N/A'
    if (mostActive) {
      const hour = Number(mostActive[0])
      mostActivePeriod = `${String(hour).padStart(2, '0')}:00 - ${String(hour + 1).padStart(2, '0')}:00`
    }

    return {
      partialFailure: errors.length > 0,
      result: {
        totalMessages: messages.length,
        totalChars,
        totalParticipants: users.length,
        emojiCount: totalEmojiCount,
        mostActiveUser: sortedUsers[0] || null,
        mostActivePeriod,
        userStats: sortedUsers.slice(0, this.config.maxUsersInReport),
        topics,
        userTitles,
        goldenQuotes,
        activeHoursData: activeHours,
        analysisDate: new Date().toLocaleDateString('zh-CN'),
        groupName: await this.resolveGroupName(selfId, target)
      }
    }
  }

  private getGroupHistory(selfId: string, target: AnalysisTarget, startTime: Date, endTime: Date) {
    return this.ctx.chatluna.group_analysis_message.getHistoricalMessages({
      guildId: target.guildId,
      channelId: target.channelId,
      startTime,
      endTime,
      selfId,
      limit: this.config.maxMessages,
      purpose: 'group-analysis'
    })
  }

  private getQueryTimeRange(intent: QueryIntent) {
    const now = new Date()
    const target = intent.targetTime
    let start = target && target.startTime ? new Date(target.startTime) : undefined
    let end = target && target.endTime ? new Date(target.endTime) : now

    if (!start || isNaN(start.getTime())) {
      start = getStartTimeByDays(this.config.cronAnalysisDays || 1, this.config.useCalendarDayWindow)
    }
    if (isNaN(end.getTime())) end = now
    if (start > end) [start, end] = [end, start]

    return { start, end, description: target && target.description }
  }

  private async resolveGroupName(selfId: string, target: AnalysisTarget) {
    const fallback = target.guildId || target.channelId || 'unknown'
    const bot = this.ctx.satori.bots.find((item) => item.selfId === selfId)
    if (!bot) return fallback

    try {
      if (target.guildId) {
        const guild = await bot.getGuild(target.guildId)
        return guild.name || fallback
      }
      if (target.channelId && bot.getChannel) {
        const channel = await bot.getChannel(target.channelId, target.guildId)
        return channel && channel.name ? channel.name : fallback
      }
    } catch (error) {
      loggerOf(this.ctx).warn(`获取群组 ${fallback} 名称失败: ${error}`)
    }
    return fallback
  }

  private async createReportMessage(result: GroupAnalysisResult, format: 'image' | 'pdf' | 'text'): Promise<h> {
    const renderer = this.ctx.get('chatluna:group_analysis_renderer')
    if (format === 'text' || !renderer) return h.text(generateTextReport(result))

    try {
      if (format === 'pdf') return h.file(await renderer.renderGroupAnalysisToPdf(result), 'application/pdf')
      return h.image(await renderer.renderGroupAnalysis(result), 'image/png')
    } catch (error) {
      loggerOf(this.ctx).error('渲染群分析报告失败，改为发送文本报告:', error)
      return h.text(generateTextReport(result))
    }
  }
}

export interface AutoAnalysisEvent {
  selfId: string
  target: AnalysisTarget
  days: number
  result: GroupAnalysisResult
}

export type {} from 'chatluna/namespace'

declare module 'cordis' {
  interface Context {
    'chatluna:group_analysis': AnalysisService
  }

  interface Events {
    'chatluna-group-analysis/auto-analysis'(event: AutoAnalysisEvent): Promise<void>
  }
}
