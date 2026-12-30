import { Context } from 'cordis'
import type {} from 'koishi'
import type {} from '@chatluna/permission'
import type {} from '@chatluna/prompt'
import type {} from '@chatluna/tool'
import { Schema } from '@chatluna/schema'
import { loggerOf } from '@chatluna/utils'
import { Config } from '../../config'
import { formatPersonaText, shouldListenToMessage } from '../../utils'
import { PersonaService } from './service'

export const name = 'chatluna-group-analysis-persona'

export function apply(ctx: Context, config: Config) {
  ctx.use(PersonaService, config)

  ctx.inject(['koishi', 'permissions', 'chatluna:group_analysis_persona'], (ctx) => command(ctx, config))
  ctx.inject(['tools', 'chatluna:group_analysis_persona'], (ctx) => tool(ctx, config))
  ctx.inject(['chatluna:prompt', 'chatluna:group_analysis_persona'], (ctx) => promptVariable(ctx, config))
}

function command(ctx: Context, config: Config) {
  ctx
    .command('用户画像 [user:user]', '查看指定用户的画像')
    .alias('group-analysis.persona')
    .alias('群分析.用户画像')
    .usage(
      '使用方法：/群分析.用户画像 @用户 或 /群分析.用户画像 <用户ID> 或 /群分析.用户画像。不带参数时查看当前用户。查看其他用户需要为 bot 管理员。'
    )
    .option('force', '-f 是否强制更新用户画像')
    .action(async ({ session, options }, user) => {
      if (session.isDirect) return '请在群聊中使用此命令。'
      if (!shouldListenToMessage(session, config.listenerGroups, config.enableAllGroupsByDefault)) {
        return '本群未启用群分析功能，请使用 群分析.启用 来启用本群的群分析功能。'
      }

      let userId = session.userId
      if (user) {
        const parts = user.split(':')
        userId = parts[1] || parts[0]
      }
      if (!userId) return '无法获取目标用户信息。'

      if (userId !== session.userId && !(await ctx.permissions.test('authority:3', session))) {
        await session.send('你没有权限查看其他用户的画像。当前需要的权限为 3 级。将转为查看自己的画像。')
        userId = session.userId
      }
      if (config.personaUserFilter.includes(userId)) return '该用户已被设置为禁止分析用户画像。'

      try {
        await ctx.chatluna.group_analysis_persona.executeUserPersonaAnalysis(session, userId, !!options.force)
      } catch (error) {
        loggerOf(ctx).error(`执行用户画像分析时发生未捕获的错误 (用户: ${userId}):`, error)
        return '用户画像分析执行失败，请检查日志。'
      }
    })
}

function tool(ctx: Context, config: Config) {
  if (!config.registerTools) return

  ctx.tools.define({
    name: 'group_user_persona',
    description: 'Retrieve the stored persona profile for a specific user ID within the current bot instance.',
    locales: {
      zh: {
        description: '查询当前机器人实例中指定用户 ID 已生成的用户画像信息。',
        args: {
          user_id: '要查询画像的目标用户 ID。'
        }
      }
    },
    args: groupUserPersonaSchema,
    traits: { effect: 'read' },
    async run(input, call) {
      const location = call.location
      if (!location) return 'Session context is unavailable; cannot look up user persona.'
      if (!location.platform || !location.selfId || location.isDirect || (!location.guild && !location.channel))
        return 'No group is associated with this session.'
      if (config.personaUserFilter.includes(input.user_id)) {
        return `User ${input.user_id} is in the persona filter list and cannot be analyzed.`
      }

      try {
        const result = await ctx.chatluna.group_analysis_persona.getUserPersona(
          location.platform,
          location.selfId,
          input.user_id
        )
        if (!result) return `No persona profile found for user ${input.user_id}.`

        const { profile, username } = result
        return JSON.stringify(
          {
            userId: profile.userId,
            username,
            summary: profile.summary,
            keyTraits: profile.keyTraits,
            interests: profile.interests,
            communicationStyle: profile.communicationStyle,
            evidence: profile.evidence,
            lastMergedFromHistory: !!profile.lastMergedFromHistory
          },
          null,
          2
        )
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'Unknown error while retrieving persona.'
        return `Failed to retrieve user persona: ${reason}`
      }
    }
  })
}

function promptVariable(ctx: Context, config: Config) {
  ctx.chatluna.prompt.variable(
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
        const result = await ctx.chatluna.group_analysis_persona.getUserPersona(env.platform, env.selfId, userId)
        return result ? formatPersonaText(result.profile, result.username) : ''
      } catch (error) {
        loggerOf(ctx).error('Error retrieving user persona:', error)
        return ''
      }
    }
  )
}

const groupUserPersonaSchema = Schema.args({
  user_id: Schema.string().description('The target user ID whose persona should be retrieved.')
})
