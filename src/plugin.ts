import { Context } from 'cordis'
import { Config } from './config'
import * as command from './plugins/command'
import * as tool from './plugins/tool'
import * as promptVariable from './plugins/prompt_variable'
import * as persona from './plugins/persona'
import * as comic from './plugins/comic'
import { RendererService } from './plugins/renderer/service'

export function plugin(ctx: Context, config: Config) {
  ctx.use(command, config)
  ctx.use(tool, config)
  ctx.use(promptVariable, config)
  ctx.use(RendererService, config)
  if (config.enablePersona) ctx.use(persona, config)
  if (config.enableComic) ctx.use(comic, config)
}
