export function applyDiscount(amountMinor: number, discountBasisPoints: number): number {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new RangeError("amountMinor must be a positive safe integer");
  }
  if (!Number.isInteger(discountBasisPoints) || discountBasisPoints < 0 || discountBasisPoints > 10_000) {
    throw new RangeError("discountBasisPoints must be between 0 and 10000");
  }
  const amount = BigInt(amountMinor);
  const multiplier = BigInt(10_000 - discountBasisPoints);
  return Number((amount * multiplier + 5_000n) / 10_000n);
}

export function convertNgnMinorToUsdMinor(amountNgnMinor: number, ngnPerUsd: number): number {
  if (!Number.isSafeInteger(amountNgnMinor) || amountNgnMinor <= 0) {
    throw new RangeError("amountNgnMinor must be a positive safe integer");
  }
  if (!Number.isSafeInteger(ngnPerUsd) || ngnPerUsd <= 0) {
    throw new RangeError("ngnPerUsd must be a positive safe integer");
  }
  const amount = BigInt(amountNgnMinor);
  const rate = BigInt(ngnPerUsd);
  return Number((amount + rate / 2n) / rate);
}
