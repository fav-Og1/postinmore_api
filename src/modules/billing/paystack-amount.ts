export function getPaystackRequestedAmount(data: Record<string, unknown>): number | null {
  const requestedAmount = data.requested_amount;
  if (requestedAmount === undefined || requestedAmount === null) {
    const amount = data.amount;
    return typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0
      ? amount
      : null;
  }
  return typeof requestedAmount === "number"
    && Number.isSafeInteger(requestedAmount)
    && requestedAmount >= 0
    ? requestedAmount
    : null;
}

/** Convert exact database minor units to Paystack's JSON number representation. */
export function toPaystackAmount(amountMinor: bigint): number {
  if (amountMinor < 0n || amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("Paystack amount must be a non-negative safe integer");
  }
  return Number(amountMinor);
}

/** Compare a provider amount without allowing unsafe number rounding. */
export function matchesPaystackAmount(amount: number | null, amountMinor: bigint | null): boolean {
  return amount !== null
    && Number.isSafeInteger(amount)
    && amount >= 0
    && amountMinor !== null
    && BigInt(amount) === amountMinor;
}
