import { Context } from 'cordis'
import { Config } from './config'
import * as command from './plugins/command'
import * as tool from './plugins/tool'
import * as promptVariable from './plugins/prompt_variable'
import * as persona from './plugins/persona'
import * as comic from './plugins/comic'
import { RendererService } from './plugins/renderer/service'

export function plugin(ctx: Context, config: Config) {
  ctx.plugin(command, config)
  ctx.plugin(tool, config)
  ctx.plugin(promptVariable, config)
  ctx.plugin(RendererService, config)
  if (config.enablePersona) ctx.plugin(persona, config)
  if (config.enableComic) ctx.plugin(comic, config)
}
