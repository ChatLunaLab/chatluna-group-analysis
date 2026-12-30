import type {} from '@chatluna/prompt'
import { loggerOf } from '@chatluna/utils'
import { Context } from 'cordis'
import { Config } from '../config'

export const inject = ['chatluna:prompt', 'chatluna_group_analysis_message']

export function apply(ctx: Context, config: Config) {
  ctx.chatluna.prompt.variable(
    {
      name: 'group_message_fetch',
      mutable: true,
      args: [{ name: 'limit', optional: true }],
      zones: ['context', 'input'],
      description: 'Fetch historical messages for the current group, up to 500 messages.'
    },
    async ({ args, env }) => {
      if (!env.platform || !env.selfId || env.isDirect || (!env.guildId && !env.channelId)) return ''

      const limit = Number(args[0] || config.maxMessages || 100)
      if (!Number.isFinite(limit) || limit <= 0) return ''

      try {
        const messages = await ctx.chatluna_group_analysis_message.getHistoricalMessages({
          guildId: env.guildId,
          channelId: env.channelId,
          platform: env.platform,
          selfId: env.selfId,
          limit: Math.min(limit, 500),
          purpose: 'general'
        })
        if (!messages.length) return ''

        const lines = messages.map(
          (message) => `- [${message.timestamp.toISOString()}] ${message.username}: ${message.content}`
        )
        return `# Group Message History\n\n${lines.join('\n')}`
      } catch (error) {
        loggerOf(ctx).error('Error fetching group messages:', error)
        return ''
      }
    }
  )
}
