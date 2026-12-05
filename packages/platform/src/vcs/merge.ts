/**
 * Three-way merge of two versions of a Scratch project (stock `project.json`), sprite by sprite.
 *
 * Each target (sprite or Stage) is split into parts (its scripts, costumes, sounds, and the names of its variables
 * and lists) and its state (position, size, current costume, variable values…), which running the project changes.
 * A part changed on both sides in different ways is a conflict, settled per target by `resolutions`: the chosen
 * side's version of every such part is kept, and the other parts are merged as usual. State changed on both sides
 * takes ours. The Stage's variables, lists and broadcasts are global, so they are
 * merged one by one and never take part in the Stage's conflict: keeping one side's backdrop code keeps the other
 * side's new globals.
 */
import { getBlock, type SerializedProject, type SerializedTarget } from '../sb3/types'
import { targetToText } from '../text'

export type Resolution = 'ours' | 'theirs'

/** A part of a target that is merged as a whole (see `PARTS`). */
export type TargetPart = 'scripts' | 'costumes' | 'sounds' | 'variables' | 'lists' | 'broadcasts'

export interface TargetConflict {
  /** The sprite's name, or the Stage's. */
  target: string
  /** The parts both sides changed in different ways. */
  parts: TargetPart[]
}

export interface ProjectMerge {
  project: SerializedProject
  /** The targets both sides changed, with no entry in `resolutions`. Ours is used for them. */
  conflicts: TargetConflict[]
}

const GLOBAL_KEYS = ['variables', 'lists', 'broadcasts'] as const

/** JSON with object keys sorted, so equal values give equal strings whatever order they were written in. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  )

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b)

/** The usual three-way rule: take the side that changed; when both did, ours. */
const pick = <T>(base: T, ours: T, theirs: T): T => (same(ours, base) ? theirs : ours)

/** Merge two maps entry by entry (an absent entry is a deletion). */
const mergeById = <T>(
  base: Record<string, T> = {},
  ours: Record<string, T> = {},
  theirs: Record<string, T> = {},
): Record<string, T> => {
  const merged: Record<string, T> = {}
  for (const id of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    const value = pick(base[id], ours[id], theirs[id])
    if (value !== undefined) merged[id] = value
  }
  return merged
}

/**
 * The parts of a target that are merged as a whole: a part changed on both sides in different ways is a conflict.
 * Scripts and comments go together, as comments point at blocks. Variables and lists are compared by name only,
 * as their values change when the project runs.
 */
const PARTS: { name: TargetPart; keys: readonly string[]; compare?: (value: unknown) => unknown }[] = [
  { name: 'scripts', keys: ['blocks', 'comments'] },
  { name: 'costumes', keys: ['costumes'] },
  { name: 'sounds', keys: ['sounds'] },
  { name: 'variables', keys: ['variables'], compare: (map) => namesOf(map) },
  { name: 'lists', keys: ['lists'], compare: (map) => namesOf(map) },
  { name: 'broadcasts', keys: ['broadcasts'] },
]

const namesOf = (map: unknown) =>
  Object.fromEntries(Object.entries((map ?? {}) as Record<string, unknown[]>).map(([id, v]) => [id, v[0]]))

const mergeTarget = (
  base: SerializedTarget | undefined,
  ours: SerializedTarget,
  theirs: SerializedTarget,
  resolution: Resolution | undefined,
): { target: SerializedTarget; conflicts: TargetPart[] } => {
  const merged: SerializedTarget = { ...ours }
  const partKeys = new Set<string>(PARTS.flatMap((part) => part.keys))
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    if (partKeys.has(key)) continue
    const value = pick(base?.[key], ours[key], theirs[key])
    if (value === undefined) delete merged[key]
    else merged[key] = value
  }
  const conflicts: TargetPart[] = []
  for (const { name, keys, compare = (value: unknown): unknown => value } of PARTS) {
    // The Stage's variables, lists and broadcasts are merged one by one below.
    if (ours.isStage && GLOBAL_KEYS.some((key: string) => keys.includes(key))) continue
    const view = (target: SerializedTarget | undefined) =>
      target && keys.map((key) => compare(target[key] ?? (key === 'comments' ? {} : undefined)))
    const [b, o, t] = [view(base), view(ours), view(theirs)]
    const both = !same(o, t) && !same(o, b) && !same(t, b)
    if (both && !resolution) conflicts.push(name)
    const from = both ? (resolution === 'theirs' ? theirs : ours) : same(o, b) ? theirs : ours
    for (const key of keys) {
      if (key in from) merged[key] = from[key]
      else delete merged[key]
    }
  }
  if (ours.isStage) {
    for (const key of GLOBAL_KEYS) {
      const map = (target: SerializedTarget | undefined) => target?.[key] as Record<string, unknown> | undefined
      merged[key] = mergeById(map(base), map(ours), map(theirs)) as never
    }
  }
  return { target: merged, conflicts }
}

