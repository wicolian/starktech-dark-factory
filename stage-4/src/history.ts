import { firstIndex } from './order.ts';

/** Where an accepted request stands: requests are ordered by `day`, and within a day as they were accepted. */
export interface Moment {
  day: number;
  order: number;
}

export function isUpTo(a: Moment, b: Moment): boolean {
  return a.day < b.day || (a.day === b.day && a.order <= b.order);
}

/** What a read shows: the end of `day`, as it was known at the end of `known`. */
export interface Reading {
  day: number;
  /** Infinity for all that is known now. */
  known: number;
}

/** What held from `from` on, until something learnt while `learnt` was the present day changed it. */
interface Superseded<Value> {
  learnt: number;
  from: number;
  days: number[];
  values: Value[];
}

/**
 * A value and what it was before: one entry per day on which it changed, as it stood at the
 * end of that day. Values are replaced, never changed in place, so a past day keeps its own.
 *
 * Whatever a read with `as_of` shows needs a past. A new field that can change more than once goes
 * into a value kept here, as `Standing` is. One that is set once keeps the day it was set instead, as
 * `exploitedDay` does. What no such read shows keeps only its present: freezes, yanks and plans.
 *
 * A read with `known` needs the past as it was before something was learnt late. `revise` keeps that.
 */
export class Timeline<Value> {
  #first: Value;
  #days: number[] = [];
  #values: Value[] = [];
  /** In the order it was learnt, so `learnt` never goes down. */
  #superseded: Superseded<Value>[] = [];

  /** `first` holds until the first change. */
  constructor(first: Value) {
    this.#first = first;
  }

  get latest(): Value {
    return this.#values.at(-1) ?? this.#first;
  }

  /** `day` is the last day with a change, or a later one. A second change on one day replaces the first. */
  set(day: number, value: Value): void {
    if (this.#days.at(-1) === day) {
      this.#values[this.#values.length - 1] = value;
      return;
    }
    this.#days.push(day);
    this.#values.push(value);
  }

  /** Puts `later` in the place of every entry from `from` on, because of something learnt on the day `learnt`. */
  revise(from: number, learnt: number, later: [day: number, value: Value][]): void {
    const inForce = Math.max(0, firstIndex(this.#days.length, (i) => this.#days[i] > from) - 1);
    this.#superseded.push({ learnt, from, days: this.#days.slice(inForce), values: this.#values.slice(inForce) });
    const kept = firstIndex(this.#days.length, (i) => this.#days[i] >= from);
    this.#days.length = kept;
    this.#values.length = kept;
    for (const [day, value] of later) this.set(day, value);
  }

  /** The value at the end of `day`, without what was learnt after the end of `known`. */
  at(day: number, known = Infinity): Value {
    const list = this.#superseded;
    for (let i = firstIndex(list.length, (i) => list[i].learnt > known); i < list.length; i++) {
      if (list[i].from <= day) return this.#find(list[i], day);
    }
    return this.#find({ days: this.#days, values: this.#values }, day);
  }

  #find({ days, values }: { days: number[]; values: Value[] }, day: number): Value {
    const later = firstIndex(days.length, (i) => days[i] > day);
    return later === 0 ? this.#first : values[later - 1];
  }
}
