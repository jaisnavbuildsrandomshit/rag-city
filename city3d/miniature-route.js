// North-east forest edge to the south-west presentation plaza. The camera
// looks into the neighbourhood during the crossing and picks up the sign late.
export const miniatureFlyover = [
  { position: [38, 109, -66], target: [1, 0, 0], fov: 44 },
  { position: [29, 72, -53], target: [0, 0, 2], fov: 47 },
  { position: [11, 54, -25], target: [-7, 1, 10], fov: 51 },
  { position: [-7, 38, 6], target: [-19, 2, 17], fov: 51 },
  { position: [-21, 22, 27], target: [-23, 5, 26.1], fov: 50 },
];

// Chapter changes take a longer route over a different part of the model.
// These waypoints affect the flight, never the resting slide composition.
const SCENIC_TURNS = new Map([
  [6, {
    via: [[-21, 29, 38], [-17, 37, 39], [-10, 26, 37]],
    lookVia: [[-18, 2, 9], [-12, 1, 3], [-8, 3, 12]],
  }],
  [11, {
    via: [[-4, 30, 38], [1, 40, 41], [9, 26, 38]],
    lookVia: [[-5, 2, 9], [2, 0, 1], [9, 3, 14]],
  }],
  [16, {
    via: [[12, 25, 38], [17, 34, 41], [24, 24, 38]],
    lookVia: [[13, 3, 12], [18, 1, 5], [24, 4, 17]],
  }],
  [21, {
    via: [[24, 27, 34], [19, 33, 32], [13, 23, 31]],
    lookVia: [[21, 3, 13], [15, 3, 5], [11, 6, 15]],
  }],
  [25, {
    via: [[11.25, 23, 29.25], [-11, 25, 12], [8, 24, -7], [26.25, 23, 3.35]],
    lookVia: [[6, 5, 13], [-9, 4, -4], [11, 4, -18], [25, 5, -12]],
  }],
]);

// Reuse the complete deck and stop IDs; only the physical screen and shot change.
export function miniatureRoute(stops, stations) {
  const bySlide = new Map(stations.flatMap((s) => s.slides.map((n) => [n, s])));
  const normal = stops.filter((stop) => !isRobotChapter(stop.slide) && stop.slide !== 30);
  stops = [...normal, ...stops.filter(robotStage), ...stops.filter((stop) => stop.slide === 30)];
  return stops.map((stop, i) => {
    const station = bySlide.get(stop.slide);
    if (!station) throw new Error(`Miniature city: no screen for ${stop.id}`);
    const { id, centre: [x, height, z] } = station;
    const robot = robotStage(stop);
    if (robot) {
      const eye = ([a, , b]) => [a - 7.2, 14.3, b + 8.2];
      const aim = ([a, , b]) => [a - 3.9, 1.1, b + .8];
      const entry = stop.slide === 24 && stop.step === 0;
      return {
        ...stop, robot, fov: 47, move: 'fly', billboard: id, diagram: null,
        position: eye(robot.position), target: aim(robot.position), duration: entry ? 8.1 : 5.6,
        via: entry ? [[22, 26, 11], [16, 22, 22]] : robot.via?.map(eye),
        lookVia: entry ? [[22, 2, 5], [16, 1.2, 16]] : robot.via?.map(aim),
      };
    }
    const solo = stop.slide === 1 || stop.slide === 30;
    const offset = solo ? 0 : [-0.48, 0, 0.48][stop.slide % 3];
    const distance = solo ? 8.2 : 9.35;
    const elevation = solo ? 7.8 : 5.8 + offset * 0.45;
    const cameraHeight = height + elevation;
    const position = stop.slide === 30 ? [61, 79, 77] : [x + offset + (solo ? 0 : 2.25), cameraHeight, z + distance];
    const target = stop.slide === 30 ? [-13, 0, 11] : [position[0] + 0.9, height - 0.37, z];
    const panel = [x + 6.43, height + 0.32, z + .95];
    const previous = bySlide.get(stops[i - 1]?.slide);
    const stationChange = previous && previous !== station;
    const overBuildings = stationChange && previous.centre[2] !== z;
    const scenic = stop.slide === 30 ? {
      via: [[25, 29, 10], [42, 55, 42]], lookVia: [[19, 0, -8], [3, 0, 1]],
    } : stop.step === 0 && SCENIC_TURNS.get(stop.slide);
    const via = scenic?.via ?? (overBuildings ? [
      [previous.centre[0] + 2.25, 23, previous.centre[2] + 9.35],
      [position[0], 23, position[2]],
    ] : undefined);
    return {
      ...stop,
      billboard: id,
      position,
      target,
      fov: solo ? 46 : 48,
      move: 'fly',
      duration: scenic ? 8.5 : stationChange ? (overBuildings ? 5.3 : 4) : 1.25,
      via,
      lookVia: scenic?.lookVia,
      diagram: solo ? null : { position: panel,
        facing: [panel[0], cameraHeight, position[2]], width: 4.73 },
    };
  });
}
import { isRobotChapter, robotStage } from './miniature-robot-story.js';
