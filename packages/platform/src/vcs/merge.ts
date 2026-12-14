/**
 * Three-way merge of two versions of a Scratch project that share history, one sprite (or the Stage) at a time:
 * a sprite changed on one side only takes that side, and a sprite changed differently on both sides is a conflict
 * the user resolves by choosing "ours" or "theirs" for it. Merging whole sprites keeps every script consistent,
 * which merging project.json line by line would not.
 */
import git from 'isomorphic-git'
import JSZip from 'jszip'
import type { SerializedProject, SerializedTarget } from '../sb3/types'
import { type Author, commitMerge, type ProjectRepo, readVersion } from './repo'

export type MergeSide = 'ours' | 'theirs'

/** What one side did to a sprite since the common version. */
export type MergeChange = 'added' | 'changed' | 'deleted'

export interface MergeConflict {
  /** Identifies the sprite in `MergeChoices`. */
  key: string
  name: string
  isStage: boolean
  ours: MergeChange
  theirs: MergeChange
}

/** The side to take for each conflicting sprite, by `MergeConflict.key`. */
export type MergeChoices = Record<string, MergeSide>

export interface ProjectMerge {
  /** Every sprite both sides changed differently, whether `choices` resolved it or not. */
  conflicts: MergeConflict[]
  /** The merged project; undefined while a conflict has no choice. */
  project?: SerializedProject
}

const STAGE_KEY = 'stage'
const keyOf = (target: SerializedTarget) => (target.isStage ? STAGE_KEY : `sprite:${target.name}`)

const byKey = (project: SerializedProject) => new Map(project.targets.map((target) => [keyOf(target), target]))

/** JSON with object keys sorted, so equal sprites compare equal whatever order their keys were saved in. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.keys(inner)
            .sort()
            .map((k) => [k, (inner as Record<string, unknown>)[k]]),
        )
      : inner,
  )

/** A sprite's content, without its place in the layer order (which moves when other sprites are reordered). */
const content = (target: SerializedTarget | undefined) =>
  target === undefined ? undefined : canonical({ ...target, layerOrder: undefined })

const same = (a: SerializedTarget | undefined, b: SerializedTarget | undefined) => content(a) === content(b)

const changeOf = (base: SerializedTarget | undefined, side: SerializedTarget | undefined): MergeChange => {
  if (side === undefined) return 'deleted'
  return base === undefined ? 'added' : 'changed'
}

interface Reference {
  type: 'variable' | 'list' | 'broadcast'
  name: string
  id: string
}

const PRIMITIVE_TYPES: Record<number, Reference['type']> = { 11: 'broadcast', 12: 'variable', 13: 'list' }
const FIELD_TYPES: Record<string, Reference['type']> = {
  VARIABLE: 'variable',
  LIST: 'list',
  BROADCAST_OPTION: 'broadcast',
}

/** The variables, lists and broadcasts a sprite's blocks use. */
const referencesOf = (target: SerializedTarget): Reference[] => {
  const references: Reference[] = []
  const addPrimitive = (value: unknown) => {
    if (!Array.isArray(value)) return
    const type = PRIMITIVE_TYPES[value[0] as number]
    if (type && typeof value[2] === 'string') references.push({ type, name: String(value[1]), id: value[2] })
  }
  for (const block of Object.values(target.blocks)) {
    if (Array.isArray(block)) {
      addPrimitive(block)
      continue
    }
    for (const input of Object.values(block.inputs)) {
      if (Array.isArray(input)) for (const item of input.slice(1)) addPrimitive(item)
    }
    for (const [name, field] of Object.entries(block.fields)) {
      const type = FIELD_TYPES[name]
      if (type && Array.isArray(field) && typeof field[1] === 'string') {
        references.push({ type, name: String(field[0]), id: field[1] })
      }
    }
  }
  return references
}

const isDefined = (target: SerializedTarget, stage: SerializedTarget, ref: Reference) => {
  if (ref.type === 'broadcast') return ref.id in stage.broadcasts
  const table = ref.type === 'variable' ? 'variables' : 'lists'
  return ref.id in target[table] || ref.id in stage[table]
}

/**
 * Give the merged Stage every global variable, list and broadcast that the merged sprites use but that the side
 * the Stage was taken from does not have (e.g. a sprite taken from "theirs" using a variable "theirs" added).
 */
const addMissingGlobals = (targets: SerializedTarget[], sources: SerializedProject[]) => {
  const stage = targets.find((target) => target.isStage)
  if (!stage) throw new Error('mergeProjects: the merged project has no Stage')
  for (const target of targets) {
    for (const ref of referencesOf(target)) {
      if (isDefined(target, stage, ref)) continue
      if (ref.type === 'broadcast') {
        stage.broadcasts[ref.id] = ref.name
        continue
      }
      const all = sources.flatMap((project) => project.targets)
      if (ref.type === 'variable') {
        const found = all.map((source) => source.variables[ref.id]).find((value) => value !== undefined)
        stage.variables[ref.id] = found ?? [ref.name, 0]
      } else {
        const found = all.map((source) => source.lists[ref.id]).find((value) => value !== undefined)
        stage.lists[ref.id] = found ?? [ref.name, []]
      }
    }
  }
}

interface Monitor {
  id: string
  spriteName?: string | null
}

