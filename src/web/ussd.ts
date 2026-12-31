import { type Operator, USSD_PREFIXES } from "../shared/api";

const END = "*{montant}#";

export const buildUssd = (prefix: string, merchantCode: string) =>
  `${prefix.trim().replace(/\*?$/, "*")}${merchantCode.trim()}${END}`;

/** Retrouve le début et le code marchand d'un code enregistré ; un format particulier revient tel quel dans `custom`. */
export function splitUssd(operator: Operator, saved: string | undefined) {
  const initial = { prefix: USSD_PREFIXES[operator], merchantCode: "", custom: "" };
  if (!saved) return initial;
  const match = /^([*#].*\*)(\d+)\*\{montant\}#$/.exec(saved);
  return match ? { prefix: match[1]!, merchantCode: match[2]!, custom: "" } : { ...initial, custom: saved };
}
