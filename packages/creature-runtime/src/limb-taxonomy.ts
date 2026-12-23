/**
 * Anatomical taxonomy and cross-category mounting rules separating Limb Shafts
 * (`leg` lower weight-bearing chains vs `arm` upper grasping/forelimb chains)
 * from the 36 distal Hand/Foot terminal parts (`L01`–`L36`).
 */
export type LimbRole = 'leg' | 'arm';
export type TerminalRole = 'foot' | 'hand' | 'dual';

export interface LimbTerminalMeta {
  readonly code: string;
  readonly role: TerminalRole;
  readonly label: string;
}

export class LimbCategoryError extends Error {
  constructor(
    readonly targetRole: LimbRole | 'non-limb',
    readonly partCode: string,
    message: string,
  ) {
    super(message);
    this.name = 'LimbCategoryError';
  }
}

const HAND_CODES = new Set([
  'L07', // 扶地前掌
  'L12', // 钉齿掘爪
  'L15', // 双刃镰爪
  'L17', // 弹簧巨钳
  'L20', // 合页晶钳
  'L21', // 倒钩撕爪
  'L22', // 翻砂宽掌
  'L23', // 破壳横钳
  'L25', // 拨沙前肢
  'L30', // 片状锚钳
  'L35', // 冰橇掌刃
  'L36', // 巨勺掘掌
]);

const DUAL_CODES = new Set([
  'L03', // 软垫短爪
  'L13', // 贴壁趾掌
  'L16', // 扣岩锚爪
  'L19', // 雪刃猎爪
  'L32', // 根须软腕
  'L33', // 海星腕瓣
]);

const ROLE_LABELS: Record<TerminalRole, string> = {
  foot: '脚掌',
  hand: '手掌',
  dual: '通用掌足',
};

export function terminalRoleOf(partCode: string): TerminalRole {
  if (HAND_CODES.has(partCode)) return 'hand';
  if (DUAL_CODES.has(partCode)) return 'dual';
  return 'foot';
}

export function terminalRoleLabel(partCode: string): string {
  return ROLE_LABELS[terminalRoleOf(partCode)];
}

export function isTerminalCompatible(targetRole: LimbRole | 'non-limb', partCode: string): boolean {
  if (!/^L\d{2}$/.test(partCode)) return false;
  if (targetRole === 'non-limb') return false;
  const role = terminalRoleOf(partCode);
  if (role === 'dual') return true;
  if (targetRole === 'leg') return role === 'foot';
  return role === 'hand';
}

/**
 * Enforce strict separation between upper-limb hands, lower-limb feet, and non-limb sockets.
 * Throws `LimbCategoryError` with an actionable Chinese message when cross-category placement is attempted.
 */
export function validateTerminalMount(
  targetRole: LimbRole | 'non-limb',
  partCode: string,
  partName?: string,
): void {
  const display = partName ? `${partName}(${partCode})` : partCode;
  if (!/^L\d{2}$/.test(partCode)) {
    throw new LimbCategoryError(targetRole, partCode, `${display} 不是手掌/脚掌末端零件，无法装入肢干末端插座`);
  }
  if (targetRole === 'non-limb') {
    throw new LimbCategoryError('non-limb', partCode, `${display} 只能安装到肢干末端，不能直接装到躯干/头部非肢位`);
  }
  const role = terminalRoleOf(partCode);
  if (targetRole === 'leg' && role === 'hand') {
    throw new LimbCategoryError(
      'leg',
      partCode,
      `跨类安装已拒绝：手掌件「${display}」不能安装到下肢承重步足末端，请装到上肢或改选脚掌件`,
    );
  }
  if (targetRole === 'arm' && role === 'foot') {
    throw new LimbCategoryError(
      'arm',
      partCode,
      `跨类安装已拒绝：脚掌件「${display}」不能安装到上肢/前肢末端，请装到下肢步足或改选手掌件`,
    );
  }
}

export function classifyAllLimbParts(
  parts: Record<string, { name: string; category: string }>,
): LimbTerminalMeta[] {
  return Object.entries(parts)
    .filter(([code]) => /^L\d{2}$/.test(code))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, info]) => ({
      code,
      role: terminalRoleOf(code),
      label: `${info.name} · ${terminalRoleLabel(code)}`,
    }));
}
