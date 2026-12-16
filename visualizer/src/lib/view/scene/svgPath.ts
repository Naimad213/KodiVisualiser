// Adapted from the Pedro Pathing Visualizer, Apache License 2.0. See NOTICE.
import type { BasePoint } from "../../types";

const point = ({ x, y }: BasePoint) => `${x} ${y}`;

export function polylinePath(points: BasePoint[], closed = false): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  return (
    `M ${point(first)}` +
    rest.map((p) => ` L ${point(p)}`).join("") +
    (closed ? " Z" : "")
  );
}
