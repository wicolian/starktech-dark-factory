import { firstIndex } from './order.ts';

/**
 * A value and what it was before: one entry per day on which it changed, as it stood at the
 * end of that day. Values are replaced, never changed in place, so a past day keeps its own.
 *
 * Whatever a read with `as_of` shows needs a past. A new field that can change more than once goes
 * into a value kept here, as `Standing` is. One that is set once keeps the day it was set instead, as
 * `exploitedDay` does. What no such read shows keeps only its present: freezes, yanks and plans.
 */
export class Timeline<Value> {
  #first: Value;
  #days: number[] = [];
  #values: Value[] = [];

  /** `first` holds until the first change. */
  constructor(first: Value) {
    this.#first = first;
  }

  get latest(): Value {
    return this.#values.at(-1) ?? this.#first;
  }

  /** Days come in order; a second change on one day replaces the first. */
  set(day: number, value: Value): void {
    if (this.#days.at(-1) === day) {
      this.#values[this.#values.length - 1] = value;
      return;
    }
    this.#days.push(day);
    this.#values.push(value);
  }

  /** The value at the end of `day`. */
  at(day: number): Value {
    const later = firstIndex(this.#days.length, (i) => this.#days[i] > day);
    return later === 0 ? this.#first : this.#values[later - 1];
  }
}
