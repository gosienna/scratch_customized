import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import git from 'isomorphic-git'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { lowerProject } from '../../src/compat/lower'
import type { SerializedProject } from '../../src/sb3/types'
import { applyText } from '../../src/text'
import { cloneBundle, createBundle, pullFromBundle } from '../../src/vcs/bundle'
import {
  commitProject,
  createBranch,
  currentBranch,
  deleteBranch,
  diffVersions,
  isBranchMerged,
  listBranches,
  listVersions,
  mergeBranch,
  openProjectRepo,
  readVersion,
  type ProjectRepo,
  switchBranch,
} from '../../src/vcs/repo'
import { customFeaturesProject } from '../fixtures/custom-features'
import { canonicalScripts } from '../helpers'
import { createVm, validateWithScratchParser } from './vm-helpers'

let dir: string
let repo: ProjectRepo
const me = { name: 'Tester' }

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-vcs-'))
  repo = await openProjectRepo(fs, dir)
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

/** Load project JSON into a VM and save it as .sb3. */
const sb3Of = async (project: SerializedProject): Promise<ArrayBuffer> => {
  const vm = createVm()
  await vm.loadProject(JSON.parse(JSON.stringify(project)))
  const blob: Blob = await vm.saveProjectSb3()
  return blob.arrayBuffer()
}

const projectOf = async (sb3: ArrayBuffer): Promise<SerializedProject> => {
  const vm = createVm()
  await vm.loadProject(sb3)
  return JSON.parse(vm.toJSON())
}

test('commits versions, rebuilds them, diffs them and keeps branches apart', async () => {
  const first = lowerProject(customFeaturesProject())
  const firstSb3 = await sb3Of(first)
  const firstOid = await commitProject(repo, firstSb3, 'First version', me)
  expect(firstOid).toMatch(/^[0-9a-f]{40}$/)
  expect(await commitProject(repo, firstSb3, 'Nothing changed', me)).toBeNull()
  expect(fs.readdirSync(path.join(dir, 'text'))).toEqual(['Sprite1.py', 'Stage.py'])

  const loaded = await projectOf(firstSb3)
  const second = applyText(loaded, 'Sprite1', 'when flag_clicked:\n    say("hello")\n', 'python')
  const secondOid = await commitProject(repo, await sb3Of(second), 'Say hello', me)
  if (!firstOid || !secondOid) throw new Error('expected two commits')

  const versions = await listVersions(repo)
  expect(versions.map((v) => v.message)).toEqual(['Say hello', 'First version'])

  const diff = await diffVersions(repo, firstOid, secondOid)
  expect(diff.scripts.map((s) => s.sprite)).toEqual(['Sprite1'])
  expect(diff.scripts[0]?.patch).toContain('+    say("hello")')
  expect(diff.scripts[0]?.patch).toContain('-    count = 0')
  expect(diff.assetsAdded).toEqual([])

  // An old version rebuilds into a valid .sb3 with the same program.
  const rebuilt = await readVersion(repo, firstOid)
  const rebuiltProject = await projectOf(rebuilt)
  await validateWithScratchParser(rebuiltProject)
  expect(rebuiltProject.targets.map(canonicalScripts)).toEqual(
    (await projectOf(firstSb3)).targets.map(canonicalScripts),
  )

  // Branches.
  await createBranch(repo, 'experiment')
  expect(await currentBranch(repo)).toBe('experiment')
  const third = applyText(second, 'Sprite1', 'when flag_clicked:\n    say("experiment")\n', 'python')
  await commitProject(repo, await sb3Of(third), 'Try something', me)
  expect((await listVersions(repo)).length).toBe(3)

  const mainSb3 = await switchBranch(repo, 'main')
  expect(await currentBranch(repo)).toBe('main')
  expect((await listVersions(repo)).length).toBe(2)
  expect(JSON.stringify(await projectOf(mainSb3))).toContain('"hello"')
  expect((await listBranches(repo)).sort()).toEqual(['experiment', 'main'])
})

