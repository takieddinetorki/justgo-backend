/**
 * What an account is allowed to have.
 *
 * Today this answers one question — how many vehicles — and the answer
 * comes from a column support can edit. That is deliberate: the product
 * wants "one car per user for now, paywall later", and the shape of the
 * paywall (plans, provider, capture flow) is still an open question
 * (§21). Putting the limit behind a port means the paywall, when it
 * arrives, replaces ONE adapter in the composition root. Neither the
 * vehicles module nor identity has to learn that billing exists.
 *
 * It is a PORT rather than a direct read because the limit lives on
 * `identity.accounts` and the module that enforces it owns `vehicles`
 * (§17.4). The vehicles module asks; identity answers.
 */
export interface EntitlementsPort {
  /**
   * Maximum vehicles this account may own.
   *
   * `null` means UNLIMITED, not "unknown" — staff and demo accounts hold
   * it. A caller that cannot tell the two apart will eventually refuse a
   * car to somebody who is entitled to it, so the absence of a limit is
   * spelled out rather than implied by a zero or a missing row.
   */
  vehicleLimitFor(accountId: string): Promise<number | null>;
}

export const ENTITLEMENTS_PORT = Symbol('ENTITLEMENTS_PORT');
