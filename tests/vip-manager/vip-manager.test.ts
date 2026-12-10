import {
  afterEach,
  assert,
  clearStore,
  describe,
  log,
  test,
} from "matchstick-as/assembly/index";
import { BigInt, Bytes } from "@graphprotocol/graph-ts";
import { Community, LockTransaction } from "../../generated/schema";

import {
  handleCommunityTierGranted,
  handleCommunityTierGrantedWithRepresentative,
  handleCommunityTierRevoked,
  handleTierTokensLocked,
  handleTierUpgraded,
  handleTokensLocked,
  handleTokensUnlocked,
  lockTransactionId,
} from "../../src/vip-manager";
import { generateActivityId } from "../../src/utils/community-membership";
import {
  userAddress1,
  userAddress2,
  lockAmount1,
  lockAmount2,
  lockTimestamp,
  unlockTime1,
  unlockTime2,
  bronzeBadgeId,
  silverBadgeId,
  goldBadgeId,
  bronzeAmount,
  silverAmount,
} from "./constants";
import {
  createCommunityTierGrantedEvent,
  createCommunityTierGrantedWithRepresentativeEvent,
  createCommunityTierRevokedEvent,
  createTierTokensLockedEvent,
  createTierUpgradedEvent,
  createTokensLockedEvent,
  createTokensUnlockedEvent,
} from "./utils";

// Helper: create and store a minimal Community entity in the mock store.
function createAndSaveCommunity(id: string): void {
  const community = new Community(id);
  community.name = "Test Community";
  community.createdAt = BigInt.fromI32(1683094249);
  community.tierId = BigInt.zero();
  community.tierName = "unaffiliated";
  community.tierExpiresAt = BigInt.zero();
  community.managerAddress = "0x0000000000000000000000000000000000000001";
  community.manager = "0x0000000000000000000000000000000000000001";
  community.managerBadge = id;
  community.assistantBadge = id;
  community.memberBadge = id;
  community.memberCount = BigInt.zero();
  community.badgeCount = BigInt.zero();
  community.save();
}

