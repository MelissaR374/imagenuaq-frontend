// Urgency in words. The server keeps `priority` as a number, higher is more urgent, and the inbox and
// the print shop sort by it, never by arrival (RF-FLW-08). People choose one of three levels, saved as
// 90, 60 or 30. A number typed before the levels existed reads as Alta from 80 and Media from 50.

/** The three levels, most urgent first, with the number each one saves. */
export const URGENCY_LEVELS = [
  { key: "alta", label: "Alta", value: 90 },
  { key: "media", label: "Media", value: 60 },
  { key: "baja", label: "Baja", value: 30 },
];

/** The level a new request or project starts with. */
export const DEFAULT_URGENCY = 60;

/**
 * The level a stored priority reads as.
 *
 * @param {number|string|null|undefined} priority
 * @returns {{ key: string, label: string, value: number }}
 */
export function urgencyOf(priority) {
  const number = Number(priority) || 0;
  if (number >= 80) return URGENCY_LEVELS[0];
  if (number >= 50) return URGENCY_LEVELS[1];
  return URGENCY_LEVELS[2];
}
