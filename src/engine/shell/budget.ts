/** Rejeu interrompu : le budget de temps est dépassé. */
export class ReplayBudgetError extends Error {
  constructor() {
    super("Budget de rejeu dépassé.");
    this.name = "ReplayBudgetError";
  }
}