/** Merge two versions of a project, given the version both came from. Does not change its arguments. */
export const mergeProjects = (
  base: SerializedProject,
  ours: SerializedProject,
  theirs: SerializedProject,
  choices: MergeChoices = {},
): ProjectMerge => {
  const [baseTargets, ourTargets, theirTargets] = [byKey(base), byKey(ours), byKey(theirs)]
  const keys = [...new Set([...ourTargets.keys(), ...theirTargets.keys(), ...baseTargets.keys()])]
  const conflicts: MergeConflict[] = []
  const taken: SerializedTarget[] = []
  for (const key of keys) {
    const [b, o, t] = [baseTargets.get(key), ourTargets.get(key), theirTargets.get(key)]
    let pick: SerializedTarget | undefined
    if (same(o, t) || same(b, t)) pick = o
    else if (same(b, o)) pick = t
    else {
      // Not the same on both sides, so at least one side has the sprite.
      const example = o ?? t
      if (!example) throw new Error(`mergeProjects: no side has ${key}`)
      conflicts.push({
        key,
        name: example.name,
        isStage: example.isStage,
        ours: changeOf(b, o),
        theirs: changeOf(b, t),
      })
      const choice = choices[key]
      if (!choice) continue
      pick = choice === 'ours' ? o : t
    }
    if (pick) taken.push(structuredClone(pick))
  }
  if (conflicts.some((conflict) => !choices[conflict.key])) return { conflicts }

  const stage = taken.filter((target) => target.isStage)
  const sprites = taken
    .filter((target) => !target.isStage)
    .sort((a, b) => Number(a.layerOrder ?? 0) - Number(b.layerOrder ?? 0))
  sprites.forEach((sprite, index) => {
    sprite.layerOrder = index + 1
  })
  const targets = [...stage, ...sprites]
  addMissingGlobals(targets, [ours, theirs])

  const spriteNames = new Set(sprites.map((sprite) => sprite.name))
  const ourMonitors = (ours.monitors ?? []) as Monitor[]
  const ourMonitorIds = new Set(ourMonitors.map((monitor) => monitor.id))
  const monitors = [
    ...ourMonitors,
    ...((theirs.monitors ?? []) as Monitor[]).filter((monitor) => !ourMonitorIds.has(monitor.id)),
  ].filter((monitor) => !monitor.spriteName || spriteNames.has(monitor.spriteName))

  return {
    conflicts,
    project: {
      ...ours,
      targets,
      monitors: structuredClone(monitors),
      extensions: [...new Set([...ours.extensions, ...theirs.extensions])],
    },
  }
}

const readProject = async (zip: JSZip): Promise<SerializedProject> => {
  const file = zip.file('project.json')
  if (!file) throw new Error('This .sb3 file has no project.json')
  return JSON.parse(await file.async('string')) as SerializedProject
}

/** The asset files (`<md5>.<ext>`) a project's costumes and sounds use. */
const assetFiles = (project: SerializedProject): Set<string> => {
  const names = new Set<string>()
  for (const target of project.targets) {
    for (const asset of [...((target.costumes ?? []) as object[]), ...((target.sounds ?? []) as object[])]) {
      const { md5ext, assetId, dataFormat } = asset as { md5ext?: string; assetId?: string; dataFormat?: string }
      names.add(md5ext ?? `${assetId}.${dataFormat}`)
    }
  }
  return names
}

/** `mergeProjects` on .sb3 files; the merged file takes each costume and sound from whichever side has it. */
export const mergeSb3 = async (
  base: ArrayBuffer,
  ours: ArrayBuffer,
  theirs: ArrayBuffer,
  choices: MergeChoices = {},
): Promise<{ conflicts: MergeConflict[]; sb3?: ArrayBuffer }> => {
  const [baseZip, ourZip, theirZip] = await Promise.all([
    JSZip.loadAsync(base),
    JSZip.loadAsync(ours),
    JSZip.loadAsync(theirs),
  ])
  const merged = mergeProjects(
    await readProject(baseZip),
    await readProject(ourZip),
    await readProject(theirZip),
    choices,
  )
  if (!merged.project) return { conflicts: merged.conflicts }
  const zip = new JSZip()
  zip.file('project.json', JSON.stringify(merged.project))
  for (const name of assetFiles(merged.project)) {
    const file = ourZip.file(name) ?? theirZip.file(name)
    // A version saved without one of its assets stays that way, as `readVersion` would rebuild it.
    if (!file) console.warn(`mergeSb3: neither side has the asset ${name}; the merged project goes without it`)
    else zip.file(name, await file.async('uint8array'))
  }
  return {
    conflicts: merged.conflicts,
    sb3: await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }),
  }
}

/**
 * Merge commit `theirs` into the current branch. Returns the conflicts and, once `choices` resolves them all, the
 * merge commit. The working tree then holds the merged project; reload the editor from `readVersion(oid)`.
 */
export const mergeIntoCurrent = async (
  repo: ProjectRepo,
  theirs: string,
  message: string,
  author: Author,
  choices: MergeChoices = {},
): Promise<{ conflicts: MergeConflict[]; oid?: string }> => {
  const ours = await git.resolveRef({ ...repo, ref: 'HEAD' })
  const [base] = (await git.findMergeBase({ ...repo, oids: [ours, theirs] })) as string[]
  if (!base) throw new Error('mergeIntoCurrent: these versions share no history')
  const [baseSb3, ourSb3, theirSb3] = await Promise.all([
    readVersion(repo, base),
    readVersion(repo, ours),
    readVersion(repo, theirs),
  ])
  const { conflicts, sb3 } = await mergeSb3(baseSb3, ourSb3, theirSb3, choices)
  if (!sb3) return { conflicts }
  return { conflicts, oid: await commitMerge(repo, sb3, theirs, message, author) }
}
