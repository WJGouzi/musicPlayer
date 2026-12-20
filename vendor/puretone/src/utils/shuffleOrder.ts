/** Shuffle display keys without reordering the library or an active queue. */
export function shuffleOrder(ids: string[], previousLead: string) {
  const keys = [...ids];
  const avoidLead = previousLead || keys[0];
  for (let i = keys.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  if (keys.length > 1 && keys[0] === avoidLead) {
    const j = 1 + Math.floor(Math.random() * (keys.length - 1));
    [keys[0], keys[j]] = [keys[j], keys[0]];
  }
  return keys;
}
