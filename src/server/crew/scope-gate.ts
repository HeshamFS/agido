import { AsyncLocalStorage } from 'node:async_hooks';

interface Gate {
  readers: number;
  writers: number;
  writing: boolean;
  changed: Array<() => void>;
}

const gates = new Map<string, Gate>();
const holding = new AsyncLocalStorage<ReadonlySet<string>>();

export const mcpAllowance = new AsyncLocalStorage<(connectionId: string) => boolean>();

export const busyScopeError =
  'This agent is in the middle of an action, so its scope was not changed. Try again in a moment.';

function gateFor(key: string) {
  let gate = gates.get(key);
  if (!gate) gates.set(key, (gate = { readers: 0, writers: 0, writing: false, changed: [] }));
  return gate;
}

const changed = (gate: Gate, waitMs?: number) =>
  new Promise<boolean>((resolve) => {
    const timer = waitMs === undefined ? undefined : setTimeout(() => resolve(false), waitMs);
    gate.changed.push(() => {
      if (timer) clearTimeout(timer);
      resolve(true);
    });
  });

const notify = (key: string, gate: Gate) => {
  for (const wake of gate.changed.splice(0)) wake();
  if (!gate.readers && !gate.writers && !gate.writing && !gate.changed.length) gates.delete(key);
};

export async function sharedScope<T>(key: string, run: () => Promise<T>): Promise<T> {
  const held = holding.getStore();
  if (held?.has(key)) return run();
  const gate = gateFor(key);
  while (gate.writing || gate.writers) await changed(gate);
  gate.readers++;
  try {
    return await holding.run(new Set([...(held ?? []), key]), run);
  } finally {
    gate.readers--;
    notify(key, gate);
  }
}

export async function exclusiveScope<T>(
  key: string,
  run: (remainingMs: number) => Promise<T>,
  waitMs = 15_000,
): Promise<T> {
  const gate = gateFor(key);
  const deadline = Date.now() + waitMs;
  gate.writers++;
  try {
    while (gate.writing || gate.readers) {
      const left = deadline - Date.now();
      if (left <= 0 || !(await changed(gate, left)))
        throw Object.assign(new Error(busyScopeError), { statusCode: 409 });
    }
    gate.writing = true;
    try {
      return await run(Math.max(1, deadline - Date.now()));
    } finally {
      gate.writing = false;
    }
  } finally {
    gate.writers--;
    notify(key, gate);
  }
}
