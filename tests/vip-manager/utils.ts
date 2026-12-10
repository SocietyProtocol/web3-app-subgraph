import { Address, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts";
import { newMockEventWithParams } from "matchstick-as/assembly/index";

import {
  CommunityTierGranted,
  CommunityTierGranted1 as CommunityTierGrantedWithRepresentative,
  CommunityTierRevoked,
  TierUpgraded,
  TokensLocked,
  TokensLocked1 as TierTokensLocked,
  TokensUnlocked,
} from "../../generated/SocietyVipManager/SocietyVipManager";
import { vipManagerContractAddress } from "./constants";

export const contractAddress = Address.fromString(vipManagerContractAddress);

// newMockEventWithParams always returns the same hardcoded transaction hash.
// Encode blockTimestamp into the last 4 bytes of a 32-byte hash so that
// events with distinct timestamps produce distinct tx hashes.
function byteToHex(b: i32): string {
  const chars = "0123456789abcdef";
  return chars.charAt((b >> 4) & 0xf) + chars.charAt(b & 0xf);
}

function hashFromTimestamp(blockTimestamp: i32): Bytes {
  // 0x + 56 zero hex chars (28 bytes) + 8 hex chars from timestamp (4 bytes) = 32 bytes total
  return Bytes.fromHexString(
    "0x00000000000000000000000000000000000000000000000000000000" +
      byteToHex((blockTimestamp >> 24) & 0xff) +
      byteToHex((blockTimestamp >> 16) & 0xff) +
      byteToHex((blockTimestamp >> 8) & 0xff) +
      byteToHex(blockTimestamp & 0xff),
  );
}

export function createTokensLockedEvent(
  user: string,
  amount: BigInt,
  unlockTime: BigInt,
  blockTimestamp: i32 = 0,
): TokensLocked {
  let event = changetype<TokensLocked>(
    newMockEventWithParams([
      new ethereum.EventParam(
        "user",
        ethereum.Value.fromAddress(Address.fromString(user)),
      ),
      new ethereum.EventParam(
        "amount",
        ethereum.Value.fromUnsignedBigInt(amount),
      ),
      new ethereum.EventParam(
        "unlockTime",
        ethereum.Value.fromUnsignedBigInt(unlockTime),
      ),
    ]),
  );
  event.address = contractAddress;
  event.block.timestamp = BigInt.fromI32(blockTimestamp);
  event.transaction.hash = hashFromTimestamp(blockTimestamp);
  return event;
}

export function createTokensUnlockedEvent(
  user: string,
  amount: BigInt,
  blockTimestamp: i32 = 0,
): TokensUnlocked {
  let event = changetype<TokensUnlocked>(
    newMockEventWithParams([
      new ethereum.EventParam(
        "user",
        ethereum.Value.fromAddress(Address.fromString(user)),
      ),
      new ethereum.EventParam(
        "amount",
        ethereum.Value.fromUnsignedBigInt(amount),
      ),
    ]),
  );
  event.address = contractAddress;
  event.block.timestamp = BigInt.fromI32(blockTimestamp);
  event.transaction.hash = hashFromTimestamp(blockTimestamp);
  return event;
}

export function createCommunityTierGrantedEvent(
  communityId: BigInt,
  tierId: BigInt,
  expiry: BigInt,
  blockTimestamp: i32 = 0,
): CommunityTierGranted {
  let event = changetype<CommunityTierGranted>(
    newMockEventWithParams([
      new ethereum.EventParam(
        "communityId",
        ethereum.Value.fromUnsignedBigInt(communityId),
      ),
      new ethereum.EventParam(
        "tierId",
        ethereum.Value.fromUnsignedBigInt(tierId),
      ),
      new ethereum.EventParam(
        "expiry",
        ethereum.Value.fromUnsignedBigInt(expiry),
      ),
    ]),
  );
  event.address = contractAddress;
  event.block.timestamp = BigInt.fromI32(blockTimestamp);
  event.transaction.hash = hashFromTimestamp(blockTimestamp);
  return event;
}

export function createCommunityTierRevokedEvent(
  communityId: BigInt,
  blockTimestamp: i32 = 0,
): CommunityTierRevoked {
  let event = changetype<CommunityTierRevoked>(
    newMockEventWithParams([
      new ethereum.EventParam(
        "communityId",
        ethereum.Value.fromUnsignedBigInt(communityId),
      ),
    ]),
  );
  event.address = contractAddress;
  event.block.timestamp = BigInt.fromI32(blockTimestamp);
  event.transaction.hash = hashFromTimestamp(blockTimestamp);
  return event;
}

function uintParam(name: string, value: BigInt): ethereum.EventParam {
  return new ethereum.EventParam(name, ethereum.Value.fromUnsignedBigInt(value));
}

function addressParam(name: string, value: string): ethereum.EventParam {
  return new ethereum.EventParam(
    name,
    ethereum.Value.fromAddress(Address.fromString(value)),
  );
}

// Tier-based VipManager: TokensLocked(user, tierId, amount, unlockTime).
export function createTierTokensLockedEvent(
  user: string,
  tierId: BigInt,
  amount: BigInt,
  unlockTime: BigInt,
  blockTimestamp: i32 = 0,
): TierTokensLocked {
  let event = changetype<TierTokensLocked>(
    newMockEventWithParams([
      addressParam("user", user),
      uintParam("tierId", tierId),
      uintParam("amount", amount),
      uintParam("unlockTime", unlockTime),
    ]),
  );
  event.address = contractAddress;
  event.block.timestamp = BigInt.fromI32(blockTimestamp);
  event.transaction.hash = hashFromTimestamp(blockTimestamp);
  return event;
}

// Tier-based VipManager: TierUpgraded(user, newTierId, newAmount, unlockTime).
export function createTierUpgradedEvent(
  user: string,
  newTierId: BigInt,
  newAmount: BigInt,
  unlockTime: BigInt,
  blockTimestamp: i32 = 0,
): TierUpgraded {
  let event = changetype<TierUpgraded>(
    newMockEventWithParams([
      addressParam("user", user),
      uintParam("newTierId", newTierId),
      uintParam("newAmount", newAmount),
      uintParam("unlockTime", unlockTime),
    ]),
  );
  event.address = contractAddress;
  event.block.timestamp = BigInt.fromI32(blockTimestamp);
  event.transaction.hash = hashFromTimestamp(blockTimestamp);
  return event;
}

// Tier-based VipManager:
// CommunityTierGranted(communityId, tierId, expiry, representative).
export function createCommunityTierGrantedWithRepresentativeEvent(
  communityId: BigInt,
  tierId: BigInt,
  expiry: BigInt,
  representative: string,
  blockTimestamp: i32 = 0,
): CommunityTierGrantedWithRepresentative {
  let event = changetype<CommunityTierGrantedWithRepresentative>(
    newMockEventWithParams([
      uintParam("communityId", communityId),
      uintParam("tierId", tierId),
      uintParam("expiry", expiry),
      addressParam("representative", representative),
    ]),
  );
  event.address = contractAddress;
  event.block.timestamp = BigInt.fromI32(blockTimestamp);
  event.transaction.hash = hashFromTimestamp(blockTimestamp);
  return event;
}
