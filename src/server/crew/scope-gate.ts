import { AsyncLocalStorage } from 'node:async_hooks';

interface Gate {
  users: number;
  readers: number;
  writers: number;
  writing: boolean;
  changed: Array<() => void>;
}

interface Hold {
  key: string;
  parent: Hold | undefined;
  active: boolean;
}

const gates = new Map<string, Gate>();
const holding = new AsyncLocalStorage<Hold>();

const holds = (key: string) => {
  for (let hold = holding.getStore(); hold; hold = hold.parent)
    if (hold.active && hold.key === key) return true;
  return false;
};

export const mcpAllowance = new AsyncLocalStorage<(connectionId: string) => boolean>();

export const busyScopeError =
  'This agent is in the middle of an action, so its scope was not changed. Try again in a moment.';

const gateKey = (key: string) => key.toLowerCase();

function enter(key: string) {
  let gate = gates.get(key);
  if (!gate)
    gates.set(key, (gate = { users: 0, readers: 0, writers: 0, writing: false, changed: [] }));
  gate.users++;
  return gate;
}

function leave(key: string, gate: Gate) {
  gate.users--;
  if (!gate.users && gates.get(key) === gate) gates.delete(key);
}

const changed = (gate: Gate, waitMs?: number) =>
  new Promise<boolean>((resolve) => {
    const wake = () => {
      if (timer) clearTimeout(timer);
      resolve(true);
    };
    const timer =
      waitMs === undefined
        ? undefined
        : setTimeout(() => {
            const index = gate.changed.indexOf(wake);
            if (index >= 0) gate.changed.splice(index, 1);
            resolve(false);
          }, waitMs);
    gate.changed.push(wake);
  });

const notify = (gate: Gate) => {
  for (const wake of gate.changed.splice(0)) wake();
};

export async function sharedScope<T>(name: string, run: () => Promise<T>, own = false): Promise<T> {
  const key = gateKey(name);
  const held = holds(key);
  if (held && !own) return run();
  const gate = enter(key);
  try {
    if (!held) while (gate.writing || gate.writers) await changed(gate);
    gate.readers++;
    const hold: Hold = { key, parent: holding.getStore(), active: true };
    try {
      return await holding.run(hold, run);
    } finally {
      hold.active = false;
      gate.readers--;
      notify(gate);
    }
  } finally {
    leave(key, gate);
  }
}

export async function exclusiveScope<T>(
  name: string,
  run: (remainingMs: number) => Promise<T>,
  waitMs = 15_000,
): Promise<T> {
  const key = gateKey(name);
  const gate = enter(key);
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
    notify(gate);
    leave(key, gate);
  }
}
