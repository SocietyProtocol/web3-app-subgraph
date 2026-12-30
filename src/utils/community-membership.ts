import { Address, BigInt, Bytes, store } from "@graphprotocol/graph-ts";
import {
  Badge,
  BadgeBurnedActivity,
  BadgeMintedActivity,
  Community,
  CommunityMembership,
  ManagerChangedActivity,
  MemberJoinedActivity,
  MemberLeftActivity,
  MemberTransferredActivity,
  User,
} from "../../generated/schema";
import { findOrCreateUser } from "../user";
import { rebuildUserProtocolRoles } from "../protocol-roles";
import { SocietyProtocolBadges } from "../../generated/SocietyProtocolBadges/SocietyProtocolBadges";

/**
 * Whether `account` still holds at least one of badge `badgeId` on chain.
 *
 * The subgraph models holding as a set, but the badges are ERC-1155: an
 * account can own several of the same badge, so a burn or transfer of one
 * must not drop the holder while a balance remains. Reads the balance at the
 * event's block. When the call reverts (e.g. a hook's `onBalanceOf`) it
 * returns false, which keeps the previous "one event removes the holder"
 * behavior.
 */
export function stillHoldsBadge(
  contract: Address,
  account: Address,
  badgeId: BigInt,
): boolean {
  const result = SocietyProtocolBadges.bind(contract).try_balanceOf(
    account,
    badgeId,
  );
  if (result.reverted) {
    return false;
  }
  return result.value.gt(BigInt.zero());
}

export function generateActivityId(
  txHash: Bytes,
  logIndex: string,
  suffix: string,
): string {
  if (suffix.length > 0) {
    return txHash.toHex() + "-" + logIndex + "-" + suffix;
  }
  return txHash.toHex() + "-" + logIndex;
}

export function generateMembershipId(
  userId: string,
  communityId: string,
): string {
  return userId + "-" + communityId;
}

export function upsertCommunityMembership(
  userId: string,
  communityId: string,
  joinActivityId: string,
): void {
  const membershipId = generateMembershipId(userId, communityId);
  let membership = CommunityMembership.load(membershipId);
  if (membership == null) {
    membership = new CommunityMembership(membershipId);
    membership.user = userId;
    membership.community = communityId;
  }
  membership.joinActivity = joinActivityId;
  membership.save();
}

function recordMemberJoined(
  userId: string,
  communityId: string,
  badgeId: string,
  txHash: Bytes,
  blockTimestamp: BigInt,
  blockNumber: BigInt,
  logIndex: string,
): void {
  const activityId = generateActivityId(txHash, logIndex, "member-join");
  const activity = new MemberJoinedActivity(activityId);
  activity.community = communityId;
  activity.timestamp = blockTimestamp.plus(BigInt.fromI32(1)); // ensure ordering after the mint or transfer activity
  activity.blockNumber = blockNumber;
  activity.txHash = txHash;
  activity.badge = badgeId;
  activity.user = userId;
  activity.save();

  upsertCommunityMembership(userId, communityId, activityId);
}

function removeCommunityMembership(userId: string, communityId: string): void {
  const membershipId = generateMembershipId(userId, communityId);
  if (CommunityMembership.load(membershipId) != null) {
    store.remove("CommunityMembership", membershipId);
  }
}

function removeManagedCommunity(user: User, communityId: string): void {
  const index = user.managedCommunities.indexOf(communityId);
  if (index >= 0) {
    const updatedCommunities = user.managedCommunities;
    updatedCommunities.splice(index, 1);
    user.managedCommunities = updatedCommunities;
    user.save();
  }
}

