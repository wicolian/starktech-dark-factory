/** Who holds which token. A caller keeps its identity when its token changes. */
export type Role = 'feed' | 'scanner' | 'ops' | 'team';

export interface Caller {
  role: Role;
  /** The team's id, or null for the other roles. */
  teamId: string | null;
  /** Names the caller in stored records: the role, or `team:<id>`. */
  key: string;
}

export function callerFor(role: Role, teamId: string | null = null): Caller {
  return { role, teamId, key: teamId === null ? role : `${role}:${teamId}` };
}

/** The team's id in a caller's `key`, or null for the other roles. */
export function teamOf(key: string): string | null {
  return key.startsWith('team:') ? key.slice('team:'.length) : null;
}

export class Tokens {
  /** Every token ever given; the value is null once its caller has a newer one. */
  #holders = new Map<string, Caller | null>();
  #current = new Map<string, string>();

  callerOf(token: string): Caller | null {
    return this.#holders.get(token) ?? null;
  }

  /** True when any caller holds the token or has held it. */
  isTaken(token: string): boolean {
    return this.#holders.has(token);
  }

  give(caller: Caller, token: string): void {
    const old = this.#current.get(caller.key);
    if (old !== undefined) this.#holders.set(old, null);
    this.#current.set(caller.key, token);
    this.#holders.set(token, caller);
  }
}