describe('merging', () => {
  const start = () => lowerProject(customFeaturesProject())
  const sayIn = (p: SerializedProject, target: string, text: string) =>
    applyText(p, target, `when flag_clicked:\n    say("${text}")\n`, 'python')

  /** Add an SVG costume to a sprite of an .sb3. */
  const withCostume = async (sb3: ArrayBuffer, sprite: string, svg: string): Promise<ArrayBuffer> => {
    const zip = await JSZip.loadAsync(sb3)
    const json = await zip.file('project.json')?.async('string')
    if (!json) throw new Error('withCostume: no project.json')
    const project = JSON.parse(json) as SerializedProject
    const md5 = createHash('md5').update(svg).digest('hex')
    const target = project.targets.find((t) => t.name === sprite)
    if (!target) throw new Error(`withCostume: no sprite ${sprite}`)
    ;(target.costumes as unknown[]).push({
      name: 'extra',
      assetId: md5,
      md5ext: `${md5}.svg`,
      dataFormat: 'svg',
      rotationCenterX: 0,
      rotationCenterY: 0,
    })
    zip.file('project.json', JSON.stringify(project))
    zip.file(`${md5}.svg`, svg)
    return zip.generateAsync({ type: 'arraybuffer' })
  }

  test('fast-forwards when the current branch has nothing new', async () => {
    await commitProject(repo, await sb3Of(start()), 'First', me)
    await createBranch(repo, 'b')
    await commitProject(repo, await sb3Of(sayIn(start(), 'Sprite1', 'on b')), 'On b', me)
    await switchBranch(repo, 'main')
    const result = await mergeBranch(repo, 'b', { author: me })
    expect(result.status).toBe('fast-forward')
    expect((await listVersions(repo)).map((v) => v.message)).toEqual(['On b', 'First'])
    expect(await mergeBranch(repo, 'b', { author: me })).toEqual({ status: 'up-to-date' })
  })

  test('merges a sprite changed on one branch and the Stage changed on the other, with a new costume', async () => {
    const first = start()
    await commitProject(repo, await sb3Of(first), 'First', me)
    await createBranch(repo, 'b')
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'
    await commitProject(
      repo,
      await withCostume(await sb3Of(sayIn(first, 'Sprite1', 'on b')), 'Sprite1', svg),
      'b',
      me,
    )
    await switchBranch(repo, 'main')
    await commitProject(repo, await sb3Of(sayIn(first, 'Stage', 'backdrop')), 'main', me)

    const result = await mergeBranch(repo, 'b', { author: me })
    if (result.status !== 'merged') throw new Error(`expected a merge, got ${result.status}`)
    const { commit } = await git.readCommit({ ...repo, oid: result.oid })
    expect(commit.parent).toHaveLength(2)
    expect(commit.message.trim()).toBe('Merge b into main')

    const merged = await projectOf(await readVersion(repo, result.oid))
    await validateWithScratchParser(merged)
    const text = (name: string) => JSON.stringify(merged.targets.find((t) => t.name === name)?.blocks)
    expect(text('Sprite1')).toContain('on b')
    expect(text('Stage')).toContain('backdrop')
    const sprite = merged.targets.find((t) => t.name === 'Sprite1')
    expect((sprite?.costumes as { name: string }[]).map((c) => c.name)).toContain('extra')
    expect(await isBranchMerged(repo, 'b')).toBe(true)
  })

  test('reports a sprite both branches changed, then merges with the chosen side', async () => {
    const first = start()
    await commitProject(repo, await sb3Of(first), 'First', me)
    await createBranch(repo, 'b')
    await commitProject(repo, await sb3Of(sayIn(first, 'Sprite1', 'theirs')), 'b', me)
    await switchBranch(repo, 'main')
    await commitProject(repo, await sb3Of(sayIn(first, 'Sprite1', 'mine')), 'main', me)
    const head = (await listVersions(repo))[0]?.oid

    const result = await mergeBranch(repo, 'b', { author: me })
    if (result.status !== 'conflicts') throw new Error(`expected conflicts, got ${result.status}`)
    expect(result.conflicts.map((c) => [c.target, c.parts])).toEqual([['Sprite1', ['scripts']]])
    expect(result.conflicts[0]?.ours).toContain('+    say("mine")')
    expect(result.conflicts[0]?.theirs).toContain('+    say("theirs")')
    expect((await listVersions(repo))[0]?.oid).toBe(head)
    expect(await isBranchMerged(repo, 'b')).toBe(false)

    const resolved = await mergeBranch(repo, 'b', { author: me, resolutions: { Sprite1: 'theirs' } })
    if (resolved.status !== 'merged') throw new Error(`expected a merge, got ${resolved.status}`)
    const merged = await projectOf(resolved.sb3)
    expect(JSON.stringify(merged.targets.find((t) => t.name === 'Sprite1')?.blocks)).toContain('theirs')
  })

  test("shows a comment both branches changed differently in the conflict's diffs", async () => {
    const withComment = (text: string) => {
      const p = start()
      const sprite = p.targets.find((t) => t.name === 'Sprite1')
      if (!sprite) throw new Error('no Sprite1')
      sprite.comments = { note: { blockId: null, x: 0, y: 0, width: 200, height: 200, minimized: false, text } }
      return p
    }
    await commitProject(repo, await sb3Of(start()), 'First', me)
    await createBranch(repo, 'b')
    await commitProject(repo, await sb3Of(withComment('their note')), 'b', me)
    await switchBranch(repo, 'main')
    await commitProject(repo, await sb3Of(withComment('my note')), 'main', me)

    const result = await mergeBranch(repo, 'b', { author: me })
    if (result.status !== 'conflicts') throw new Error(`expected conflicts, got ${result.status}`)
    expect(result.conflicts[0]?.ours).toContain('+- "my note"')
    expect(result.conflicts[0]?.theirs).toContain('+- "their note"')
  })

  test('deletes a branch, but not the current one', async () => {
    await commitProject(repo, await sb3Of(start()), 'First', me)
    await createBranch(repo, 'b')
    await expect(deleteBranch(repo, 'b')).rejects.toThrow('current branch')
    await switchBranch(repo, 'main')
    await deleteBranch(repo, 'b')
    expect(await listBranches(repo)).toEqual(['main'])
  })

  test('pulls a backup changed elsewhere and merges it', async () => {
    const first = start()
    await commitProject(repo, await sb3Of(first), 'First', me)
    const other = await cloneBundle(fs, path.join(dir, 'other'), (await createBundle(repo)).bytes)
    await commitProject(other, await sb3Of(sayIn(first, 'Stage', 'elsewhere')), 'Elsewhere', me)
    await commitProject(repo, await sb3Of(sayIn(first, 'Sprite1', 'here')), 'Here', me)

    const result = await pullFromBundle(repo, (await createBundle(other)).bytes, { author: me })
    if (result.status !== 'merged') throw new Error(`expected a merge, got ${result.status}`)
    const merged = await projectOf(result.sb3)
    expect(JSON.stringify(merged.targets.map((t) => t.blocks))).toContain('elsewhere')
    expect(JSON.stringify(merged.targets.map((t) => t.blocks))).toContain('here')
    expect((await pullFromBundle(repo, (await createBundle(other)).bytes, { author: me })).status).toBe('up-to-date')
  })
})
