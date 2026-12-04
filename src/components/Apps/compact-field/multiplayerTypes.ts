import type { IncomingDominationSnapshot } from './domination';
import type { InfantryNetSnapshot, InfantryStance, InfantryWeaponSlot } from './infantryActor';
import type { ArmorZone, ShellType, TankId, TankNetSnapshot } from './tankActor';
import type { WreckSnapshot } from './tankWrecks';
import type { Faction } from './worldMap';

export type NetworkRole = 'offline' | 'host' | 'client';

export interface BattleSlot {
  slotIndex: number;
  tankId: string;
  specId?: TankId;
  faction: Faction;
  controller: 'ai' | 'human';
  peerId: string | null;
  name: string;
  ping: number;
}

export interface RemoteClientInput {
  seq?: number;
  round?: number;
  throttle: number;
  steer: number;
  aimX: number;
  aimY: number;
  aimZ: number;
  fireSeq: number;
  fireCoaxHeld: boolean;
  activeWeapon: 'cannon' | 'coax' | 'turret_mg' | 'rear_mg' | 'hull_mg';
  infantryWeapon: InfantryWeaponSlot;
  repairSeq: number;
  smokeSeq?: number;
  switchAmmoSeq?: number;
  enterExitSeq: number;
  jumpSeq: number;
  stance: InfantryStance;
  sprint: boolean;
  camYaw: number;
  engineOn: boolean;
}

export interface WorldStatePacket {
  type: 'world_state';
  seq: number;
  ackInputSeqs?: Record<string, number>;
  tanks: TankNetSnapshot[];
  infantry: InfantryNetSnapshot[];
  domination: IncomingDominationSnapshot;
}

export interface ShotFiredPacket {
  type: 'shot_fired';
  tankId: string;
  faction: Faction;
  specId: TankId;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
  muzzleSpeed: number;
  damage: number;
  isTracer: boolean;
  shellType?: ShellType;
}

export interface HitEventPacket {
  type: 'hit_event';
  attackerId: string;
  attackerFaction: Faction;
  attackerName: string;
  victimId: string;
  victimName: string;
  killed: boolean;
  damage: number;
  zone: ArmorZone;
  ix: number;
  iy: number;
  iz: number;
  isTracer: boolean;
  victimKind?: 'tank' | 'infantry';
  trackBroken?: boolean;
}

export interface TreeKnockPacket {
  type: 'tree_knock';
  key: number;
  dx: number;
  dz: number;
}

export interface FullSyncPacket {
  type: 'full_sync';
  seq: number;
  round: number;
  self?: { ack: number; fireSeq: number; repairSeq: number; smokeSeq?: number; switchAmmoSeq?: number; enterExitSeq: number; fuel: number };
  slots: BattleSlot[];
  tanks: TankNetSnapshot[];
  infantry: InfantryNetSnapshot[];
  domination: IncomingDominationSnapshot;
  killfeed: Array<{ id: number; killer: string; victim: string; killerFaction: Faction }>;
  knockedPlants: number[];
  wrecks: WreckSnapshot[];
}

export interface SlotReplacedPacket {
  type: 'slot_replaced';
  slots: BattleSlot[];
  notice?: { text: string; faction: Faction };
}

export type ChatChannel = 'team' | 'all' | 'system';

export interface ChatMessagePacket {
  type: 'chat_message';
  id: number;
  channel: ChatChannel;
  sender: string;
  senderFaction: Faction;
  senderPeerId: string | null;
  text: string;
  timestamp: number;
}

export interface MatchResetPacket {
  type: 'match_reset';
  round: number;
  fullSync: FullSyncPacket;
}
