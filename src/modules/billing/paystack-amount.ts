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