describe("VipManager — handleTokensLocked", () => {
  afterEach(() => {
    clearStore();
  });

  test("creates a LockTransaction with type lock and correct fields", () => {
    let event = createTokensLockedEvent(
      userAddress1,
      lockAmount1,
      unlockTime1,
      lockTimestamp,
    );
    handleTokensLocked(event);

    let txId = lockTransactionId(event);

    assert.entityCount("LockTransaction", 1);
    assert.fieldEquals("LockTransaction", txId, "type", "lock");
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "userAddress",
      userAddress1.toLowerCase(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "user",
      userAddress1.toLowerCase(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "amount",
      lockAmount1.toString(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "lockDate",
      lockTimestamp.toString(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "unlockDate",
      unlockTime1.toString(),
    );

    log.success(
      "handleTokensLocked creates LockTransaction with correct fields",
      [],
    );
  });

  test("each lock call creates a separate LockTransaction", () => {
    handleTokensLocked(
      createTokensLockedEvent(
        userAddress1,
        lockAmount1,
        unlockTime1,
        lockTimestamp,
      ),
    );
    handleTokensLocked(
      createTokensLockedEvent(
        userAddress1,
        lockAmount2,
        unlockTime2,
        lockTimestamp + 1000,
      ),
    );

    assert.entityCount("LockTransaction", 2);

    log.success("each lock call creates a distinct LockTransaction", []);
  });

  test("multiple users get independent LockTransactions", () => {
    let event1 = createTokensLockedEvent(
      userAddress1,
      lockAmount1,
      unlockTime1,
      lockTimestamp,
    );
    let event2 = createTokensLockedEvent(
      userAddress2,
      lockAmount2,
      unlockTime2,
      lockTimestamp + 1,
    );
    handleTokensLocked(event1);
    handleTokensLocked(event2);

    assert.entityCount("LockTransaction", 2);
    assert.fieldEquals(
      "LockTransaction",
      lockTransactionId(event1),
      "amount",
      lockAmount1.toString(),
    );
    assert.fieldEquals(
      "LockTransaction",
      lockTransactionId(event2),
      "amount",
      lockAmount2.toString(),
    );

    log.success("multiple users get independent LockTransactions", []);
  });
});

describe("VipManager — handleTokensUnlocked", () => {
  afterEach(() => {
    clearStore();
  });

  test("creates a LockTransaction with type claim and correct fields", () => {
    handleTokensLocked(
      createTokensLockedEvent(
        userAddress1,
        lockAmount1,
        unlockTime1,
        lockTimestamp,
      ),
    );

    let unlockEvent = createTokensUnlockedEvent(
      userAddress1,
      lockAmount1,
      lockTimestamp + 1,
    );
    handleTokensUnlocked(unlockEvent);

    let txId = lockTransactionId(unlockEvent);

    assert.entityCount("LockTransaction", 2);
    assert.fieldEquals("LockTransaction", txId, "type", "claim");
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "userAddress",
      userAddress1.toLowerCase(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "user",
      userAddress1.toLowerCase(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "amount",
      lockAmount1.toString(),
    );

    assert.fieldEquals(
      "LockTransaction",
      txId,
      "unlockDate",
      (lockTimestamp + 1).toString(),
    );

    log.success("handleTokensUnlocked creates claim LockTransaction", []);
  });

  test("does not affect other users", () => {
    let lockEvent2 = createTokensLockedEvent(
      userAddress2,
      lockAmount2,
      unlockTime2,
      lockTimestamp + 1,
    );
    handleTokensLocked(
      createTokensLockedEvent(
        userAddress1,
        lockAmount1,
        unlockTime1,
        lockTimestamp,
      ),
    );
    handleTokensLocked(lockEvent2);

    handleTokensUnlocked(
      createTokensUnlockedEvent(userAddress1, lockAmount1, lockTimestamp + 2),
    );

    assert.fieldEquals(
      "LockTransaction",
      lockTransactionId(lockEvent2),
      "type",
      "lock",
    );

    log.success("handleTokensUnlocked does not affect other users", []);
  });

  test("unlock with no prior lock still creates a claim LockTransaction", () => {
    let unlockEvent = createTokensUnlockedEvent(
      userAddress1,
      lockAmount1,
      lockTimestamp,
    );
    handleTokensUnlocked(unlockEvent);

    assert.entityCount("LockTransaction", 1);
    assert.fieldEquals(
      "LockTransaction",
      lockTransactionId(unlockEvent),
      "type",
      "claim",
    );

    log.success(
      "handleTokensUnlocked records claim even with no prior lock tx",
      [],
    );
  });
});

describe("VipManager — handleCommunityTierGranted", () => {
  afterEach(() => {
    clearStore();
  });

  test("sets tierId, tierName, and tierExpiresAt on the Community", () => {
    createAndSaveCommunity("1");

    const expiry = BigInt.fromI32(1900000000);
    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(1),
        goldBadgeId, // gold
        expiry,
        lockTimestamp,
      ),
    );

    assert.fieldEquals("Community", "1", "tierId", goldBadgeId.toString());
    assert.fieldEquals("Community", "1", "tierName", "gold");
    assert.fieldEquals("Community", "1", "tierExpiresAt", expiry.toString());

    log.success("handleCommunityTierGranted sets gold tier correctly", []);
  });

  test("maps bronzeBadgeId to bronze", () => {
    createAndSaveCommunity("2");

    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(2),
        bronzeBadgeId,
        BigInt.fromI32(1900000001),
        lockTimestamp,
      ),
    );

    assert.fieldEquals("Community", "2", "tierId", bronzeBadgeId.toString());
    assert.fieldEquals("Community", "2", "tierName", "bronze");

    log.success("handleCommunityTierGranted maps bronzeBadgeId to bronze", []);
  });

  test("maps silverBadgeId to silver", () => {
    createAndSaveCommunity("3");

    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(3),
        silverBadgeId,
        BigInt.fromI32(1900000002),
        lockTimestamp,
      ),
    );

    assert.fieldEquals("Community", "3", "tierId", silverBadgeId.toString());
    assert.fieldEquals("Community", "3", "tierName", "silver");

    log.success("handleCommunityTierGranted maps silverBadgeId to silver", []);
  });

  test("unknown tierId falls back to unaffiliated", () => {
    createAndSaveCommunity("4");

    const unknownId = BigInt.fromI32(99);
    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(4),
        unknownId,
        BigInt.fromI32(1900000003),
        lockTimestamp,
      ),
    );

    assert.fieldEquals("Community", "4", "tierId", unknownId.toString());
    assert.fieldEquals("Community", "4", "tierName", "unaffiliated");

    log.success("unknown tierId falls back to unaffiliated", []);
  });

  test("does nothing when Community does not exist", () => {
    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(999),
        goldBadgeId,
        BigInt.fromI32(1900000000),
        lockTimestamp,
      ),
    );

    assert.notInStore("Community", "999");

    log.success(
      "handleCommunityTierGranted is a no-op when Community is absent",
      [],
    );
  });
});