export function mint(
  badgeId: BigInt,
  userId: Address,
  value: BigInt,
  txHash: Bytes,
  blockTimestamp: BigInt,
  blockNumber: BigInt,
  logIndex: string,
): void {
  // ERC-1155 allows amount 0: no balance changes.
  if (value.isZero()) {
    return;
  }

  const badge = Badge.load(badgeId.toString());
  const user = findOrCreateUser(userId.toHexString());

  if (badge == null) {
    return;
  }

  const alreadyHasBadge = user.badges.indexOf(badge.id) >= 0;

  if (alreadyHasBadge) {
    return;
  }

  const updatedBadges = user.badges;
  updatedBadges.push(badge.id);
  user.badges = updatedBadges;
  rebuildUserProtocolRoles(user);
  user.save();

  badge.holdersCount = badge.holdersCount.plus(BigInt.fromI32(1));
  badge.save();

  if (badge.community != null) {
    const community = Community.load(badge.community!);
    if (community != null) {
      // Always record the badge mint
      const mintActivityId = generateActivityId(
        txHash,
        logIndex,
        "badge-minted",
      );
      const mintActivity = new BadgeMintedActivity(mintActivityId);
      mintActivity.community = community.id;
      mintActivity.timestamp = blockTimestamp;
      mintActivity.blockNumber = blockNumber;
      mintActivity.txHash = txHash;
      mintActivity.badge = badge.id;
      mintActivity.user = user.id;
      mintActivity.save();

      if (badge.id == community.managerBadge) {
        // Manager badge mint → track manager joining their community
        if (!user.managedCommunities.includes(community.id)) {
          const updatedManaged = user.managedCommunities;
          updatedManaged.push(community.id);
          user.managedCommunities = updatedManaged;
          user.save();
        }
      } else if (
        community.memberBadge != null &&
        badge.id == community.memberBadge &&
        !user.communities.includes(community.id)
      ) {
        // Member badge mint → user joins community
        const updatedCommunities = user.communities;
        updatedCommunities.push(community.id);
        user.communities = updatedCommunities;
        user.save();
        community.memberCount = community.memberCount.plus(BigInt.fromI32(1));
        community.save();

        recordMemberJoined(
          user.id,
          community.id,
          badge.id,
          txHash,
          blockTimestamp,
          blockNumber,
          logIndex,
        );
      }
    }
  }
}

export function burn(
  contract: Address,
  badgeId: BigInt,
  userId: Address,
  value: BigInt,
  txHash: Bytes,
  blockTimestamp: BigInt,
  blockNumber: BigInt,
  logIndex: string,
): void {
  // ERC-1155 allows amount 0: no balance changes.
  if (value.isZero()) {
    return;
  }

  const badge = Badge.load(badgeId.toString());
  const user = findOrCreateUser(userId.toHexString());

  if (badge == null) {
    return;
  }

  const badgeIndex = user.badges.indexOf(badge.id);

  // Another copy of the badge remains: still a holder, nothing to undo.
  if (badgeIndex >= 0 && stillHoldsBadge(contract, userId, badgeId)) {
    return;
  }

  if (badgeIndex >= 0) {
    const updatedBadges = user.badges;
    updatedBadges.splice(badgeIndex, 1);
    user.badges = updatedBadges;
    rebuildUserProtocolRoles(user);
    user.save();

    badge.holdersCount = badge.holdersCount.minus(BigInt.fromI32(1));
    badge.save();

    if (badge.community != null) {
      const community = Community.load(badge.community!);
      if (community != null) {
        const burnActivityId = generateActivityId(
          txHash,
          logIndex,
          "badge-burned",
        );
        const burnActivity = new BadgeBurnedActivity(burnActivityId);
        burnActivity.community = community.id;
        burnActivity.timestamp = blockTimestamp;
        burnActivity.blockNumber = blockNumber;
        burnActivity.txHash = txHash;
        burnActivity.badge = badge.id;
        burnActivity.user = user.id;
        burnActivity.save();

        if (badge.id == community.managerBadge) {
          removeManagedCommunity(user, community.id);
        } else if (
          community.memberBadge != null &&
          badge.id == community.memberBadge
        ) {
          // Member badge burned → user leaves community
          const communityIndex = user.communities.indexOf(community.id);
          if (communityIndex >= 0) {
            const updatedCommunities = user.communities;
            updatedCommunities.splice(communityIndex, 1);
            user.communities = updatedCommunities;
            user.save();
            community.memberCount = community.memberCount.minus(
              BigInt.fromI32(1),
            );
            community.save();

            const activityId = generateActivityId(
              txHash,
              logIndex,
              "member-left",
            );
            const activity = new MemberLeftActivity(activityId);
            activity.community = community.id;
            activity.timestamp = blockTimestamp.plus(BigInt.fromI32(1)); // ensure ordering after burn activity
            activity.blockNumber = blockNumber;
            activity.txHash = txHash;
            activity.badge = badge.id;
            activity.user = user.id;
            activity.save();

            removeCommunityMembership(user.id, community.id);
          }
        }
      }
    }
  }
}

