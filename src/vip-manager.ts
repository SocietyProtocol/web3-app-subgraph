import { Address, BigInt, ethereum } from "@graphprotocol/graph-ts";
import { generateActivityId } from "./utils/community-membership";
// The ABI carries both VipManager generations. graph codegen suffixes the
// second overload with "1": TokensLocked1 and CommunityTierGranted1 are the
// tier-based (4-arg) events.
import {
  CommunityTierGranted,
  CommunityTierGranted1 as CommunityTierGrantedWithRepresentative,
  CommunityTierRevoked,
  TierUpgraded,
  TokensLocked,
  TokensLocked1 as TierTokensLocked,
  TokensUnlocked,
} from "../generated/SocietyVipManager/SocietyVipManager";
import {
  Community,
  CommunityTierGrantedActivity,
  CommunityTierRevokedActivity,
  LockTransaction,
} from "../generated/schema";
import { findOrCreateUser } from "./user";

const TIER_ID_BRONZE = BigInt.fromI32(1);
const TIER_ID_SILVER = BigInt.fromI32(2);
const TIER_ID_GOLD = BigInt.fromI32(3);

function tierIdToName(tierId: BigInt): string {
  if (tierId.equals(TIER_ID_BRONZE)) return "bronze";
  if (tierId.equals(TIER_ID_SILVER)) return "silver";
  if (tierId.equals(TIER_ID_GOLD)) return "gold";
  return "unaffiliated";
}

function recordCommunityTierGranted(
  event: ethereum.Event,
  communityIdParam: BigInt,
  tierId: BigInt,
  expiry: BigInt,
): void {
  const communityId = communityIdParam.toString();
  const community = Community.load(communityId);
  if (community == null) return;

  const tierName = tierIdToName(tierId);
  community.tierId = tierId;
  community.tierName = tierName;
  community.tierExpiresAt = expiry;
  community.save();

  const activityId = generateActivityId(
    event.transaction.hash,
    event.logIndex.toString(),
    "tier-granted",
  );
  const activity = new CommunityTierGrantedActivity(activityId);
  activity.community = communityId;
  activity.timestamp = event.block.timestamp;
  activity.blockNumber = event.block.number;
  activity.txHash = event.transaction.hash;
  activity.tierId = tierId;
  activity.tierName = tierName;
  activity.tierExpiresAt = expiry;
  activity.save();
}

// Amount-based VipManager: CommunityTierGranted(communityId, tierId, expiry).
export function handleCommunityTierGranted(event: CommunityTierGranted): void {
  recordCommunityTierGranted(
    event,
    event.params.communityId,
    event.params.tierId,
    event.params.expiry,
  );
}

// Tier-based VipManager adds an indexed representative address. The schema has
// no representative field, so it is not stored.
export function handleCommunityTierGrantedWithRepresentative(
  event: CommunityTierGrantedWithRepresentative,
): void {
  recordCommunityTierGranted(
    event,
    event.params.communityId,
    event.params.tierId,
    event.params.expiry,
  );
}

export function handleCommunityTierRevoked(event: CommunityTierRevoked): void {
  const communityId = event.params.communityId.toString();
  const community = Community.load(communityId);
  if (community == null) return;

  const previousTierId = community.tierId;
  const previousTierName = community.tierName;

  community.tierId = BigInt.zero();
  community.tierName = "unaffiliated";
  community.tierExpiresAt = BigInt.zero();
  community.save();

  const activityId = generateActivityId(
    event.transaction.hash,
    event.logIndex.toString(),
    "tier-revoked",
  );
  const activity = new CommunityTierRevokedActivity(activityId);
  activity.community = communityId;
  activity.timestamp = event.block.timestamp;
  activity.blockNumber = event.block.number;
  activity.txHash = event.transaction.hash;
  activity.previousTierId = previousTierId;
  activity.previousTierName = previousTierName;
  activity.save();
}

// One transaction can emit several VIP events (unlock then lock, or lock then
// upgradeTier, from a wallet batch or a contract caller), so the id includes
// the log index. LockTransaction is immutable; a shared id would overwrite a
// row or fail indexing.
export function lockTransactionId(event: ethereum.Event): string {
  return event.transaction.hash.toHex() + "-" + event.logIndex.toString();
}

function saveLockTransaction(
  event: ethereum.Event,
  user: Address,
  amount: BigInt,
  unlockTime: BigInt,
  lockType: string,
  tierId: BigInt | null,
): void {
  let tx = new LockTransaction(lockTransactionId(event));
  tx.userAddress = user;

  findOrCreateUser(user.toHexString());

  tx.user = user.toHex();
  tx.amount = amount;
  tx.lockDate = event.block.timestamp;
  tx.unlockDate = unlockTime;
  tx.type = lockType;
  tx.tierId = tierId;
  tx.save();
}

// Amount-based VipManager: TokensLocked(user, amount, unlockTime).
export function handleTokensLocked(event: TokensLocked): void {
  saveLockTransaction(
    event,
    event.params.user,
    event.params.amount,
    event.params.unlockTime,
    "lock",
    null,
  );
}

// Tier-based VipManager: TokensLocked(user, tierId, amount, unlockTime).
export function handleTierTokensLocked(event: TierTokensLocked): void {
  saveLockTransaction(
    event,
    event.params.user,
    event.params.amount,
    event.params.unlockTime,
    "lock",
    event.params.tierId,
  );
}

// Tier-based VipManager: upgradeTier keeps the unlock time and pulls the
// difference to the new tier amount. newAmount is the new total locked amount.
export function handleTierUpgraded(event: TierUpgraded): void {
  saveLockTransaction(
    event,
    event.params.user,
    event.params.newAmount,
    event.params.unlockTime,
    "upgrade",
    event.params.newTierId,
  );
}

export function handleTokensUnlocked(event: TokensUnlocked): void {
  let userId = event.params.user.toHex();
  let tx = new LockTransaction(lockTransactionId(event));
  tx.userAddress = event.params.user;

  findOrCreateUser(event.params.user.toHexString());

  tx.user = userId;
  tx.amount = event.params.amount;
  tx.lockDate = null;
  tx.unlockDate = event.block.timestamp;
  tx.type = "claim";
  tx.save();
}
