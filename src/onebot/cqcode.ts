import h from '@satorijs/element'
import type { OneBotMessageSegment } from '../types'

const pattern = /\[CQ:(\w+)((,\w+=[^,\]]*)*)\]/

export function parseOneBotSegments(segments: OneBotMessageSegment[]): h[] {
  const elements: h[] = []

  for (const segment of segments) {
    if (!segment || typeof segment.type !== 'string') continue
    const raw = segment.data ?? {}

    if (segment.type === 'text') {
      const content = typeof raw.text === 'string' ? raw.text : raw.text != null ? String(raw.text) : ''
      if (content) elements.push(h('text', { content }))
      continue
    }

    const data: Record<string, unknown> = { ...raw }
    if (segment.type === 'image' && raw.sub_type !== undefined) {
      data.subType = Number(raw.sub_type)
    }
    elements.push(h(segment.type, data))
  }

  return elements
}

export function parseCQCode(source: string): h[] {
  const elements: h[] = []
  let capture: RegExpExecArray

  while ((capture = pattern.exec(source))) {
    const [, type, rawAttrs] = capture
    if (capture.index) elements.push(h('text', { content: unescape(source.slice(0, capture.index)) }))

    const data: Record<string, string | number> = {}
    if (rawAttrs) {
      rawAttrs
        .slice(1)
        .split(',')
        .forEach((attr) => {
          const index = attr.indexOf('=')
          data[attr.slice(0, index)] = unescape(attr.slice(index + 1))
        })
    }
    if (type === 'image' && data.sub_type !== undefined) data.subType = Number(data.sub_type)
    elements.push(h(type, data))
    source = source.slice(capture.index + capture[0].length)
  }

  if (source) elements.push(h('text', { content: unescape(source) }))
  return elements
}

function unescape(source: string) {
  return source.replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&#44;/g, ',').replace(/&amp;/g, '&')
}
