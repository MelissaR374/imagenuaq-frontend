// A priority shown as its urgency word ("Alta", "Media", "Baja"), coloured by level.
import { urgencyOf } from "./urgency.js";

/** @param {{ priority: number|string|null|undefined }} props */
function UrgencyTag({ priority }) {
  const level = urgencyOf(priority);
  return <span className={`urgency-tag is-${level.key}`}>{level.label}</span>;
}

export default UrgencyTag;
