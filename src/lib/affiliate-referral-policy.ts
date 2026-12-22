export function resolveFirstTouchReferral(firstTouchRef: string | null | undefined, explicitReferral: string | null | undefined) {
  const firstTouch = firstTouchRef?.trim();
  const explicit = explicitReferral?.trim();
  return firstTouch || explicit || null;
}