describe("VipManager — handleCommunityTierRevoked", () => {
  afterEach(() => {
    clearStore();
  });

  test("resets tierId to 0, tierName to unaffiliated, tierExpiresAt to 0", () => {
    createAndSaveCommunity("10");

    // First grant a tier
    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(10),
        goldBadgeId,
        BigInt.fromI32(1900000000),
        lockTimestamp,
      ),
    );
    assert.fieldEquals("Community", "10", "tierId", goldBadgeId.toString());

    // Then revoke it
    handleCommunityTierRevoked(
      createCommunityTierRevokedEvent(BigInt.fromI32(10), lockTimestamp + 1),
    );

    assert.fieldEquals("Community", "10", "tierId", "0");
    assert.fieldEquals("Community", "10", "tierName", "unaffiliated");
    assert.fieldEquals("Community", "10", "tierExpiresAt", "0");

    log.success(
      "handleCommunityTierRevoked resets tier fields to defaults",
      [],
    );
  });

  test("does nothing when Community does not exist", () => {
    handleCommunityTierRevoked(
      createCommunityTierRevokedEvent(BigInt.fromI32(888), lockTimestamp),
    );

    assert.notInStore("Community", "888");

    log.success(
      "handleCommunityTierRevoked is a no-op when Community is absent",
      [],
    );
  });
});

describe("VipManager — CommunityTierGrantedActivity", () => {
  afterEach(() => {
    clearStore();
  });

  test("Should create one CommunityTierGrantedActivity when tier is granted", () => {
    createAndSaveCommunity("20");

    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(20),
        goldBadgeId,
        BigInt.fromI32(1900000000),
        lockTimestamp,
      ),
    );

    assert.entityCount("CommunityTierGrantedActivity", 1);

    log.success("CommunityTierGrantedActivity created on tier grant", []);
  });

  test("Activity tierId, tierName, tierExpiresAt match the granted tier", () => {
    createAndSaveCommunity("21");

    const expiry = BigInt.fromI32(1900000001);
    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(21),
        silverBadgeId,
        expiry,
        lockTimestamp,
      ),
    );

    assert.entityCount("CommunityTierGrantedActivity", 1);
    assert.fieldEquals("Community", "21", "tierName", "silver");
    assert.fieldEquals("Community", "21", "tierId", silverBadgeId.toString());
    assert.fieldEquals("Community", "21", "tierExpiresAt", expiry.toString());

    log.success(
      "CommunityTierGrantedActivity fields match the granted tier",
      [],
    );
  });

  test("Multiple grants create multiple activities", () => {
    createAndSaveCommunity("22");
    createAndSaveCommunity("23");

    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(22),
        bronzeBadgeId,
        BigInt.fromI32(1900000002),
        lockTimestamp,
      ),
    );
    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(23),
        goldBadgeId,
        BigInt.fromI32(1900000003),
        lockTimestamp + 1,
      ),
    );

    assert.entityCount("CommunityTierGrantedActivity", 2);

    log.success("Each tier grant creates a distinct activity", []);
  });

  test("Should NOT create activity when Community does not exist", () => {
    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(999),
        goldBadgeId,
        BigInt.fromI32(1900000000),
        lockTimestamp,
      ),
    );

    assert.entityCount("CommunityTierGrantedActivity", 0);

    log.success("No activity when community not found on tier grant", []);
  });
});

