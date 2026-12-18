<div align="center">

# chatluna-plugin-group-analysis

_ChatLuna 群聊分析插件_

## [![npm](https://img.shields.io/npm/v/chatluna-plugin-group-analysis)](https://www.npmjs.com/package/chatluna-plugin-group-analysis) [![npm](https://img.shields.io/npm/dm/chatluna-plugin-group-analysis)](https://www.npmjs.com/package/chatluna-plugin-group-analysis) ![node version](https://img.shields.io/badge/node-%3E=18-green) ![github top language](https://img.shields.io/github/languages/top/ChatLunaLab/chatluna-group-analysis?logo=github)

</div>

> 在寻找 Koishi V4版本？切换到 koishi-v4 分支即可查看

> 此项目 fork 自 [lumia1998/koishi-plugin-group-analysis](https://github.com/lumia1998/koishi-plugin-group-analysis)，感谢原作者的贡献。
> 自 1.2.0 起，群分析插件支持设置皮肤，并默认内置两种皮肤风格。

一个为 ChatLuna 设计的群聊分析插件，灵感来源于 `astrbot-qq-group-daily-analysis`，支持多维度统计和智能话题总结。

## 截图

<img src="./screenshots/default.png" width="300" /> <img src="./screenshots/newspaper.png" width="300" /> <img src="./screenshots/anime.png" width="300" />

## 特性

1. **多维度统计** - 分析群聊的总消息数、参与人数、总字数、最活跃时段、发言排行榜等
2. **智能话题总结** - 集成大语言模型（LLM），自动从聊天记录中总结出核心讨论话题
3. **自然语言对话** - 基于 LLM 能力，用自然语言就可以从指定的时间，关注的话题等进行群分析（如 「群分析 过去三小时都聊了什么话题」）
4. **图片报告** - 将分析结果渲染成美观的图片报告，直观易读（使用 Material Design 3 动态配色系统，支持明暗主题切换）
5. **灵活触发** - 支持通过命令手动触发，也支持通过 CRON 表达式定时自动发送
6. **高度可配置** - 支持群组白名单，自定义定时任务等配置选项
7. **用户画像** - 可选子插件，分析群友的性格、兴趣与说话风格
8. **群漫画** - 可选子插件，把近期群聊整理成分镜，交给画图模型画成多格漫画（支持 9 套方格/竖屏内置视觉主题 + 原创风格参考图 + 群友头像参考图）

## 部署

在 ChatLuna 插件市场搜索 `chatluna-plugin-group-analysis`，安装后启用即可。

**插件依赖 ChatLuna。** 安装 `chatluna-plugin-puppeteer` 后会以图片/PDF 渲染报告，未安装时自动改为发送文本报告。

渲染、用户画像（`enablePersona`）和群漫画（`enableComic`）均为群分析内部的子插件，可独立启用。群漫画需要在 ChatLuna 中配置可用的画图模型。

## 使用

### 命令

- `群分析 <query: string>` - 分析群聊记录，可以用自然语言指定分析的时间，关键词，或者人物，话题。
- `群分析.启用` - 在发送的群中启用群聊分析
- `群分析.禁用` - 在发送的群中禁用群聊分析
- `群分析.用户画像 [@用户]` - 查看用户画像（需启用 `enablePersona`）
- `群分析.漫画 [天数/话题]` / `群漫画 [天数/话题]` - 把本群近期的聊天画成漫画，支持 `-d <天数>`、`-t <话题>`、`-s <主题>`、`-f` 强制刷新（需启用 `enableComic`）
- `群漫画.主题 [主题名]` - 查看可用群漫画主题列表，或预览指定主题的风格参考图

### 配置

- `allowedGroups` - 允许使用此插件的群号列表
- `cronSchedule` - 定时发送报告的 CRON 表达式
- `cronAnalysisDays` - 定时任务分析的天数
- `promptTopic` - 用于话题总结的 Prompt 模板

## 感谢

- [lumia1998/koishi-plugin-group-analysis](https://github.com/lumia1998/koishi-plugin-group-analysis) Fork 的原始项目
- [SXP-Simon/astrbot-qq-group-daily-analysis](https://github.com/SXP-Simon/astrbot-qq-group-daily-analysis) AstrBot 的原始项目灵感来源，部分代码参考。
