import { expect, test } from 'vitest'
import type { SerializedProject, SerializedTarget } from '../src/sb3/types'
import { describeTarget, mergeProjects } from '../src/vcs/merge'
import { block, project, target } from './helpers'

/** A script that says `text` when the flag is clicked. */
const says = (text: string) => ({
  hat: block('event_whenflagclicked', { topLevel: true, x: 0, y: 0, next: 'say' }),
  say: block('looks_say', { parent: 'hat', inputs: { MESSAGE: [1, [10, text]] } }),
})

const stage = (extra: Partial<SerializedTarget> = {}) => target('Stage', true, extra)

const twoSprites = (cat: Partial<SerializedTarget> = {}, dog: Partial<SerializedTarget> = {}, st = stage()) => {
  const p = project(target('Cat', false, cat), st)
  p.targets.push(target('Dog', false, { layerOrder: 2, ...dog }))
  return p
}

const named = (p: SerializedProject, name: string) => p.targets.find((t) => t.name === name)

test('keeps changes each side made to different sprites', () => {
  const base = twoSprites()
  const ours = twoSprites({ blocks: says('meow') })
  const theirs = twoSprites({}, { blocks: says('woof') })
  const { project: merged, conflicts } = mergeProjects(base, ours, theirs)
  expect(conflicts).toEqual([])
  expect(named(merged, 'Cat')?.blocks).toEqual(says('meow'))
  expect(named(merged, 'Dog')?.blocks).toEqual(says('woof'))
})

test('a sprite deleted on one side and unchanged on the other is deleted; one added on either side is kept', () => {
  const base = twoSprites()
  const ours = project(target('Cat', false), stage())
  const theirs = twoSprites()
  theirs.targets.push(target('Fish', false, { layerOrder: 3 }))
  const { project: merged } = mergeProjects(base, ours, theirs)
  expect(merged.targets.map((t) => t.name)).toEqual(['Stage', 'Cat', 'Fish'])
  expect(merged.targets.map((t) => t.layerOrder)).toEqual([0, 1, 2])
})

test('a sprite both sides changed is a conflict, settled by the resolution', () => {
  const base = twoSprites()
  const ours = twoSprites({ blocks: says('mine') })
  const theirs = twoSprites({ blocks: says('theirs') })
  expect(mergeProjects(base, ours, theirs).conflicts).toEqual([{ target: 'Cat', parts: ['scripts'] }])
  const keepTheirs = mergeProjects(base, ours, theirs, { Cat: 'theirs' })
  expect(keepTheirs.conflicts).toEqual([])
  expect(named(keepTheirs.project, 'Cat')?.blocks).toEqual(says('theirs'))
  expect(named(mergeProjects(base, ours, theirs, { Cat: 'ours' }).project, 'Cat')?.blocks).toEqual(says('mine'))
})

test("one side changing a sprite's costumes and the other its scripts is not a conflict", () => {
  // Opening a version re-saves SVG costumes, which gives them new asset ids.
  const costume = (assetId: string) => ({ name: 'costume1', assetId, md5ext: `${assetId}.svg`, dataFormat: 'svg' })
  const base = twoSprites({ costumes: [costume('aaa')] })
  const ours = twoSprites({ costumes: [costume('bbb')] })
  const theirs = twoSprites({ costumes: [costume('aaa')], blocks: says('hi') })
  const { project: merged, conflicts } = mergeProjects(base, ours, theirs)
  expect(conflicts).toEqual([])
  expect(named(merged, 'Cat')?.costumes).toEqual([costume('bbb')])
  expect(named(merged, 'Cat')?.blocks).toEqual(says('hi'))
})

test("a sprite whose scripts both sides changed takes the chosen side's scripts, and merges the rest", () => {
  const costume = { name: 'new', assetId: 'ccc', md5ext: 'ccc.svg', dataFormat: 'svg' }
  const base = twoSprites()
  const ours = twoSprites({ blocks: says('mine'), costumes: [costume] })
  const theirs = twoSprites({ blocks: says('theirs') })
  const { project: merged } = mergeProjects(base, ours, theirs, { Cat: 'theirs' })
  expect(named(merged, 'Cat')?.blocks).toEqual(says('theirs'))
  expect(named(merged, 'Cat')?.costumes).toEqual([costume])
})

