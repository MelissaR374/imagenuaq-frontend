// A due date as the time until it ("en 6 días", "hoy", "vencida hace 2 días"), with the full date
// on hover. Every screen that shows a stage's or a project's due date reads it this way.
import { dayDate, timeLeft } from "../shared/format.js";

/**
 * @param {{ dueOn: string | null }} props
 */
function DueNote({ dueOn }) {
  if (dueOn === null || dueOn === undefined) return <span className="tasks-none">Sin fecha</span>;

  const left = timeLeft(dueOn);
  let className = "tasks-due";
  if (left.late) className = "tasks-due is-late";
  else if (left.today) className = "tasks-due is-today";

  return (
    <span className={className} title={`Entrega: ${dayDate(dueOn)}`}>
      {left.text}
    </span>
  );
}

export default DueNote;
