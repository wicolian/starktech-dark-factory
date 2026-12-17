import { ApiError } from './errors.ts';
import type { Deployment } from './exposures.ts';
import { firstIndex } from './order.ts';
import type { PreparedWrite } from './state.ts';
import type { AcceptanceBody } from './wire.ts';

/** From `from` on, `until` is the last day that any acceptance made so far covers. */
interface Step {
  from: number;
  until: number;
}

/**
 * The risks that teams accepted. An acceptance is of a deployment and an advisory, so it still covers
 * an exposure that closes and opens again before its last day.
 *
 * A read with `known` needs nothing special: an acceptance is never dated before the highest day, so one
 * made after `known` starts after every day that such a read can show.
 */
export class Acceptances {
  /** By deployment id, then advisory id; the steps in order of both `from` and `until`. */
  #steps = new Map<string, Map<string, Step[]>>();

  /** `deployment` is the one the body names; 409 when it has no open exposure to the advisory. */
  prepare(deployment: Deployment, { advisory_id, until, day }: AcceptanceBody): PreparedWrite {
    if (!deployment.standing.latest.exposures.some(({ advisory }) => advisory.id === advisory_id)) {
      throw new ApiError(409, 'not_exposed', `${deployment.id} has no open exposure to ${advisory_id}`);
    }
    return {
      status: 201,
      commit: () => {
        this.#add(deployment.id, advisory_id, { from: day, until });
        return { acceptance: { deployment_id: deployment.id, advisory_id, from: day, until } };
      },
    };
  }

  /** The highest `until` among the acceptances that cover `day`, or null when none does. */
  acceptedUntil(deploymentId: string, advisoryId: string, day: number): number | null {
    const steps = this.#steps.get(deploymentId)?.get(advisoryId);
    if (!steps) return null;
    const later = firstIndex(steps.length, (i) => steps[i].from > day);
    if (later === 0 || steps[later - 1].until < day) return null;
    return steps[later - 1].until;
  }

  /** Acceptances come in order of `from`. One that ends no later than an earlier one adds nothing. */
  #add(deploymentId: string, advisoryId: string, step: Step): void {
    let ofDeployment = this.#steps.get(deploymentId);
    if (!ofDeployment) this.#steps.set(deploymentId, (ofDeployment = new Map()));
    const steps = ofDeployment.get(advisoryId);
    if (!steps) ofDeployment.set(advisoryId, [step]);
    else if (step.until > steps.at(-1)!.until) steps.push(step);
  }
}
