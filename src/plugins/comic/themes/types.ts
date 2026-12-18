export type BuiltinComicThemeId =
  | 'manga'
  | 'yonkoma'
  | 'webtoon'
  | 'doujin'
  | 'scrapbook'
  | 'newspaper'
  | 'pixel'
  | 'noir'
  | 'cyberpunk'

export type ComicThemeSetting = BuiltinComicThemeId | 'random' | 'custom'

export type ComicPanelLayout = 'grid' | 'vertical' | 'dynamic'

export interface ComicTheme {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly aliases?: readonly string[]
  readonly defaultSize?: string
  readonly panelLayout?: ComicPanelLayout
  readonly artStyle: string
  readonly layoutRules: string
  readonly storyboardTone?: string
  readonly referenceImage?: string
}