export function transfer(
  contract: Address,
  badgeId: BigInt,
  fromUserId: Address,
  toUserId: Address,
  value: BigInt,
  txHash: Bytes,
  blockTimestamp: BigInt,
  blockNumber: BigInt,
  logIndex: string,
): void {
  // Amount 0 or a transfer to oneself: no balance changes.
  if (value.isZero() || fromUserId.equals(toUserId)) {
    return;
  }

  const badge = Badge.load(badgeId.toString());
  const fromUser = findOrCreateUser(fromUserId.toHexString());
  const toUser = findOrCreateUser(toUserId.toHexString());

  if (badge == null) {
    return;
  }

  const badgeIndex = fromUser.badges.indexOf(badge.id);
  const fromStillHolds =
    badgeIndex >= 0 && stillHoldsBadge(contract, fromUserId, badgeId);

  if (badgeIndex >= 0 && !fromStillHolds) {
    const updatedBadges = fromUser.badges;
    updatedBadges.splice(badgeIndex, 1);
    fromUser.badges = updatedBadges;
    rebuildUserProtocolRoles(fromUser);
    fromUser.save();
    badge.holdersCount = badge.holdersCount.minus(BigInt.fromI32(1));
    badge.save();
  }

  const alreadyHasBadge = toUser.badges.indexOf(badge.id) >= 0;

  if (!alreadyHasBadge) {
    const updatedBadges = toUser.badges;
    updatedBadges.push(badge.id);
    toUser.badges = updatedBadges;
    rebuildUserProtocolRoles(toUser);
    toUser.save();
    badge.holdersCount = badge.holdersCount.plus(BigInt.fromI32(1));
    badge.save();
  }

  if (badge.community != null) {
    const community = Community.load(badge.community!);

    if (community != null && badge.id == community.managerBadge) {
      // Every holder of the manager badge manages the community
      if (!fromStillHolds) {
        removeManagedCommunity(fromUser, community.id);
      }

      if (!toUser.managedCommunities.includes(community.id)) {
        const updatedCommunities = toUser.managedCommunities;
        updatedCommunities.push(community.id);
        toUser.managedCommunities = updatedCommunities;
        toUser.save();
      }

      // The recorded manager changes only when they no longer hold the badge
      if (
        !stillHoldsBadge(
          contract,
          Address.fromString(community.managerAddress),
          badgeId,
        )
      ) {
        community.managerAddress = toUserId.toHexString();
        community.manager = toUserId.toHexString();
        community.save();

        const activityId = generateActivityId(
          txHash,
          logIndex,
          "manager-changed",
        );
        const activity = new ManagerChangedActivity(activityId);
        activity.community = community.id;
        activity.timestamp = blockTimestamp;
        activity.blockNumber = blockNumber;
        activity.txHash = txHash;
        activity.badge = badge.id;
        activity.fromManager = fromUserId.toHexString();
        activity.toManager = toUserId.toHexString();
        activity.save();
      }
    } else if (
      community != null &&
      community.memberBadge != null &&
      badge.id == community.memberBadge
    ) {
      // Member badge transfer → transfer community membership
      const fromIndex = fromUser.communities.indexOf(community.id);
      if (fromIndex >= 0 && !fromStillHolds) {
        const fromCommunities = fromUser.communities;
        fromCommunities.splice(fromIndex, 1);
        fromUser.communities = fromCommunities;
        fromUser.save();
        removeCommunityMembership(fromUser.id, community.id);
        community.memberCount = community.memberCount.minus(BigInt.fromI32(1));
        community.save();
      }

      if (!alreadyHasBadge && !toUser.communities.includes(community.id)) {
        const toCommunities = toUser.communities;
        toCommunities.push(community.id);
        toUser.communities = toCommunities;
        toUser.save();
        community.memberCount = community.memberCount.plus(BigInt.fromI32(1));
        community.save();

        const activityId = generateActivityId(
          txHash,
          logIndex,
          "member-transferred",
        );
        const activity = new MemberTransferredActivity(activityId);
        activity.community = community.id;
        activity.timestamp = blockTimestamp;
        activity.blockNumber = blockNumber;
        activity.txHash = txHash;
        activity.badge = badge.id;
        activity.fromUser = fromUserId.toHexString();
        activity.toUser = toUserId.toHexString();
        activity.save();

        recordMemberJoined(
          toUser.id,
          community.id,
          badge.id,
          txHash,
          blockTimestamp,
          blockNumber,
          logIndex,
        );
      }
    }
  }
}