test('running the project (positions, variable values) is not a conflict; ours wins', () => {
  const base = twoSprites({ x: 0, variables: { v: ['speed', 0] } })
  const ours = twoSprites({ x: 10, variables: { v: ['speed', 3] } })
  const theirs = twoSprites({ x: 20, variables: { v: ['speed', 5] }, blocks: says('hi') })
  const { project: merged, conflicts } = mergeProjects(base, ours, theirs)
  expect(conflicts).toEqual([])
  const cat = named(merged, 'Cat')
  expect(cat?.blocks).toEqual(says('hi'))
  expect(cat?.x).toBe(10)
})

test('global variables added on each side are both kept, whichever backdrop code is kept', () => {
  const base = twoSprites()
  const ours = twoSprites({}, {}, stage({ variables: { a: ['lives', 3] }, blocks: says('ours') }))
  const theirs = twoSprites({}, {}, stage({ variables: { b: ['score', 0] }, blocks: says('theirs') }))
  expect(mergeProjects(base, ours, theirs).conflicts).toEqual([{ target: 'Stage', parts: ['scripts'] }])
  const { project: merged } = mergeProjects(base, ours, theirs, { Stage: 'theirs' })
  const st = merged.targets.find((t) => t.isStage)
  expect(st?.blocks).toEqual(says('theirs'))
  expect(st?.variables).toEqual({ a: ['lives', 3], b: ['score', 0] })
})

test('a global variable deleted on one side and unchanged on the other is deleted', () => {
  const base = twoSprites({}, {}, stage({ variables: { a: ['lives', 3] } }))
  const ours = twoSprites({}, {}, stage())
  const theirs = twoSprites({}, {}, stage({ variables: { a: ['lives', 3] }, broadcasts: { m: 'go' } }))
  const st = mergeProjects(base, ours, theirs).project.targets.find((t) => t.isStage)
  expect(st?.variables).toEqual({})
  expect(st?.broadcasts).toEqual({ m: 'go' })
})

test('extensions are the union of both sides', () => {
  const base = twoSprites()
  const ours = { ...twoSprites(), extensions: ['pen'] }
  const theirs = { ...twoSprites(), extensions: ['music', 'pen'] }
  expect(mergeProjects(base, ours, theirs).project.extensions).toEqual(['pen', 'music'])
})

const note = (text: string) => ({ blockId: null, x: 10, y: 20, width: 200, height: 200, minimized: false, text })

test('different comments on each side are a scripts conflict', () => {
  const base = twoSprites()
  const ours = twoSprites({ comments: { c: note('mine') } })
  const theirs = twoSprites({ comments: { c: note('theirs') } })
  expect(mergeProjects(base, ours, theirs).conflicts).toEqual([{ target: 'Cat', parts: ['scripts'] }])
})

test('lists every part that both sides changed', () => {
  const costume = (name: string) => ({ name, assetId: 'aaa', md5ext: 'aaa.svg', dataFormat: 'svg' })
  const base = twoSprites()
  const ours = twoSprites({ comments: { c: note('mine') }, costumes: [costume('a')] })
  const theirs = twoSprites({ comments: { c: note('theirs') }, costumes: [costume('b')] })
  expect(mergeProjects(base, ours, theirs).conflicts).toEqual([{ target: 'Cat', parts: ['scripts', 'costumes'] }])
})

test('describes what can conflict: scripts, comments, costumes, sounds, variables and lists', () => {
  const text = describeTarget(
    target('Cat', false, {
      blocks: says('hi'),
      comments: { c: note('remember to jump'), d: { ...note('on a block'), blockId: 'say' } },
      costumes: [
        { name: 'walk', assetId: 'bcf454acf82e', dataFormat: 'svg', rotationCenterX: 48, rotationCenterY: 50 },
      ],
      sounds: [{ name: 'Meow', assetId: '83c36d806dc9', dataFormat: 'wav' }],
      variables: { v: ['speed', 3] },
      lists: { l: ['items', []] },
    }),
  )
  expect(text).toContain('say("hi")')
  expect(text).toContain('"remember to jump" (on the code area at 10, 20)')
  expect(text).toContain('"on a block" (on a looks_say block)')
  expect(text).toContain('walk (svg, image bcf454a, center 48, 50)')
  expect(text).toContain('Meow (wav, sound 83c36d8)')
  expect(text).toContain('speed')
  expect(text).toContain('items')
})
