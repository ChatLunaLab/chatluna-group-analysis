import { Context } from 'cordis'
import type {} from 'koishi'
import h from '@satorijs/element'
import { loggerOf } from '@chatluna/utils'
import { Config } from '../../config'
import type { AnalysisTarget } from '../../service/analysis'
import { shouldListenToMessage } from '../../utils'
import { ComicService, imageElement } from './service'
import { comicThemeRegistry } from './themes'

export { comicThemeRegistry, type ComicTheme, type ComicThemeSetting } from './themes'

export const name = 'chatluna-group-analysis-comic'

export function apply(ctx: Context, config: Config) {
  ctx.use(ComicService, config)

  ctx.inject(['chatluna:group_analysis', 'chatluna:group_analysis_comic'], (ctx) => {
    const running = new Set<string>()

    const run = async (
      selfId: string,
      platform: string,
      target: AnalysisTarget,
      days: number,
      force: boolean,
      topic: string | undefined,
      theme: string | undefined,
      send: (content: string | h | h[]) => Promise<unknown>
    ) => {
      const key = `${platform}:${selfId}:${target.guildId || ''}/${target.channelId || ''}`
      if (running.has(key)) {
        await send('本群的漫画正在绘制中，请稍候。')
        return
      }

      let resolvedTheme
      try {
        resolvedTheme = ctx.chatluna.group_analysis_comic.resolveTheme(theme, key)
      } catch (error) {
        await send(error instanceof Error ? error.message : '未知漫画主题。')
        return
      }

      running.add(key)
      try {
        const context = topic ? { query: topic, topics: [topic] } : undefined
        const result = await ctx.chatluna.group_analysis.analyzeGroup(selfId, target, days, force, send, context)
        if (!result) return
        const topicPart = topic ? `围绕「${topic}」` : ''
        await send(`正在以「${resolvedTheme.name}」主题${topicPart}为本群绘制漫画，请稍候...`)
        const comic = await ctx.chatluna.group_analysis_comic.createComic(result, platform, {
          topic,
          theme: resolvedTheme.id,
          scopeKey: key
        })
        await send(ctx.chatluna.group_analysis_comic.toMessage(comic))
      } catch (error) {
        loggerOf(ctx).error(`群 ${target.guildId || target.channelId} 生成漫画失败:`, error)
        const reason = error instanceof Error ? error.message : '未知错误。'
        await send(`群漫画生成失败: ${reason}`)
      } finally {
        running.delete(key)
      }
    }

    ctx.inject(['koishi'], (ctx) => {
      const comicCommand = ctx
        .command('群漫画 [input:text]', '把本群近期的聊天画成漫画')
        .alias('group-analysis.comic')
        .alias('群分析.漫画')
        .usage(
          '根据群分析结果生成分镜，再交给画图模型绘制一张多格漫画。默认从热门话题中随机抽取一个。\n' +
            '支持指定天数、话题或视觉主题，例如：/群漫画 孔雀娘、/群漫画 -s yonkoma 孔雀娘、/群漫画 -d 2 -s doujin\n' +
            '使用 /群漫画.主题 查看所有内置主题及风格参考图。'
        )
        .option('days', '-d <days:posint> 分析最近几天的数据（1-7）')
        .option('topic', '-t <topic:string> 指定漫画话题')
        .option(
          'theme',
          '-s <theme:string> 指定漫画主题（如 manga、yonkoma、webtoon、doujin、scrapbook、newspaper、pixel、noir、cyberpunk、random）'
        )
        .option('force', '-f 重新分析群聊，不使用缓存')
        .action(async ({ session, options }, input) => {
          if (session.isDirect) return '请在群聊中使用此命令。'
          if (!shouldListenToMessage(session, config.listenerGroups, config.enableAllGroupsByDefault)) {
            return '本群未启用群分析功能，请使用 群分析.启用 来启用本群的群分析功能。'
          }
          const { days, topic } = parseComicArgs(input, options, config.cronAnalysisDays || 1)
          if (days > 7) return '出于性能考虑，最多只能分析 7 天的数据。'

          const target = { guildId: session.guildId, channelId: session.channelId }
          const theme = options.theme?.trim() || undefined
          await run(session.selfId, session.platform, target, days, !!options.force, topic, theme, (content) =>
            session.send(content)
          )
        })

      comicCommand
        .subcommand('.themes [name:string]', '查看可用的群漫画主题及风格参考图')
        .alias('.主题')
        .alias('群分析.漫画主题')
        .action(async ({ session }, themeName) => {
          const query = themeName?.trim()
          if (query) {
            const matched = comicThemeRegistry.match(query)
            if (!matched) {
              const available = comicThemeRegistry
                .list()
                .map((item) => `${item.id}(${item.name})`)
                .join('、')
              return `未找到漫画主题「${query}」，可用内置主题：${available}`
            }
            const ref = await ctx.chatluna.group_analysis_comic.loadThemeReference(matched, { preview: true })
            const header = `主题：${matched.name} (${matched.id})\n简介：${matched.description}`
            if (!ref) return header
            await session.send([h.text(`${header}\n风格参考图：`), imageElement(ref)])
            return
          }

          const lines = [
            `当前默认主题：${config.comicTheme}（风格参考图：${config.comicUseThemeReference ? '已开启' : '已关闭'}）`,
            '',
            '可用内置主题：',
            ...comicThemeRegistry.list().map((item) => `- ${item.id}（${item.name}）：${item.description}`),
            '- random（随机主题）：每次在内置主题间随机切换',
            '- custom（自定义）：使用配置中的 comicStyle 与 comicStyleReference',
            '',
            '用法：/群漫画 -s <主题> [话题]；查看样图：/群漫画.主题 <主题>'
          ]
          return lines.join('\n')
        })
    })

    if (config.comicAfterAutoAnalysis) {
      ctx.on('chatluna-group-analysis/auto-analysis', async ({ selfId, target, days }) => {
        const bot = ctx.satori.bots.find((item) => item.selfId === selfId)
        const channel = target.channelId || target.guildId
        if (!bot || !channel) return
        const guildId = target.channelId && target.guildId ? target.guildId : undefined
        await run(selfId, bot.platform, target, days, false, undefined, undefined, (content) =>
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
