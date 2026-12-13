import type {} from '@chatluna/prompt'
import { Context } from 'cordis'
import { Config } from '../config'
import { UserPersonaProfile } from '../types'

export const inject = ['prompt', 'chatluna_group_analysis', 'chatluna_group_analysis_message']

export function apply(ctx: Context, config: Config) {
  ctx.prompt.variable(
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
        ctx.logger.error('Error fetching group messages:', error)
        return ''
      }
    }
  )

  if (config.enablePersona) {
    ctx.prompt.variable(
      {
        name: 'group_user_persona',
        mutable: true,
        args: [{ name: 'userId', optional: true }],
        zones: ['context', 'input'],
        description: 'Retrieve the stored persona profile for a user ID, defaulting to the current user.'
      },
      async ({ args, env }) => {
        if (!env.platform || !env.selfId || env.isDirect || (!env.guildId && !env.channelId)) return ''

        const userId = args[0] || env.userId
        if (!userId || config.personaUserFilter.includes(userId)) return ''

        try {
          const result = await ctx.chatluna_group_analysis.getUserPersona(env.platform, env.selfId, userId)
          return result ? formatPersona(result.profile, result.username) : ''
        } catch (error) {
          ctx.logger.error('Error retrieving user persona:', error)
          return ''
        }
      }
    )
  }
}

function formatPersona(profile: UserPersonaProfile, username: string) {
  const sections = [`# User Profile: ${username}`, '']

  if (profile.summary) sections.push('## Summary', profile.summary, '')
  if (profile.keyTraits.length) {
    sections.push('## Key Traits', ...profile.keyTraits.map((trait) => `- ${trait}`), '')
  }
  if (profile.interests.length) {
    sections.push('## Interests', ...profile.interests.map((interest) => `- ${interest}`), '')
  }
  if (profile.communicationStyle) {
    sections.push('## Communication Style', profile.communicationStyle, '')
  }
  if (profile.evidence.length) {
    sections.push('## Evidence', ...profile.evidence.map((item) => `- ${item}`))
  }
  return sections.join('\n')
}
