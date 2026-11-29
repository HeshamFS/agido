interface Gate {
  readers: number;
  writer?: Promise<void>;
  idle: Array<() => void>;
}

const gates = new Map<string, Gate>();

function gateFor(key: string) {
  let gate = gates.get(key);
  if (!gate) gates.set(key, (gate = { readers: 0, idle: [] }));
  return gate;
}

export async function sharedScope<T>(key: string, run: () => Promise<T>): Promise<T> {
  const gate = gateFor(key);
  while (gate.writer) await gate.writer;
  gate.readers++;
  try {
    return await run();
  } finally {
    if (--gate.readers === 0) for (const wake of gate.idle.splice(0)) wake();
  }
}

export async function exclusiveScope<T>(key: string, run: () => Promise<T>): Promise<T> {
  const gate = gateFor(key);
  for (;;) {
    while (gate.writer) await gate.writer;
    if (!gate.readers) break;
    await new Promise<void>((resolve) => gate.idle.push(resolve));
  }
  let finish!: () => void;
  gate.writer = new Promise((resolve) => {
    finish = resolve;
  });
  try {
    return await run();
  } finally {
    gate.writer = undefined;
    finish();
  }
}
