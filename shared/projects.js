import { hardwareCode } from './hardware.js';
import { billiards } from '../firmware/billiards.js';
import { gameDisplay, snake, pong, flappy } from '../firmware/arcade.js';
import { cameraBase, cameraSerial, cameraWeb } from '../firmware/camera.js';

const projects = [
  {
    id: 'billiards', name: 'Billiards', kind: 'screen', source: billiards,
    description: (board) => board.touch
      ? 'Drag back anywhere on the table, then release to shoot. Longer drag, more power. Sink all ten balls.'
      : 'Hold the game button to rotate the aim line; release to shoot. Sink all ten balls.',
  },
  {
    id: 'snake', name: 'Snake', kind: 'screen', source: snake,
    description: (board) => board.touch ? 'Tap the left or right half to turn and collect food.' : 'Tap the game button to turn clockwise and collect food.',
  },
  {
    id: 'pong', name: 'Pong', kind: 'screen', source: pong,
    description: (board) => board.touch ? 'Drag up and down to move your paddle against the CPU.' : 'Hold the game button to move up, release to move down.',
  },
  {
    id: 'flappy', name: 'Flappy', kind: 'screen', source: flappy,
    description: (board) => board.touch ? 'Tap to flap through the gaps.' : 'Tap the game button to flap through the gaps.',
  },
  {
    id: 'camera-serial', name: 'Camera capture check', kind: 'camera', source: cameraSerial,
    description: () => 'Capture JPEGs and see their sizes and dimensions in the serial monitor at 115200 baud.',
  },
  {
    id: 'camera-web', name: 'Wi-Fi camera snapshot', kind: 'camera', source: cameraWeb,
    description: () => 'Join the camera’s local Wi-Fi and open the address printed in Serial. Change the example Wi-Fi password in the sketch.',
  },
];

export function eligibleProjects(board) {
  const kind = board.camera ? 'camera' : board.driver ? 'screen' : null;
  return projects.filter((project) => project.kind === kind)
    .map(({ id, name, description }) => ({ id, name, description: description(board) }));
}

export function projectSketch(board, id) {
  if (!eligibleProjects(board).some((project) => project.id === id)) throw new Error('Project does not support this board.');
  const { source } = projects.find((project) => project.id === id);
  return (board.camera ? cameraBase : hardwareCode(board) + gameDisplay) + source;
}
