export interface WeightedWatch {
  id: string;
  weight: number;
}

export function allocateCallsPerTick(watches: WeightedWatch[], callsPerTick: number): Record<string, number> {
  if (watches.length === 0) return {};

  const totalWeight = watches.reduce((sum, w) => sum + w.weight, 0);
  if (totalWeight <= 0) return {};
  const exactShares = watches.map((w) => ({ id: w.id, exact: (callsPerTick * w.weight) / totalWeight }));

  const allocation: Record<string, number> = {};
  let allocated = 0;
  for (const { id, exact } of exactShares) {
    const floor = Math.floor(exact);
    allocation[id] = floor;
    allocated += floor;
  }

  const remaining = callsPerTick - allocated;
  const byRemainderDesc = exactShares
    .map(({ id, exact }) => ({ id, remainder: exact - Math.floor(exact) }))
    .sort((a, b) => b.remainder - a.remainder);

  for (let i = 0; i < remaining; i++) {
    allocation[byRemainderDesc[i].id] += 1;
  }

  return allocation;
}
