import { Context } from 'cordis'
import type {} from 'koishi'
import h from '@satorijs/element'
import { Config } from '../../config'
import type { AnalysisTarget } from '../../service/analysis'
import { shouldListenToMessage } from '../../utils'
import { ComicService } from './service'

export const name = 'chatluna-group-analysis-comic'

export function apply(ctx: Context, config: Config) {
  ctx.plugin(ComicService, config)

  ctx.inject(['chatluna_group_analysis', 'chatluna_group_analysis_comic'], (ctx) => {
    const running = new Set<string>()

    const run = async (
      selfId: string,
      platform: string,
      target: AnalysisTarget,
      days: number,
      force: boolean,
      topic: string | undefined,
      send: (content: string | h | h[]) => Promise<unknown>
    ) => {
      const key = `${platform}:${selfId}:${target.guildId || ''}/${target.channelId || ''}`
      if (running.has(key)) {
        await send('本群的漫画正在绘制中，请稍候。')
        return
      }
      running.add(key)
      try {
        const result = await ctx.chatluna_group_analysis.analyzeGroup(selfId, target, days, force, send)
        if (!result) return
        await send(topic ? `正在围绕「${topic}」为本群绘制漫画，请稍候...` : '正在为本群绘制漫画，请稍候...')
        const comic = await ctx.chatluna_group_analysis_comic.createComic(result, platform, { topic, scopeKey: key })
        await send(ctx.chatluna_group_analysis_comic.toMessage(comic))
      } catch (error) {
        ctx.logger.error(`群 ${target.guildId || target.channelId} 生成漫画失败:`, error)
        const reason = error instanceof Error ? error.message : '未知错误。'
        await send(`群漫画生成失败: ${reason}`)
      } finally {
        running.delete(key)
      }
    }

    ctx.inject(['koishi'], (ctx) => {
      ctx
        .command('群漫画 [input:text]', '把本群近期的聊天画成漫画')
        .alias('group-analysis.comic')
        .alias('群分析.漫画')
        .usage(
          '根据群分析结果生成分镜，再交给画图模型绘制一张多格漫画。默认从热门话题中随机抽取一个。\n' +
            '支持指定天数或话题，例如：/群漫画 孔雀娘、/群漫画 3、/群漫画 3 孔雀娘、/群漫画 -d 2 -t 孔雀娘'
        )
        .option('days', '-d <days:posint> 分析最近几天的数据（1-7）')
        .option('topic', '-t <topic:string> 指定漫画话题')
        .option('force', '-f 重新分析群聊，不使用缓存')
        .action(async ({ session, options }, input) => {
          if (session.isDirect) return '请在群聊中使用此命令。'
          if (!shouldListenToMessage(session, config.listenerGroups, config.enableAllGroupsByDefault)) {
            return '本群未启用群分析功能，请使用 群分析.启用 来启用本群的群分析功能。'
          }
          const { days, topic } = parseComicArgs(input, options, config.cronAnalysisDays || 1)
          if (days > 7) return '出于性能考虑，最多只能分析 7 天的数据。'

          const target = { guildId: session.guildId, channelId: session.channelId }
          await run(session.selfId, session.platform, target, days, !!options.force, topic, (content) =>
            session.send(content)
          )
        })
    })

    if (config.comicAfterAutoAnalysis) {
      ctx.on('chatluna-group-analysis/auto-analysis', async ({ selfId, target, days }) => {
        const bot = ctx.satori.bots.find((item) => item.selfId === selfId)
        const channel = target.channelId || target.guildId
        if (!bot || !channel) return
        const guildId = target.channelId && target.guildId ? target.guildId : undefined
        await run(selfId, bot.platform, target, days, false, undefined, (content) =>
          bot.sendMessage(channel, content, guildId)
        )
      })
    }
  })
}

export function parseComicArgs(
  input: string | undefined,
  options: { days?: number; topic?: string },
  defaultDays: number
): { days: number; topic?: string } {
  const raw = input?.trim() || ''
  const explicitTopic = options.topic?.trim() || undefined

  if (raw && /^\d+$/.test(raw) && options.days === undefined) {
    const parsed = Number(raw)
    return { days: parsed > 0 ? parsed : defaultDays, topic: explicitTopic }
  }

  if (raw && options.days === undefined && !explicitTopic) {
    const leading = raw.match(/^([1-7])\s+([\s\S]+)$/)
    if (leading) {
      return { days: Number(leading[1]), topic: leading[2].trim() || undefined }
    }
  }

  return {
    days: options.days || defaultDays,
    topic: explicitTopic || raw || undefined
  }
}