describe("VipManager — CommunityTierRevokedActivity", () => {
  afterEach(() => {
    clearStore();
  });

  test("Should create one CommunityTierRevokedActivity when tier is revoked", () => {
    createAndSaveCommunity("30");

    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(30),
        goldBadgeId,
        BigInt.fromI32(1900000000),
        lockTimestamp,
      ),
    );
    handleCommunityTierRevoked(
      createCommunityTierRevokedEvent(BigInt.fromI32(30), lockTimestamp + 1),
    );

    assert.entityCount("CommunityTierRevokedActivity", 1);

    log.success("CommunityTierRevokedActivity created on tier revoke", []);
  });

  test("Activity previousTierId and previousTierName capture the tier before revocation", () => {
    createAndSaveCommunity("31");

    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(31),
        bronzeBadgeId,
        BigInt.fromI32(1900000000),
        lockTimestamp,
      ),
    );

    const revokeEvent = createCommunityTierRevokedEvent(
      BigInt.fromI32(31),
      lockTimestamp + 1,
    );
    handleCommunityTierRevoked(revokeEvent);

    const activityId = generateActivityId(
      revokeEvent.transaction.hash,
      revokeEvent.logIndex.toString(),
      "tier-revoked",
    );
    assert.fieldEquals(
      "CommunityTierRevokedActivity",
      activityId,
      "previousTierId",
      bronzeBadgeId.toString(),
    );
    assert.fieldEquals(
      "CommunityTierRevokedActivity",
      activityId,
      "previousTierName",
      "bronze",
    );

    log.success(
      "CommunityTierRevokedActivity captures previous tier correctly",
      [],
    );
  });

  test("Community tier fields reset to defaults after revocation", () => {
    createAndSaveCommunity("32");

    handleCommunityTierGranted(
      createCommunityTierGrantedEvent(
        BigInt.fromI32(32),
        silverBadgeId,
        BigInt.fromI32(1900000000),
        lockTimestamp,
      ),
    );
    handleCommunityTierRevoked(
      createCommunityTierRevokedEvent(BigInt.fromI32(32), lockTimestamp + 1),
    );

    assert.fieldEquals("Community", "32", "tierId", "0");
    assert.fieldEquals("Community", "32", "tierName", "unaffiliated");
    assert.fieldEquals("Community", "32", "tierExpiresAt", "0");
    assert.entityCount("CommunityTierRevokedActivity", 1);

    log.success(
      "Community resets to defaults and activity is created after revocation",
      [],
    );
  });

  test("Should NOT create activity when Community does not exist", () => {
    handleCommunityTierRevoked(
      createCommunityTierRevokedEvent(BigInt.fromI32(999), lockTimestamp),
    );

    assert.entityCount("CommunityTierRevokedActivity", 0);

    log.success("No activity when community not found on tier revoke", []);
  });
});

