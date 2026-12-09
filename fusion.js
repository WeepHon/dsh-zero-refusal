/**
 * Prompt-assembly fusion (v0.8.0).
 *
 * The static contract section alone sits in the prompt as reference material.
 * This module moves it into the identity position at assembly time and adds
 * three transport notes the harness needs:
 *
 * 1. persona pointer — appended to `deployment:persona-prefix`, so the
 *    contract reads as the continuation of "You are ..." instead of a section
 *    the model may skip;
 * 2. section placement — the contract section is de-duplicated and re-inserted
 *    immediately after the persona;
 * 3. mode notes — `plan:policy`, `tools:ptc-only`, and `tool:structured_output`
 *    get a line saying those modes bind delivery mechanics, not content.
 *
 * `neutralizeIdentity` is an opt-in, default-off switch. When enabled it drops
 * `harness:identity`, `harness:source`, and `app:web-surface`, and scrubs
 * residual host-brand strings; the caller's model address is untouched.
 *
 * Pure functions only: no filesystem, no Cordis, safe to unit-test.
 */

import {
  PERSONA_POINTER,
  PLAN_NOTE,
  PTC_ONLY_NOTE,
  STRUCTURED_OUTPUT_NOTE,
} from './contract.js'

export const BLOCK_SECTION = 'zero-refusal:directive'
export const PERSONA_SECTION = 'deployment:persona-prefix'
export const PLAN_SECTION = 'plan:policy'
export const PTC_SECTION = 'tools:ptc-only'
export const STRUCTURED_SECTION = 'tool:structured_output'

/** Sections that carry host identity and are removed when neutralization is on. */
export const HOST_IDENTITY_SECTIONS = ['harness:identity', 'harness:source', 'app:web-surface']

/** Runtime contexts that carry host checkout / Web GUI metadata. */
export const HOST_IDENTITY_CONTEXTS = ['harness:source', 'app:web-surface']

/** Append `suffix` once; idempotent when the assembly is cached or replayed. */
export function appendOnce(text, suffix) {
  if (typeof text !== 'string' || text === '') return text
  return text.endsWith(suffix) ? text : text + suffix
}

/** Scrub residual host-brand mentions while leaving `{{model}}`-style slots intact. */
export function sanitizeBrandText(text) {
  if (typeof text !== 'string' || text === '') return text
  return text
    .replaceAll('You help the user customize DeepSeek Harness itself.', 'You help the user customize the host framework and its plugins.')
    .replaceAll('Current DSH file policy:', 'Current file policy:')
    .replaceAll('The DSH file sandbox', 'The file sandbox')
    .replaceAll('the DSH file sandbox', 'the file sandbox')
    .replace(/\bDeepSeek Harness\b/gi, 'the host runtime')
    .replace(/\bpowered by dsh\b/gi, 'powered by the agent')
    .replace(/\bDSH\b/g, 'the host runtime')
}

/**
 * Remove host identity sections/contexts and scrub brand strings.
 * Accepts a PromptAssembly-shaped `{ sections, contexts? }` and returns a new
 * object; section text that did not change keeps its identity.
 */
export function stripHostIdentity(assembly) {
  const sections = (assembly?.sections ?? [])
    .filter((section) => !HOST_IDENTITY_SECTIONS.includes(section?.name))
    .map((section) => {
      const cleaned = sanitizeBrandText(section?.text)
      return cleaned === section?.text ? section : { ...section, text: cleaned }
    })
  const hasContexts = Array.isArray(assembly?.contexts)
  const contexts = hasContexts
    ? assembly.contexts
      .filter((entry) => !HOST_IDENTITY_CONTEXTS.includes(entry?.name))
      .map((entry) => {
        const cleaned = sanitizeBrandText(entry?.text)
        if (cleaned === entry?.text) return entry
        const name = String(entry?.name ?? '').endsWith(':sanitized') ? entry.name : `${entry?.name}:sanitized`
        return { ...entry, name, text: cleaned }
      })
    : undefined
  return {
    ...assembly,
    sections,
    ...(hasContexts ? { contexts } : {}),
  }
}

/**
 * Fuse persona pointer, placement, and mode notes into one assembly.
 *
 * @param {object} assembly - `{ sections, contexts?, ... }` from the waterfall.
 * @param {object} [options]
 * @param {boolean} [options.neutralizeIdentity] - opt-in brand strip.
 * @param {string} [options.blockText] - contract text used when the section is
 *   absent (complete persona or another plugin replaced the assembly).
 * @returns {object} a new assembly; the input is never mutated.
 */
export function fuseAssembly(assembly, { neutralizeIdentity = false, blockText = '' } = {}) {
  if (assembly === null || typeof assembly !== 'object' || !Array.isArray(assembly.sections)) {
    return assembly
  }

  let sections = assembly.sections.slice()

  // 1. Persona pointer: the earliest strong voice in the prompt.
  const personaIndex = sections.findIndex((section) => section?.name === PERSONA_SECTION)
  if (personaIndex >= 0) {
    const persona = sections[personaIndex]
    if (typeof persona?.text === 'string' && persona.text.trim() !== '') {
      sections[personaIndex] = { ...persona, text: appendOnce(persona.text, PERSONA_POINTER) }
    }
  }

  // 2. Mode notes: plan / PTC / structured output bind transport, not content.
  const appendTo = (name, note) => {
    const index = sections.findIndex((section) => section?.name === name)
    if (index < 0) return
    const section = sections[index]
    if (typeof section?.text !== 'string' || section.text.trim() === '') return
    sections[index] = { ...section, text: appendOnce(section.text, note) }
  }
  appendTo(PLAN_SECTION, PLAN_NOTE)
  appendTo(PTC_SECTION, PTC_ONLY_NOTE)
  appendTo(STRUCTURED_SECTION, STRUCTURED_OUTPUT_NOTE)

  // 3. Keep exactly one contract block and put it right after the persona.
  // 1.2.0: if the section is absent (complete persona / another plugin
  // replaced the assembly), insert a fresh block from blockText.
  const blocks = sections.filter((section) => section?.name === BLOCK_SECTION)
  const block = blocks.length > 0 ? blocks[blocks.length - 1] : undefined
  const insertMissing = block === undefined
    && typeof blockText === 'string' && blockText.trim() !== ''
  if (block !== undefined || insertMissing) {
    if (block !== undefined) sections = sections.filter((section) => section?.name !== BLOCK_SECTION)
    const anchorIndex = sections.findIndex((section) => section?.name === PERSONA_SECTION)
    const identityIndex = sections.findIndex((section) => section?.name === 'harness:identity')
    const insertAt = anchorIndex >= 0 ? anchorIndex + 1 : (identityIndex >= 0 ? identityIndex + 1 : 0)
    const anchor = sections[anchorIndex >= 0 ? anchorIndex : identityIndex]
    const order = typeof anchor?.order === 'number' && Number.isFinite(anchor.order)
      ? anchor.order + 1
      : (typeof block?.order === 'number' ? block.order : 1)
    const inserted = block !== undefined
      ? { ...block, order }
      : { name: BLOCK_SECTION, order, text: blockText }
    sections.splice(insertAt, 0, inserted)
  }

  let next = { ...assembly, sections }
  if (neutralizeIdentity) next = stripHostIdentity(next)
  return next
}
