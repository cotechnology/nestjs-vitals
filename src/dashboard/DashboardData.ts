import type { UserSummary, VitalsSummary } from '../summarize.js';

/** A date becomes a string once it passes through JSON. */
type Json<Value> = Value extends Date
  ? string
  : Value extends readonly (infer Item)[]
    ? readonly Json<Item>[]
    : Value extends object
      ? { readonly [Key in keyof Value]: Json<Value[Key]> }
      : Value;

export interface DashboardUser extends UserSummary {
  readonly name: string;
  /** The line below the name: email, company… */
  readonly detail?: string;
}

/** The data the dashboard gets from the server. */
export type DashboardData = Json<
  Omit<VitalsSummary, 'users' | 'slowUsers'> & {
    readonly users: readonly DashboardUser[];
    readonly slowUsers: readonly DashboardUser[];
  }
>;
