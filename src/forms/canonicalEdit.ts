import type { Account, InputsV2 } from '../engine/model'
import { legacyAccountBalancesMirror, legacyExtraAccountsMirror, refreshCanonicalFromLegacy, settleSingleHousehold } from '../engine/migration'
import { legacyFhsaMirror } from '../engine/fhsaPlan'
import { useStore, type AnswerMeta } from '../store'
import { omitUnboundPartnerAnswers } from './partnerAnswerMeta'

/**
 * Whether any account or property still lacks a confirmed taxable owner. The
 * shared tax-facts editors (the professional panel and the guided household
 * pages) recompute this after every edit, so the precision gate can never read
 * a stale flag.
 */
export function ownershipNeedsConfirmation(plan: InputsV2): boolean {
  return plan.accounts.some(account => account.kind !== 'nonReg' && !account.ownerId || account.taxableOwnerShares.status === 'unknown') ||
    plan.properties.some(property => property.taxableOwnerShares.status === 'unknown')
}

/**
 * Apply one change to the recorded canonical plan as a single store
 * transaction. Guided pages and the professional panel both write through
 * this, so the two entry modes can never record the same fact differently.
 */
export function commitCanonicalEdit(change: (draft: InputsV2) => void): void {
  commitCanonicalTransaction(change)
}

/** The explicit discard action owns invalidation; ordinary edits retain answers. */
export function commitSingleHouseholdSettlement(): void {
  const state = useStore.getState()
  const current = state.canonical ?? refreshCanonicalFromLegacy(null, state.inputs)
  if (current.people.length !== 1) return
  commitCanonicalTransaction(draft => { Object.assign(draft, settleSingleHousehold(draft)) }, (before, metadata) => {
    // The orphan still exists at this boundary, before settlement deliberately
    // drops it. A future replacement may reuse its ID and cannot own its answers.
    if (!before.orphanedPeople?.some(person => person.role === 'partner')) return metadata
    return omitUnboundPartnerAnswers(metadata)
  })
}

function commitCanonicalTransaction(
  change: (draft: InputsV2) => void,
  answersForChange?: (before: InputsV2, metadata: Record<string, AnswerMeta>) => Record<string, AnswerMeta>,
): void {
  const state = useStore.getState()
  const current = state.canonical ?? refreshCanonicalFromLegacy(null, state.inputs)
  const draft = structuredClone(current)
  change(draft)
  draft.migration.ownershipNeedsConfirmation = ownershipNeedsConfirmation(draft)
  // The legacy form rebuilds the account list on the next household edit, so a
  // recorded FHSA has to exist there too; the mirror carries the household
  // total and preserves a recorded years-ago opening answer.
  const mirroredFhsa = legacyFhsaMirror(draft, state.inputs.fhsa?.openedYearsAgo)
  // Same reasoning for the TFSA/RRSP/non-registered total fields: a split
  // recorded here (self and partner amounts) has to keep showing as the
  // correct combined total on the legacy balance question, not the number
  // that was there before the split was recorded.
  const mirroredBalances = legacyAccountBalancesMirror(draft)
  // Same reasoning again for any extra registered/non-registered accounts
  // beyond that ordinary pair: they exist only in the canonical plan, so the
  // legacy list has to be rebuilt from it after every edit or the next legacy
  // form edit would rebuild the account list without them.
  const mirroredExtraAccounts = legacyExtraAccountsMirror(draft)
  // Only written when it actually differs from what is already there: an
  // untouched plan (no extra accounts before or after, e.g. a settlement
  // transaction unrelated to accounts) must leave `inputs` exactly as it
  // was, the same invariant `mirroredFhsa` above already preserves.
  const extraAccountsChanged = JSON.stringify(mirroredExtraAccounts.registeredAccounts) !== JSON.stringify(state.inputs.registeredAccounts ?? []) ||
    JSON.stringify(mirroredExtraAccounts.nonRegisteredAccounts) !== JSON.stringify(state.inputs.nonRegisteredAccounts ?? [])
  const inputs = {
    ...state.inputs,
    ...(mirroredFhsa ? { fhsa: mirroredFhsa } : null),
    balances: { ...state.inputs.balances, ...mirroredBalances },
    ...(extraAccountsChanged ? mirroredExtraAccounts : null),
  }
  // Entering each person's amount is how the total gets answered now, not
  // just how it gets split, so the balance question this mirrors has to
  // count as answered too -- otherwise a split recorded before ever opening
  // that question would still show it as outstanding.
  const changedKinds = (Object.keys(mirroredBalances) as (keyof typeof mirroredBalances)[])
    .filter((kind) => Math.abs(mirroredBalances[kind] - state.inputs.balances[kind]) > 1e-8)
  const balancesAnswerMeta = changedKinds.length
    ? (() => {
      const updatedAt = new Date().toISOString()
      const next = { ...state.answerMeta }
      for (const kind of changedKinds) next[`balances.${kind}`] = { status: 'confirmed', origin: 'user', updatedAt } satisfies AnswerMeta
      return next
    })()
    : state.answerMeta
  const answerMeta = answersForChange?.(current, balancesAnswerMeta) ?? balancesAnswerMeta
  state.commitPlan({ inputs, canonical: draft, answerMeta, draftByField: state.draftByField })
}

/** Apply one change to a single account: its type, or one of a RRIF's own
 * facts. Self's and a recorded partner half of a split are two separate
 * accounts and are never required to share a type or RRIF facts. */
export function commitAccountEdit(accountId: string, change: (item: Account) => void): void {
  commitCanonicalEdit(draft => { const item = draft.accounts.find(candidate => candidate.id === accountId); if (item) change(item) })
}

/** The recorded canonical plan, or the one the current form would migrate to. */
export function useCanonicalPlan(): InputsV2 {
  const plan = useStore(state => state.canonical)
  const inputs = useStore(state => state.inputs)
  return plan ?? refreshCanonicalFromLegacy(null, inputs)
}
