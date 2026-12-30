import { Context, Service } from 'cordis'
import { load } from 'js-yaml'
import { Schema, withoutDefault } from '@chatluna/schema'
import { type ChatBlock, ModelError, NoModelError } from '@chatluna/ai'
import { loggerOf } from '@chatluna/utils'
import type {} from '@chatluna/core'
import type {} from '@chatluna/ai-runtime'
import type {} from '@chatluna/ai-runtime/ops'
import { Config } from '../config'
import {
  AnalysisPromptContext,
  GoldenQuote,
  QueryIntent,
  SummaryTopic,
  UserPersonaProfile,
  UserStats,
  UserTitle
} from '../types'

function yamlObject<Shape extends object>(shape: Shape) {
  // Intersections strip extra YAML fields without rejecting otherwise valid responses.
  return Schema.intersect([withoutDefault(Schema.args(shape).role(''))])
}

const topicSchema = yamlObject({
  topic: Schema.string(),
  contributors: Schema.array(Schema.string().required()).required(),
  detail: Schema.string()
}).required()

const userTitleSchema = yamlObject({
  name: Schema.string(),
  id: Schema.union([Schema.string(), Schema.number()]),
  title: Schema.string(),
  mbti: Schema.string(),
  reason: Schema.string()
}).required()

const goldenQuoteSchema = yamlObject({
  content: Schema.string(),
  sender: Schema.string(),
  reason: Schema.string()
}).required()

const personaSchema = yamlObject({
  userId: Schema.string().optional(),
  username: Schema.string().optional(),
  summary: Schema.string(),
  keyTraits: Schema.array(Schema.string().required()).required(),
  interests: Schema.array(Schema.string().required()).required(),
  communicationStyle: Schema.string(),
  analysisDate: Schema.string().optional(),
  evidence: Schema.array(Schema.string().required()).required(),
  lastMergedFromHistory: Schema.boolean().optional()
}).required()

const queryIntentSchema = yamlObject({
  action: Schema.enum(['只分析', '分析加对话', '只对话']).optional(),
  keywords: withoutDefault(Schema.array(Schema.string().required())).optional(),
  topics: withoutDefault(Schema.array(Schema.string().required())).optional(),
  nicknames: withoutDefault(Schema.array(Schema.string().required())).optional(),
  targetTime: withoutDefault(
    yamlObject({
      description: Schema.string().optional(),
      startTime: Schema.string().optional(),
      endTime: Schema.string().optional()
    })
  ).optional(),
  query: Schema.string().optional()
}).required()

export class LLMService extends Service {
  static readonly inject = ['chatluna:core', 'ai']

  constructor(
    ctx: Context,
    public config: Config
  ) {
    super(ctx, 'chatluna:group_analysis_llm')
  }

  summarizeTopics(messagesText: string, context: AnalysisPromptContext = {}): Promise<SummaryTopic[]> {
    const prompt = this.fillAnalysisPrompt(this.config.promptTopic, context, {
      messages: messagesText,
      maxTopics: this.config.maxTopics
    })
    return this.callYaml(Schema.array(topicSchema).required(), prompt, '话题分析').then((data) => data || [])
  }

  analyzeUserTitles(users: UserStats[], context: AnalysisPromptContext = {}): Promise<UserTitle[]> {
    const userSummaries = [...users]
      .sort((a, b) => b.messageCount - a.messageCount)
      .slice(0, this.config.maxUserTitles)
      .map(
        (user) =>
          `- ${user.nickname} (QQ:${user.userId}): 发言${user.messageCount}条, ` +
          `平均${user.avgChars}字, 表情比例${user.emojiRatio}, ` +
          `夜间发言比例${user.nightRatio}, 回复比例${user.replyRatio}`
      )
      .join('\n')
    const prompt = this.fillAnalysisPrompt(this.config.promptUserTitles, context, {
      users: userSummaries
    })
    return this.callYaml(Schema.array(userTitleSchema).required(), prompt, '用户称号分析').then((data) => data || [])
  }

  analyzeGoldenQuotes(
    messagesText: string,
    maxQuotes: number,
    context: AnalysisPromptContext = {}
  ): Promise<GoldenQuote[]> {
    const prompt = this.fillAnalysisPrompt(this.config.promptGoldenQuotes, context, {
      messages: messagesText,
      maxGoldenQuotes: maxQuotes
    })
    return this.callYaml(Schema.array(goldenQuoteSchema).required(), prompt, '金句分析').then((data) => data || [])
  }

  async analyzeUserPersona(
    userId: string,
    username: string,
    roles: string[],
    recentMessages: string,
    previousAnalysis = ''
  ): Promise<UserPersonaProfile | null> {
    const prompt = fillPrompt(this.config.promptUserPersona, {
      messages: recentMessages || '（最近暂无发言记录）',
      previousAnalysis: previousAnalysis || '（无历史画像，请从零开始）',
      roles: roles.join(', ') || '（未知角色）',
      userId,
      username: username || userId,
      personaLookbackDays: this.config.personaLookbackDays
    })
    const response = await this.callYaml(
      Schema.union([personaSchema, Schema.array(personaSchema).required()]).required(),
      prompt,
      '用户画像分析'
    )
    if (!response) return null

    const profile = Array.isArray(response) ? response[0] : response
    if (!profile) return null
    return { ...profile, userId, username }
  }

