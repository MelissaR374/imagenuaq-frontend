// The urgency picker for a request or a project: three levels instead of a free number.
import { URGENCY_LEVELS, urgencyOf } from "./urgency.js";

/**
 * @param {{ value: number|string, onChange: (priority: number) => void, id?: string,
 *   disabled?: boolean }} props `value` is the stored priority. `onChange` receives the number to save.
 */
function UrgencySelect({ value, onChange, id, disabled = false }) {
  return (
    <select
      id={id}
      className="urgency-select"
      value={urgencyOf(value).value}
      onChange={(event) => onChange(Number(event.target.value))}
      disabled={disabled}
    >
      {URGENCY_LEVELS.map((level) => (
        <option value={level.value} key={level.key}>
          {level.label}
        </option>
      ))}
    </select>
  );
}

export default UrgencySelect;