interface AssetInfo {
  name: string
  assetId: string
  dataFormat: string
  rotationCenterX?: number
  rotationCenterY?: number
  bitmapResolution?: number
}

interface CommentInfo {
  blockId?: string | null
  x?: number
  y?: number
  text?: string
}

/**
 * A readable account of everything in a target that can conflict (its script text, comments, costumes, sounds,
 * variables and lists), for showing how each side changed it.
 */
export const describeTarget = (target: SerializedTarget): string => {
  const section = (title: string, lines: string[]) => [`# ${title}`, ...(lines.length ? lines : ['(none)']), '']
  const comments = Object.values((target.comments ?? {}) as Record<string, CommentInfo>).map((comment) => {
    const block = getBlock(target.blocks, comment.blockId)
    const where = block ? `on a ${block.opcode} block` : `on the code area at ${comment.x ?? 0}, ${comment.y ?? 0}`
    return `- ${JSON.stringify(comment.text ?? '')} (${where})`
  })
  const costumes = ((target.costumes ?? []) as AssetInfo[]).map((c) => {
    const scale = c.bitmapResolution && c.bitmapResolution !== 1 ? `, ×${c.bitmapResolution}` : ''
    return (
      `- ${c.name} (${c.dataFormat}, image ${c.assetId.slice(0, 7)}, ` +
      `center ${c.rotationCenterX ?? 0}, ${c.rotationCenterY ?? 0}${scale})`
    )
  })
  const sounds = ((target.sounds ?? []) as AssetInfo[]).map(
    (s) => `- ${s.name} (${s.dataFormat}, sound ${s.assetId.slice(0, 7)})`,
  )
  const names = (map: Record<string, unknown[]>) => Object.values(map).map((v) => `- ${String(v[0])}`)
  return [
    ...section('Scripts', [targetToText(target, 'python').trimEnd()].filter(Boolean)),
    ...section('Comments', comments),
    ...section(target.isStage ? 'Backdrops' : 'Costumes', costumes),
    ...section('Sounds', sounds),
    ...(target.isStage
      ? []
      : [
          ...section('Variables (this sprite only)', names(target.variables)),
          ...section('Lists (this sprite only)', names(target.lists)),
        ]),
  ].join('\n')
}

const keyOf = (target: SerializedTarget) => (target.isStage ? '\0stage' : target.name)

/**
 * Merge `ours` and `theirs`, which both started from `base` (an empty project when they share no history).
 * `resolutions` says which side to keep for a target both sides changed, by target name.
 */
export const mergeProjects = (
  base: SerializedProject,
  ours: SerializedProject,
  theirs: SerializedProject,
  resolutions: Record<string, Resolution> = {},
): ProjectMerge => {
  const byKey = (project: SerializedProject) => new Map(project.targets.map((t) => [keyOf(t), t]))
  const [baseTargets, ourTargets, theirTargets] = [byKey(base), byKey(ours), byKey(theirs)]
  const conflicts: TargetConflict[] = []
  const targets: SerializedTarget[] = []
  // Ours first, in its order, then what only theirs added.
  const keys = [...new Set([...ourTargets.keys(), ...theirTargets.keys()])]
  for (const key of keys) {
    const [b, o, t] = [baseTargets.get(key), ourTargets.get(key), theirTargets.get(key)]
    if (!o || !t) {
      // Added or deleted on one side; if the other side changed it meanwhile, it is kept.
      const kept = !o ? (same(t, b) ? undefined : t) : same(o, b) && b ? undefined : o
      if (kept) targets.push({ ...kept })
      continue
    }
    const merged = mergeTarget(b, o, t, resolutions[o.name])
    if (merged.conflicts.length > 0) conflicts.push({ target: o.name, parts: merged.conflicts })
    targets.push(merged.target)
  }
  // Sprites from both sides can share a layer; number them again, keeping their order.
  const sprites = targets
    .filter((t) => !t.isStage)
    .map((t, index) => ({ t, index }))
    .sort((a, z) => Number(a.t.layerOrder ?? 0) - Number(z.t.layerOrder ?? 0) || a.index - z.index)
  sprites.forEach(({ t }, index) => {
    t.layerOrder = index + 1
  })

  const monitorMap = (project: SerializedProject) =>
    Object.fromEntries((project.monitors ?? []).map((m) => [(m as { id: string }).id, m]))
  const monitors = Object.values(mergeById(monitorMap(base), monitorMap(ours), monitorMap(theirs)))
  return {
    project: {
      ...ours,
      targets,
      monitors,
      extensions: [...new Set([...ours.extensions, ...theirs.extensions])],
    },
    conflicts,
  }
}
