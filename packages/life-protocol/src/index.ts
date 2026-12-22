// UTF-8. @monster-world/life-protocol public Clean-Room barrel.

export {
  breedLifeGenomes,
  evaluateLifeAllometry,
  previewLifePunnettCross,
  sanitizeLifeGenome,
  type LifeAllometryProfile,
  type LifeGenomeV1,
  type LifeHistoryV1,
  type LifeIntegumentV1,
  type LifeNodeKind,
  type LifeOrganMountV1,
  type LifePunnettPreview,
  type LifeScarRecordV1,
  type LifeScarStyle,
  type LifeSkeletonNodeV1,
  type LifeStageId,
  type LifeSymmetryMode,
} from './LifeGenome';

export {
  LIFE_QR_MAX_BYTES,
  crc32Life,
  decodeLifeGenomeCode,
  decodeLifeGenomeFromPngBlob,
  embedLifeGenomeInRgba,
  encodeLifeGenomeCode,
  extractLifeGenomeFromRgba,
  extractPngAncillaryChunk,
  extractPngLifeChunk,
  generateLifeQrMatrix,
  injectPngAncillaryChunk,
  injectPngLifeChunk,
  renderLifeQrSvg,
} from './LifeCardCodec';

export {
  buildLiveThreeCreature,
  compileLifeGenomeToMesh,
  createCreatureNameplateTexture,
  exportLifeGenomeToGlb,
  type CompiledLifeMeshData,
  type LiveThreeCreatureInstance,
} from './LifeGenomeCompiler';

export {
  attachSculptedOrgansToRig,
  bakeRichBiologicalPbrTextures,
  sdfTaperedCapsule,
  smaxPoly,
  type AttachedOrganBundle,
} from './CreatureAnatomySculptor';
