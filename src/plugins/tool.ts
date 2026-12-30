import { Schema } from '@chatluna/schema'
import type {} from '@chatluna/tool'
import { parseDate } from 'chrono-node'
import { Context } from 'cordis'
import { Config } from '../config'
import { MessageFilter } from '../types'

export const inject = {
  tools: { required: true },
  'chatluna:group_analysis_message': { required: true }
}

export function apply(ctx: Context, config: Config) {
  if (!config.registerTools) return

  ctx.tools.define({
    name: 'group_message_fetch',
    description:
      'Fetch historical messages for the current group. Use natural English for startTime/endTime, such as "1 hour ago", "yesterday", or "now".',
    locales: {
      zh: {
        description:
          '获取当前群聊的历史消息记录。时间参数（startTime / endTime）支持自然英文时间表达式，例如 "1 hour ago"、"yesterday"、"now"。',
        args: {
          filter: '可选的消息筛选条件（用户 ID 列表、起止时间、条数上限和分页偏移）。'
        }
      }
    },
    args: groupMessageFetchSchema,
    traits: { effect: 'read' },
    async run(input, call) {
      const location = call.location
      if (!location) return 'Session context is unavailable; cannot fetch group messages.'
      if (!location.platform || !location.selfId || location.isDirect || (!location.guild && !location.channel))
        return 'No group is associated with this session.'

      try {
        const raw = input.filter
        const filter: MessageFilter = {
          guildId: location.guild,
          channelId: location.channel,
          platform: location.platform,
          userId: raw?.userId,
          selfId: location.selfId,
          limit: Math.min(raw?.limit || 100, 500),
          offset: raw?.offset,
          purpose: 'general'
        }

        if (raw?.startTime) filter.startTime = parseTime(raw.startTime)
        if (raw?.endTime) filter.endTime = parseTime(raw.endTime)
        if (filter.startTime && filter.endTime && filter.startTime > filter.endTime) {
          throw new Error('startTime must be earlier than endTime.')
        }

        const messages = await ctx.chatluna.group_analysis_message.getHistoricalMessages(filter)
        if (!messages.length) return 'No historical messages matched the provided filter.'

        return JSON.stringify(
          {
            count: messages.length,
            filter: {
              guildId: filter.guildId,
              channelId: filter.channelId,
              userId: filter.userId ? String(filter.userId) : undefined,
              selfId: filter.selfId,
              startTime: filter.startTime && filter.startTime.toISOString(),
              endTime: filter.endTime && filter.endTime.toISOString(),
              limit: filter.limit,
              offset: filter.offset
            },
            messages: messages.map((message) => ({
              id: message.id,
              guildId: message.guildId,
              channelId: message.channelId,
              userId: message.userId,
              username: message.username,
              timestamp: message.timestamp.toISOString(),
              content: message.content
            }))
          },
          null,
          2
        )
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'Unknown error while fetching messages.'
        return `Failed to fetch historical messages: ${reason}`
      }
    }
  })
}

function parseTime(value: string) {
  const parsed = parseDate(value.trim(), new Date())
  if (!parsed) throw new Error(`Unable to understand "${value}". Use natural English time expressions.`)
  return parsed
}

const groupMessageFilterSchema = Schema.args({
  userId: Schema.array(Schema.string())
    .optional()
    .default(undefined)
    .description('Only return messages sent by the specified user ID array.'),
  startTime: Schema.string().optional().description('Start time in natural English, for example "2 hours ago".'),
  endTime: Schema.string().optional().description('End time in natural English, for example "now".'),
  limit: Schema.number().optional().description('Maximum number of messages to retrieve, up to 500.'),
  offset: Schema.number().optional().description('Offset for pagination when reading the database.')
})

const groupMessageFetchSchema = Schema.args({
  filter: groupMessageFilterSchema.optional()
})