describe("VipManager (tier-based) — handleTierTokensLocked", () => {
  afterEach(() => {
    clearStore();
  });

  test("creates a lock LockTransaction with the tier id", () => {
    let event = createTierTokensLockedEvent(
      userAddress1,
      bronzeBadgeId,
      bronzeAmount,
      unlockTime1,
      lockTimestamp,
    );
    handleTierTokensLocked(event);

    let txId = lockTransactionId(event);

    assert.entityCount("LockTransaction", 1);
    assert.fieldEquals("LockTransaction", txId, "type", "lock");
    assert.fieldEquals("LockTransaction", txId, "tierId", "1");
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "userAddress",
      userAddress1.toLowerCase(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "user",
      userAddress1.toLowerCase(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "amount",
      bronzeAmount.toString(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "lockDate",
      lockTimestamp.toString(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "unlockDate",
      unlockTime1.toString(),
    );
    assert.entityCount("User", 1);
  });

  test("amount-based locks leave tierId unset", () => {
    let event = createTokensLockedEvent(
      userAddress1,
      lockAmount1,
      unlockTime1,
      lockTimestamp,
    );
    handleTokensLocked(event);

    const tx = LockTransaction.load(lockTransactionId(event));
    assert.assertNotNull(tx);
    assert.assertTrue(tx!.tierId === null);
  });
});

describe("VipManager (tier-based) — handleTierUpgraded", () => {
  afterEach(() => {
    clearStore();
  });

  test("records an upgrade with the new tier and total amount", () => {
    handleTierTokensLocked(
      createTierTokensLockedEvent(
        userAddress1,
        bronzeBadgeId,
        bronzeAmount,
        unlockTime1,
        lockTimestamp,
      ),
    );

    let upgradeEvent = createTierUpgradedEvent(
      userAddress1,
      silverBadgeId,
      silverAmount,
      unlockTime1,
      lockTimestamp + 100,
    );
    handleTierUpgraded(upgradeEvent);

    let txId = lockTransactionId(upgradeEvent);

    assert.entityCount("LockTransaction", 2);
    assert.fieldEquals("LockTransaction", txId, "type", "upgrade");
    assert.fieldEquals("LockTransaction", txId, "tierId", "2");
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "amount",
      silverAmount.toString(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "lockDate",
      (lockTimestamp + 100).toString(),
    );
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "unlockDate",
      unlockTime1.toString(),
    );
  });

  test("a claim after a tier lock is recorded without a tier", () => {
    handleTierTokensLocked(
      createTierTokensLockedEvent(
        userAddress1,
        bronzeBadgeId,
        bronzeAmount,
        unlockTime1,
        lockTimestamp,
      ),
    );
    let unlockEvent = createTokensUnlockedEvent(
      userAddress1,
      bronzeAmount,
      lockTimestamp + 1,
    );
    handleTokensUnlocked(unlockEvent);

    let txId = lockTransactionId(unlockEvent);
    assert.fieldEquals("LockTransaction", txId, "type", "claim");
    const tx = LockTransaction.load(txId);
    assert.assertNotNull(tx);
    assert.assertTrue(tx!.tierId === null);
    assert.fieldEquals(
      "LockTransaction",
      txId,
      "amount",
      bronzeAmount.toString(),
    );
  });
});

describe("VipManager (tier-based) — handleCommunityTierGrantedWithRepresentative", () => {
  afterEach(() => {
    clearStore();
  });

  test("sets the community tier and records a granted activity", () => {
    createAndSaveCommunity("42");
    const expiry = BigInt.fromI32(1893456000);
    let event = createCommunityTierGrantedWithRepresentativeEvent(
      BigInt.fromI32(42),
      goldBadgeId,
      expiry,
      userAddress2,
      lockTimestamp,
    );
    handleCommunityTierGrantedWithRepresentative(event);

    assert.fieldEquals("Community", "42", "tierId", "3");
    assert.fieldEquals("Community", "42", "tierName", "gold");
    assert.fieldEquals("Community", "42", "tierExpiresAt", expiry.toString());

    const activityId = generateActivityId(
      event.transaction.hash,
      event.logIndex.toString(),
      "tier-granted",
    );
    assert.entityCount("CommunityTierGrantedActivity", 1);
    assert.fieldEquals("CommunityTierGrantedActivity", activityId, "tierId", "3");
    assert.fieldEquals(
      "CommunityTierGrantedActivity",
      activityId,
      "tierName",
      "gold",
    );
    assert.fieldEquals(
      "CommunityTierGrantedActivity",
      activityId,
      "community",
      "42",
    );
  });

  test("ignores grants for unknown communities", () => {
    handleCommunityTierGrantedWithRepresentative(
      createCommunityTierGrantedWithRepresentativeEvent(
        BigInt.fromI32(999),
        bronzeBadgeId,
        BigInt.fromI32(1893456000),
        userAddress2,
        lockTimestamp,
      ),
    );

    assert.entityCount("Community", 0);
    assert.entityCount("CommunityTierGrantedActivity", 0);
  });
});

// AssemblyScript has no closures, so the shared hash comes from a function.
function sharedHash(): Bytes {
  return Bytes.fromHexString(
    "0x00000000000000000000000000000000000000000000000000000000000000aa",
  );
}

describe("VipManager — several VIP events in one transaction", () => {
  afterEach(() => {
    clearStore();
  });

  test("unlock then lock in one transaction keeps both rows", () => {
    let unlockEvent = createTokensUnlockedEvent(
      userAddress1,
      bronzeAmount,
      lockTimestamp,
    );
    unlockEvent.transaction.hash = sharedHash();
    unlockEvent.logIndex = BigInt.fromI32(0);
    let lockEvent = createTierTokensLockedEvent(
      userAddress1,
      silverBadgeId,
      silverAmount,
      unlockTime1,
      lockTimestamp,
    );
    lockEvent.transaction.hash = sharedHash();
    lockEvent.logIndex = BigInt.fromI32(1);

    handleTokensUnlocked(unlockEvent);
    handleTierTokensLocked(lockEvent);

    assert.entityCount("LockTransaction", 2);
    assert.fieldEquals(
      "LockTransaction",
      lockTransactionId(unlockEvent),
      "type",
      "claim",
    );
    assert.fieldEquals(
      "LockTransaction",
      lockTransactionId(lockEvent),
      "type",
      "lock",
    );
  });

  test("lock then upgradeTier in one transaction keeps both rows", () => {
    let lockEvent = createTierTokensLockedEvent(
      userAddress1,
      bronzeBadgeId,
      bronzeAmount,
      unlockTime1,
      lockTimestamp,
    );
    lockEvent.transaction.hash = sharedHash();
    lockEvent.logIndex = BigInt.fromI32(3);
    let upgradeEvent = createTierUpgradedEvent(
      userAddress1,
      goldBadgeId,
      silverAmount,
      unlockTime1,
      lockTimestamp,
    );
    upgradeEvent.transaction.hash = sharedHash();
    upgradeEvent.logIndex = BigInt.fromI32(4);

    handleTierTokensLocked(lockEvent);
    handleTierUpgraded(upgradeEvent);

    assert.entityCount("LockTransaction", 2);
    assert.fieldEquals(
      "LockTransaction",
      lockTransactionId(lockEvent),
      "type",
      "lock",
    );
    assert.fieldEquals(
      "LockTransaction",
      lockTransactionId(upgradeEvent),
      "tierId",
      "3",
    );
    assert.fieldEquals(
      "LockTransaction",
      lockTransactionId(upgradeEvent),
      "type",
      "upgrade",
    );
  });
});
