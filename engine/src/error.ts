/** A command the rules do not allow. `rule` is the number, in docs/rules.md, of the rule it breaks. */
export class RuleError extends Error {
  readonly rule: string;

  constructor(rule: string) {
    super(`The command breaks rule ${rule}.`);
    this.name = "RuleError";
    this.rule = rule;
  }
}
