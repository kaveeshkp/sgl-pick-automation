// Fill missing outlet numbers in workbook order. Explicit numbers always win.
export type SequenceLine = { outlet: string; route: string; sequence: string; loadId: string };
export const outletGroup = (line: Pick<SequenceLine, 'outlet' | 'route'>) => JSON.stringify([line.route, line.outlet]);
export function missingOutletSequences(lines: SequenceLine[], overrides: Record<string, string> = {}): Map<string, string> {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw Error('Invalid route sequence edits.');
  const used = new Set<string>();
  const explicit = new Map<string, Set<string>>();
  for (const line of lines) {
    if (line.sequence) {
      used.add(line.sequence.replace(/^0+(?=\d)/, ''));
      const key = outletGroup(line);
      if (!explicit.has(key)) explicit.set(key, new Set());
      explicit.get(key)!.add(line.sequence);
    }
    const suffix = line.loadId.match(/-\d{6}-(\d+)$/)?.[1];
    if (suffix) used.add(suffix.replace(/^0+(?=\d)/, ''));
  }
  const assigned = new Map<string, string>();
  let next = 1;
  for (const line of lines) {
    if (!line.outlet || line.sequence || (line.loadId && !line.loadId.includes('-MRNA-'))) continue;
    const key = outletGroup(line);
    if (assigned.has(key)) continue;
    const known = explicit.get(key);
    // Multiple explicit loads for one outlet need an operator decision.
    if (known && known.size > 1) continue;
    if (known?.size === 1) assigned.set(key, [...known][0]);
    else {
      while (used.has(String(next))) next++;
      assigned.set(key, String(next));
      used.add(String(next++));
    }
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (!assigned.has(key)) throw Error('Only automatically numbered outlets can be edited.');
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error('Route sequence must be a positive whole number.');
  }
  const proposed = new Map(assigned);
  for (const [key, value] of Object.entries(overrides)) proposed.set(key, value);
  for (const [key, value] of Object.entries(overrides)) {
    if ([...proposed].some(([other, number]) => other !== key && Number(number) === Number(value)) ||
        lines.some(line => outletGroup(line) !== key &&
          (Number(line.sequence) === Number(value) || Number(line.loadId.match(/-\d{6}-(\d+)$/)?.[1]) === Number(value))))
      throw Error('That sequence is already used by another outlet. Choose a different number.');
  }
  return proposed;
}
