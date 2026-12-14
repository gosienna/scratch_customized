import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import git from 'isomorphic-git'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { lowerProject } from '../../src/compat/lower'
import type { SerializedProject, SerializedTarget } from '../../src/sb3/types'
import { applyText } from '../../src/text'
import { cloneBundle, createBundle, fetchBundle } from '../../src/vcs/bundle'
import { mergeIntoCurrent, mergeProjects } from '../../src/vcs/merge'
import { commitProject, headVersion, openProjectRepo, type ProjectRepo, readVersion } from '../../src/vcs/repo'
import { customFeaturesProject } from '../fixtures/custom-features'
import { createVm, validateWithScratchParser } from './vm-helpers'

/** The value, which the test expects to be there. */
const defined = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('expected a value')
  return value
}

const target = (name: string, extra: Partial<SerializedTarget> = {}): SerializedTarget => ({
  isStage: name === 'Stage',
  name,
  variables: {},
  lists: {},
  broadcasts: {},
  blocks: {},
  comments: {},
  costumes: [],
  sounds: [],
  layerOrder: 0,
  ...extra,
})

const project = (...targets: SerializedTarget[]): SerializedProject => ({
  targets: [target('Stage'), ...targets],
  monitors: [],
  extensions: [],
  meta: { semver: '3.0.0' },
})

const saySomething = (text: string) => ({
  a: {
    opcode: 'looks_say',
    next: null,
    parent: null,
    inputs: { MESSAGE: [1, [10, text]] },
    fields: {},
    shadow: false,
    topLevel: true,
    x: 0,
    y: 0,
  },
})

const named = (merged: SerializedProject | undefined) => merged?.targets.map((t) => t.name)
const sprite = (merged: SerializedProject | undefined, name: string) => merged?.targets.find((t) => t.name === name)

describe('mergeProjects', () => {
  const base = project(target('Cat', { layerOrder: 1 }), target('Dog', { layerOrder: 2 }))

  test('takes each sprite from the side that changed it', () => {
    const ours = project(
      target('Cat', { layerOrder: 1, blocks: saySomething('meow') }),
      target('Dog', { layerOrder: 2 }),
    )
    const theirs = project(
      target('Cat', { layerOrder: 1 }),
      target('Dog', { layerOrder: 2, blocks: saySomething('woof') }),
    )
    const { conflicts, project: merged } = mergeProjects(base, ours, theirs)
    expect(conflicts).toEqual([])
    expect(named(merged)).toEqual(['Stage', 'Cat', 'Dog'])
    expect(sprite(merged, 'Cat')?.blocks).toEqual(saySomething('meow'))
    expect(sprite(merged, 'Dog')?.blocks).toEqual(saySomething('woof'))
  })

  test('keeps sprites added on either side and drops sprites deleted on one side only', () => {
    const ours = project(
      target('Cat', { layerOrder: 1 }),
      target('Dog', { layerOrder: 2 }),
      target('Bird', { layerOrder: 3 }),
    )
    const theirs = project(target('Cat', { layerOrder: 1 }), target('Fish', { layerOrder: 2 }))
    const { conflicts, project: merged } = mergeProjects(base, ours, theirs)
    expect(conflicts).toEqual([])
    expect(named(merged)).toEqual(['Stage', 'Cat', 'Fish', 'Bird'])
    expect(merged?.targets.map((t) => t.layerOrder)).toEqual([0, 1, 2, 3])
  })

  test('reports sprites both sides changed, and merges once each has a choice', () => {
    const ours = project(target('Cat', { layerOrder: 1, blocks: saySomething('mine') }))
    const theirs = project(
      target('Cat', { layerOrder: 1, blocks: saySomething('theirs') }),
      target('Dog', { layerOrder: 2, blocks: saySomething('woof') }),
    )
    const unresolved = mergeProjects(base, ours, theirs)
    expect(unresolved.project).toBeUndefined()
    expect(unresolved.conflicts).toEqual([
      { key: 'sprite:Cat', name: 'Cat', isStage: false, ours: 'changed', theirs: 'changed' },
      { key: 'sprite:Dog', name: 'Dog', isStage: false, ours: 'deleted', theirs: 'changed' },
    ])
    const resolved = mergeProjects(base, ours, theirs, { 'sprite:Cat': 'theirs', 'sprite:Dog': 'ours' })
    expect(named(resolved.project)).toEqual(['Stage', 'Cat'])
    expect(sprite(resolved.project, 'Cat')?.blocks).toEqual(saySomething('theirs'))
  })

  test('adds the globals a sprite from the other side uses to the Stage', () => {
    const uses = {
      a: {
        opcode: 'data_setvariableto',
        next: 'b',
        parent: null,
        inputs: { VALUE: [1, [10, '1']] },
        fields: { VARIABLE: ['lives', 'v1'] },
        shadow: false,
        topLevel: true,
      },
      b: {
        opcode: 'event_broadcast',
        next: null,
        parent: 'a',
        inputs: { BROADCAST_INPUT: [1, [11, 'go', 'm1']] },
        fields: {},
        shadow: false,
        topLevel: false,
      },
    }
    const theirStage = target('Stage', { variables: { v1: ['lives', 3] }, broadcasts: { m1: 'go' } })
    const ourStage = target('Stage', { variables: { v2: ['score', 0] } })
    const ours = {
      ...project(target('Cat', { layerOrder: 1 })),
      targets: [ourStage, target('Cat', { layerOrder: 1 })],
    }
    const theirs = {
      ...project(),
      targets: [theirStage, target('Cat', { layerOrder: 1, blocks: uses as SerializedTarget['blocks'] })],
    }
    const { conflicts, project: merged } = mergeProjects(base, ours, theirs, { stage: 'ours' })
    expect(conflicts.map((c) => c.key)).toEqual(['stage'])
    const stage = merged?.targets[0]
    expect(stage?.variables).toEqual({ v2: ['score', 0], v1: ['lives', 3] })
    expect(stage?.broadcasts).toEqual({ m1: 'go' })
  })

  test('does not change its arguments', () => {
    const ours = project(target('Cat', { layerOrder: 5, blocks: saySomething('mine') }))
    const copy = structuredClone(ours)
    mergeProjects(base, ours, project(target('Cat', { layerOrder: 1 })))
    expect(ours).toEqual(copy)
  })
})

