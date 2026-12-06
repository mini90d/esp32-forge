import { hardwareCode } from './hardware.js';
import { poolEngine, poolInterface, poolPresenter } from '../firmware/billiards/interface.js';
import { gameDisplay, snake, pong, flappy } from '../firmware/arcade.js';
import { cameraBase, cameraSerial, cameraWeb } from '../firmware/camera.js';

const projects = [
  {
    id: 'billiards', name: '8-ball Billiards', kind: 'screen',
    description: (board) => board.touch
      ? 'Choose two players or CPU. Drag back, aim with the guide, then release. After a foul, tap a clear spot for ball-in-hand.'
      : 'Tap to start the saved mode or hold to switch modes. Hold the game button to rotate the aim line, then release to shoot.',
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
    description: () => 'Open the serial monitor at 115200 baud and send ? to see the Wi-Fi password and camera URL. A new password is generated on each boot.',
  },
];

export function eligibleProjects(board) {
  const kind = board.camera ? 'camera' : board.driver ? 'screen' : null;
  return projects.filter((project) => project.kind === kind)
    .map(({ id, name, description }) => ({ id, name, description: description(board) }));
}

export async function projectSketch(board, id, loadText) {
  if (!eligibleProjects(board).some((project) => project.id === id)) throw new Error('Project does not support this board.');
  const { source } = projects.find((project) => project.id === id);
  if (id === 'billiards') {
    return await poolEngine(loadText) + hardwareCode(board) + gameDisplay + poolPresenter(board) + poolInterface;
  }
  return (board.camera ? cameraBase : hardwareCode(board) + gameDisplay) + source;
}