  async parseGroupQuery(promptContext: {
    query: string
    currentTime: string
    timeZone: string
    platform: string
    groupName: string
    guildId?: string
    channelId?: string
    currentUserId?: string
    currentUserName?: string
  }): Promise<QueryIntent | null> {
    const prompt = fillPrompt(this.config.promptQueryParser, {
      currentTime: promptContext.currentTime,
      timeZone: promptContext.timeZone,
      platform: promptContext.platform,
      groupName: promptContext.groupName || '未知群聊',
      guildId: promptContext.guildId || '',
      channelId: promptContext.channelId || '',
      currentUserId: promptContext.currentUserId || '',
      currentUserName: promptContext.currentUserName || '',
      query: promptContext.query
    })

    try {
      return await this.callYaml(
        queryIntentSchema,
        prompt,
        '群分析请求解析',
        this.config.smallModel || this.config.model
      )
    } catch (error) {
      loggerOf(this.ctx).warn('解析群分析请求失败:', error)
      return null
    }
  }

  replyGroupQuery(promptContext: {
    query: string
    analysisResult: string
    currentTime: string
    groupName: string
    guildId?: string
    channelId?: string
    currentUserId?: string
    currentUserName?: string
  }) {
    const prompt = fillPrompt(this.config.promptQueryChat, {
      currentTime: promptContext.currentTime,
      groupName: promptContext.groupName || '未知群聊',
      guildId: promptContext.guildId || '',
      channelId: promptContext.channelId || '',
      currentUserId: promptContext.currentUserId || '',
      currentUserName: promptContext.currentUserName || '',
      query: promptContext.query,
      analysisResult: promptContext.analysisResult
    })
    return this.invoke(prompt, '群分析对话回复', this.config.model)
  }

  async supportsVision(modelName = this.config.model): Promise<boolean> {
    try {
      const bound = await this.ctx.ai.chat(modelName).bind()
      return Boolean(bound.caps.image)
    } catch (error) {
      if (error instanceof NoModelError || ModelError.is(error, 'NO_MODEL')) return false
      loggerOf(this.ctx).warn(`检测模型 ${modelName} 视觉能力失败，将按纯文本模式处理:`, error)
      return false
    }
  }

  private async invoke(prompt: string | ChatBlock[], taskName: string, modelName = this.config.model) {
    loggerOf(this.ctx).info(`正在调用 ChatLuna 模型进行 ${taskName}...`)
    const content: ChatBlock[] = typeof prompt === 'string' ? [{ type: 'text', text: prompt }] : prompt
    const run = this.ctx.chatluna.chat({
      model: modelName,
      messages: [{ role: 'user', content }],
      temperature: this.config.temperature,
      purpose: 'group-analysis',
      cache: false
    })
    const dispose = this.ctx.effect(() => () => run.abort())
    try {
      const { text, finish } = await run
      if (finish.kind === 'error' || finish.kind === 'aborted') {
        throw new ModelError(finish.failure)
      }
      if (this.config.debug) loggerOf(this.ctx).debug(`LLM 原始响应: ${text || '[空响应]'}`)
      return text
    } catch (error) {
      if (ModelError.is(error, 'NO_MODEL')) {
        loggerOf(this.ctx).warn(`未找到 ChatLuna 模型 ${modelName}，请检查配置。`)
        return null
      }
      throw error
    } finally {
      dispose()
    }
  }

  async callYaml<S, T>(
    schema: Schema<S, T>,
    prompt: string | ChatBlock[],
    taskName: string,
    modelName = this.config.model
  ): Promise<T | null> {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const content = await this.invoke(prompt, taskName, modelName)
        if (content === null) return null

        const match = content.match(/```ya?ml\s*([\s\S]*?)\s*```/)
        if (!match) throw new Error('未找到 YAML 响应。')
        return schema.parse(load(match[1]))
      } catch (error) {
        if (ModelError.is(error)) {
          const canRetry = attempt < 3 && (error.retryable || error.code === 'PROTOCOL')
          if (!canRetry) throw error
          loggerOf(this.ctx).warn(`调用 ${taskName} 遇到临时错误，正在重试（${attempt}/3）:`, error)
          continue
        }
        loggerOf(this.ctx).warn(`解析 ${taskName} 的 YAML 响应失败（第 ${attempt}/3 次）。`, error)
        if (attempt === 3) throw error
      }
    }
    return null
  }

  private fillAnalysisPrompt(
    template: string,
    context: AnalysisPromptContext,
    values: Record<string, string | number>
  ) {
    return fillPrompt(template, {
      ...values,
      keywords: context.keywords && context.keywords.length ? context.keywords.join('、') : '（无）',
      topics: context.topics && context.topics.length ? context.topics.join('、') : '（无）',
      nicknames: context.nicknames && context.nicknames.length ? context.nicknames.join('、') : '（无）',
      query: context.query || '（无）',
      timeRange: formatTimeRange(context)
    })
  }
}

export function fillPrompt(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (match, key) => {
    const value = values[key]
    return value === undefined ? match : String(value)
  })
}

function formatTimeRange(context: AnalysisPromptContext) {
  if (!context.timeRange) return '（未指定）'
  const { start, end, description } = context.timeRange
  const range = `${start.toLocaleString('zh-CN', { hour12: false })} ~ ${end.toLocaleString('zh-CN', { hour12: false })}`
  return description ? `${description} (${range})` : range
}

export type {} from 'chatluna/namespace'

declare module 'cordis' {
  interface Context {
    'chatluna:group_analysis_llm': LLMService
  }
}
