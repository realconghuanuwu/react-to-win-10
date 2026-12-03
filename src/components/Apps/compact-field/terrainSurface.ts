import {
  DIRT_HALF_WIDTH,
  DIRT_SEGMENTS,
  MAP_HALF,
  ROAD_HALF_WIDTH,
  getDirtTrailDistance,
  getRoadCenterX,
  getTerrainHeight,
  isFarmland,
  isInFactionSafezone,
  isWestStubbleField,
} from './worldMap';

const WHEAT_PLOT_W = 18;
const WHEAT_PLOT_D = 20;
const WHEAT_PLOT_BORDER = 1.3;

export function getWheatPlotInfo(x: number, z: number) {
  const gx = x + MAP_HALF;
  const gz = z + MAP_HALF;
  const plotX = Math.floor(gx / WHEAT_PLOT_W);
  const plotZ = Math.floor(gz / WHEAT_PLOT_D);
  const localX = gx - plotX * WHEAT_PLOT_W;
  const localZ = gz - plotZ * WHEAT_PLOT_D;
  const inBorder =
    localX < WHEAT_PLOT_BORDER * 0.5 ||
    localX > WHEAT_PLOT_W - WHEAT_PLOT_BORDER * 0.5 ||
    localZ < WHEAT_PLOT_BORDER * 0.5 ||
    localZ > WHEAT_PLOT_D - WHEAT_PLOT_BORDER * 0.5;
  const plotHash = ((plotX * 73856093) ^ (plotZ * 19349663)) >>> 0;
  return {
    plotX,
    plotZ,
    localX,
    localZ,
    inBorder,
    rowsAlongX: (plotX + plotZ) % 2 === 0,
    shadeIdx: plotHash % 3,
  };
}

interface TerrainColor {
  r: number;
  g: number;
  b: number;
}

export function linearTerrainColor(hex: string): TerrainColor {
  const rgb = Number.parseInt(hex.slice(1), 16);
  const toLinear = (byte: number) => {
    const channel = byte / 255;
    return channel < 0.04045 ? channel * 0.0773993808 : (channel * 0.9478672986 + 0.0521327014) ** 2.4;
  };
  return { r: toLinear(rgb >> 16), g: toLinear((rgb >> 8) & 255), b: toLinear(rgb & 255) };
}

function blendColor(output: TerrainColor, from: TerrainColor, to: TerrainColor, amount: number) {
  output.r = from.r + amount * (to.r - from.r);
  output.g = from.g + amount * (to.g - from.g);
  output.b = from.b + amount * (to.b - from.b);
}

export function colorTerrainSurface(positions: Float32Array): Float32Array {
  const colors = new Float32Array(positions.length);
  const cGrass = linearTerrainColor('#4b5930');
  const cHill = linearTerrainColor('#5a6739');
  const cFarm = linearTerrainColor('#7f6f44');
  const cFarmBorder = linearTerrainColor('#5a4c35');
  const cStubble = linearTerrainColor('#8a7b49');
  const cDirt = linearTerrainColor('#645642');
  const cRock = linearTerrainColor('#65685c');
  const tmp = { r: 0, g: 0, b: 0 };

  for (let i = 0; i < positions.length / 3; i++) {
    const x = positions[i * 3];
    const z = positions[i * 3 + 2];
    const y = getTerrainHeight(x, z);
    positions[i * 3 + 1] = y;

    const trailDist = getDirtTrailDistance(x, z, DIRT_HALF_WIDTH + 1.1);
    const roadDist = Math.abs(x - getRoadCenterX(z));
    blendColor(tmp, cGrass, cHill, Math.min(1, Math.max(0, (y - 1.5) / 5.5)));

    if (isFarmland(x, z) || isWestStubbleField(x, z)) {
      const plot = getWheatPlotInfo(x, z);
      if (plot.inBorder) {
        blendColor(tmp, tmp, cFarmBorder, 0.88);
      } else if (isFarmland(x, z)) {
        const shade = plot.shadeIdx === 0 ? 0.86 : plot.shadeIdx === 1 ? 0.74 : 0.64;
        blendColor(tmp, tmp, cFarm, shade);
      } else {
        blendColor(tmp, tmp, cStubble, 0.76);
      }
    }
    if (trailDist < DIRT_HALF_WIDTH + 1.1) {
      blendColor(tmp, tmp, cDirt, Math.max(0, Math.min(1, 1 - trailDist / (DIRT_HALF_WIDTH + 1.1))));
    }
    if (roadDist < ROAD_HALF_WIDTH + 1.2) {
      blendColor(tmp, tmp, cDirt, 0.72);
    }
    if (isInFactionSafezone(x, z, 'soviet') || isInFactionSafezone(x, z, 'germany')) {
      blendColor(tmp, tmp, cDirt, 0.85);
    }
    if (y > 6.2) {
      blendColor(tmp, tmp, cRock, Math.min(0.55, (y - 6.2) / 3.5));
    }

    const jitter = Math.sin(x * 0.27 + z * 0.23) * 0.028;
    colors[i * 3] = Math.max(0, Math.min(1, tmp.r + jitter));
    colors[i * 3 + 1] = Math.max(0, Math.min(1, tmp.g + jitter));
    colors[i * 3 + 2] = Math.max(0, Math.min(1, tmp.b + jitter * 0.5));
  }

  return colors;
}

export function paintTerrainRoads(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const context = canvas.getContext('2d')!;
  const scale = canvas.width / (MAP_HALF * 2);
  context.setTransform(scale, 0, 0, scale, canvas.width * 0.5, canvas.height * 0.5);
  context.lineCap = 'round';

  for (const [ax, az, bx, bz, halfWidth = DIRT_HALF_WIDTH] of DIRT_SEGMENTS) {
    context.beginPath();
    context.moveTo(ax, az);
    context.lineTo(bx, bz);
    context.lineWidth = halfWidth * 2;
    context.strokeStyle = '#695942';
    context.stroke();
  }

  context.beginPath();
  context.moveTo(getRoadCenterX(-MAP_HALF - 1), -MAP_HALF - 1);
  for (let z = -MAP_HALF; z <= MAP_HALF + 1; z++) {
    context.lineTo(getRoadCenterX(z), z);
  }
  context.lineCap = 'butt';
  context.lineJoin = 'round';
  context.lineWidth = ROAD_HALF_WIDTH * 2;
  context.strokeStyle = '#333638';
  context.stroke();

  return canvas;
}
