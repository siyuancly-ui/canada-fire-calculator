import type { Account, InputsV2 } from '../engine/model'
import { legacyAccountBalancesMirror, legacyExtraAccountsMirror, refreshCanonicalFromLegacy } from '../engine/migration'
import { legacyFhsaMirror } from '../engine/fhsaPlan'
import type { AnswerMeta } from '../store'
import { useStore } from '../store'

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
  const state = useStore.getState()
  const draft = structuredClone(state.canonical ?? refreshCanonicalFromLegacy(null, state.inputs))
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
  const inputs = {
    ...state.inputs,
    ...(mirroredFhsa ? { fhsa: mirroredFhsa } : null),
    balances: { ...state.inputs.balances, ...mirroredBalances },
    ...mirroredExtraAccounts,
  }
  // Entering each person's amount is how the total gets answered now, not
  // just how it gets split, so the balance question this mirrors has to
  // count as answered too -- otherwise a split recorded before ever opening
  // that question would still show it as outstanding.
  const changedKinds = (Object.keys(mirroredBalances) as (keyof typeof mirroredBalances)[])
    .filter((kind) => Math.abs(mirroredBalances[kind] - state.inputs.balances[kind]) > 1e-8)
  const answerMeta = changedKinds.length
    ? (() => {
      const updatedAt = new Date().toISOString()
      const next = { ...state.answerMeta }
      for (const kind of changedKinds) next[`balances.${kind}`] = { status: 'confirmed', origin: 'user', updatedAt } satisfies AnswerMeta
      return next
    })()
    : state.answerMeta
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
