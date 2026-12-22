import { Vector3 } from 'three';
import {
  computeMultiLegPhaseOffset01,
  sampleGaitCycle,
  samplePlantedFootCore,
  type GaitSample,
  type MultiLegGaitKind,
  type PlantedFootOptions,
  type PlantedFootSample,
} from './GaitMath.ts';

export {
  computeMultiLegPhaseOffset01,
  sampleGaitCycle,
  type GaitSample,
  type MultiLegGaitKind,
  type PlantedFootOptions,
  type PlantedFootSample,
};

/**
 * Seekable world-space gait returning a Three.js `Vector3` foothold sample.
 */
export function samplePlantedFoot(
  cycles: number,
  foothold: (touchdown: number, out: Vector3) => Vector3,
  options: PlantedFootOptions = {},
  out = new Vector3(),
): PlantedFootSample<Vector3> {
  return samplePlantedFootCore(cycles, foothold, options, out, new Vector3());
}
