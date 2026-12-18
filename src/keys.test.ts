import { beforeEach, expect, it } from 'vitest'
import { readKeys, writeKeys } from './keys'

beforeEach(() => localStorage.clear())

it('remembers separate keys and removes them when cleared', () => {
  writeKeys({ openai: 'openai-key', gemini: 'gemini-key' })
  expect(readKeys()).toEqual({ openai: 'openai-key', gemini: 'gemini-key' })
  writeKeys({ openai: '', gemini: '' })
  expect(readKeys()).toEqual({ openai: '', gemini: '' })
})

it('does not crash when stored key data is malformed', () => {
  localStorage.setItem('ai-image-studio:api-keys', '{broken')
  expect(readKeys()).toEqual({ openai: '', gemini: '' })
})