describe('mergeIntoCurrent', () => {
  let root: string
  let repo: ProjectRepo
  const me = { name: 'Tester' }

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-merge-'))
    repo = await openProjectRepo(fs, path.join(root, 'a'))
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  const sb3Of = async (json: SerializedProject): Promise<ArrayBuffer> => {
    const vm = createVm()
    await vm.loadProject(JSON.parse(JSON.stringify(json)))
    return (await vm.saveProjectSb3()).arrayBuffer()
  }
  const base = () => lowerProject(customFeaturesProject())
  const spriteNames = () => base().targets.map((t) => t.name)
  // A sprite's change is a script; the Stage's is a variable's value (the Stage cannot say anything).
  const say = (json: SerializedProject, spriteName: string, text: string) => {
    if (spriteName !== 'Stage')
      return applyText(json, spriteName, `when flag_clicked:\n    say("${text}")\n`, 'python')
    const changed = structuredClone(json)
    defined(changed.targets[0]).variables.gScore = ['score', text]
    return changed
  }

  test('merges changes to different sprites made on two computers into a commit with both parents', async () => {
    const [second, first] = spriteNames()
    await commitProject(repo, await sb3Of(base()), 'Start', me)
    const other = await cloneBundle(fs, path.join(root, 'other'), (await createBundle(repo)).bytes)

    await commitProject(repo, await sb3Of(say(base(), defined(first), 'here')), 'Here', me)
    await commitProject(other, await sb3Of(say(base(), defined(second), 'there')), 'There', me)
    const theirs = defined(await headVersion(other))
    await fetchBundle(repo, (await createBundle(other)).bytes)
    const ours = defined(await headVersion(repo))

    const result = await mergeIntoCurrent(repo, theirs, 'Merged', me)
    expect(result.conflicts).toEqual([])
    const { commit } = await git.readCommit({ ...repo, oid: defined(result.oid) })
    expect(commit.parent).toEqual([ours, theirs])

    const zip = await JSZip.loadAsync(await readVersion(repo, defined(result.oid)))
    const merged = JSON.parse(
      await defined(zip.file('project.json') ?? undefined).async('string'),
    ) as SerializedProject
    const text = JSON.stringify(merged)
    expect(text).toContain('here')
    expect(text).toContain('there')
    await validateWithScratchParser(merged)
    const vm = createVm()
    await vm.loadProject(await readVersion(repo, defined(result.oid)))
    expect(vm.runtime.targets.filter((t: { isOriginal: boolean }) => t.isOriginal)).toHaveLength(
      merged.targets.length,
    )
  })

  test('asks about a sprite both computers changed', async () => {
    const [, first] = spriteNames()
    await commitProject(repo, await sb3Of(base()), 'Start', me)
    const other = await cloneBundle(fs, path.join(root, 'other'), (await createBundle(repo)).bytes)
    await commitProject(repo, await sb3Of(say(base(), defined(first), 'here')), 'Here', me)
    await commitProject(other, await sb3Of(say(base(), defined(first), 'there')), 'There', me)
    const theirs = defined(await headVersion(other))
    await fetchBundle(repo, (await createBundle(other)).bytes)
    const before = await headVersion(repo)

    const asked = await mergeIntoCurrent(repo, theirs, 'Merged', me)
    expect(asked.oid).toBeUndefined()
    expect(asked.conflicts.map((c) => c.name)).toEqual([first])
    expect(await headVersion(repo)).toBe(before)

    const done = await mergeIntoCurrent(repo, theirs, 'Merged', me, { [defined(asked.conflicts[0]).key]: 'theirs' })
    const zip = await JSZip.loadAsync(await readVersion(repo, defined(done.oid)))
    const text = await defined(zip.file('project.json') ?? undefined).async('string')
    expect(text).toContain('there')
    expect(text).not.toContain('"here"')
  })
})
