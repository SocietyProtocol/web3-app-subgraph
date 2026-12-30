import {
  afterEach,
  assert,
  beforeEach,
  clearStore,
  describe,
  test,
} from "matchstick-as/assembly/index";
import { Address, BigInt } from "@graphprotocol/graph-ts";
import { Badge, Community, User } from "../../generated/schema";
import {
  handleTransferBatch,
  handleTransferSingle,
} from "../../src/society-protocol-badges";
import { findOrCreateUser } from "../../src/user";
import { findOrCreateBadge } from "../../src/utils/badge";
import { generateMembershipId } from "../../src/utils/community-membership";
import {
  createTransferBatchEvent,
  createTransferSingleEvent,
  mockBalanceOf,
  ZERO_ADDRESS,
} from "./society-protocol-badges-utils";

const ZERO = Address.fromString(ZERO_ADDRESS);
const ALICE = Address.fromString("0x5eA1474CeFA1ea5986327F97932B587deD802CF7");
const BOB = Address.fromString("0xf3dBd9F4C902c7183E0fd22bFdbAF5ed330845c4");
const CAROL = Address.fromString("0x00000000000000000000000000000000000000c1");

const COMMUNITY = "20";
const MANAGER_BADGE = BigInt.fromI32(20);
const MEMBER_BADGE = BigInt.fromI32(22);
const NONE = BigInt.zero();
const ONE = BigInt.fromI32(1);
const TWO = BigInt.fromI32(2);

function single(
  from: Address,
  to: Address,
  id: BigInt,
  value: BigInt,
  remaining: BigInt,
): void {
  handleTransferSingle(
    createTransferSingleEvent(from, to, id, value, remaining),
  );
}

function batch(
  from: Address,
  to: Address,
  values: Array<BigInt>,
  remaining: BigInt,
): void {
  handleTransferBatch(
    createTransferBatchEvent(
      from,
      to,
      [MANAGER_BADGE, MEMBER_BADGE],
      values,
      remaining,
    ),
  );
}

function user(address: Address): User {
  return User.load(address.toHexString())!;
}

function assertHolds(address: Address, id: BigInt, expected: boolean): void {
  assert.booleanEquals(
    expected,
    user(address).badges.includes(id.toString()),
  );
}

function assertManages(address: Address, expected: boolean): void {
  assert.booleanEquals(
    expected,
    user(address).managedCommunities.includes(COMMUNITY),
  );
}

function assertMember(address: Address, expected: boolean): void {
  assert.booleanEquals(expected, user(address).communities.includes(COMMUNITY));
  const membershipId = generateMembershipId(address.toHexString(), COMMUNITY);
  if (expected) {
    assert.fieldEquals("CommunityMembership", membershipId, "id", membershipId);
  } else {
    assert.notInStore("CommunityMembership", membershipId);
  }
}

function assertManager(address: Address): void {
  const hex = address.toHexString();
  assert.fieldEquals("Community", COMMUNITY, "manager", hex);
  assert.fieldEquals("Community", COMMUNITY, "managerAddress", hex);
}

function assertCounts(managerHolders: i32, members: i32): void {
  assert.fieldEquals(
    "Badge",
    MANAGER_BADGE.toString(),
    "holdersCount",
    managerHolders.toString(),
  );
  assert.fieldEquals(
    "Badge",
    MEMBER_BADGE.toString(),
    "holdersCount",
    members.toString(),
  );
  assert.fieldEquals(
    "Community",
    COMMUNITY,
    "memberCount",
    members.toString(),
  );
}

/** Alice manages the community and is its only member; Bob is unknown. */
function assertStart(): void {
  assert.entityCount("User", 1);
  assertHolds(ALICE, MANAGER_BADGE, true);
  assertHolds(ALICE, MEMBER_BADGE, true);
  assertManages(ALICE, true);
  assertMember(ALICE, true);
  assertManager(ALICE);
  assertCounts(1, 1);
  assert.stringEquals("GOVERNOR", user(ALICE).protocolRoles[0]);
  assert.entityCount("BadgeMintedActivity", 2);
  assert.entityCount("MemberJoinedActivity", 1);
  assert.entityCount("BadgeBurnedActivity", 0);
  assert.entityCount("MemberLeftActivity", 0);
  assert.entityCount("ManagerChangedActivity", 0);
  assert.entityCount("MemberTransferredActivity", 0);
}

function linkBadge(id: BigInt, role: string): void {
  const badge = findOrCreateBadge(id.toString(), ALICE.toHexString());
  badge.isCommunity = true;
  badge.community = COMMUNITY;
  badge.protocolRole = role;
  badge.save();
}

describe("Badge transfers follow the balances", () => {
  beforeEach(() => {
    linkBadge(MANAGER_BADGE, "GOVERNOR");
    linkBadge(MEMBER_BADGE, "NONE");

    const community = new Community(COMMUNITY);
    community.name = "Test Community";
    community.createdAt = ONE;
    community.tierId = NONE;
    community.tierName = "unaffiliated";
    community.tierExpiresAt = NONE;
    community.manager = ALICE.toHexString();
    community.managerAddress = ALICE.toHexString();
    community.managerBadge = MANAGER_BADGE.toString();
    community.memberBadge = MEMBER_BADGE.toString();
    community.memberCount = NONE;
    community.badgeCount = TWO;
    community.save();

    batch(ZERO, ALICE, [ONE, ONE], NONE);
    assertStart();
  });

  afterEach(() => {
    clearStore();
  });

  describe("amount 0", () => {
    test("A single mint changes nothing", () => {
      single(ZERO, BOB, MANAGER_BADGE, NONE, NONE);
      single(ZERO, BOB, MEMBER_BADGE, NONE, NONE);
      assertStart();
    });

    test("A single burn changes nothing", () => {
      single(BOB, ZERO, MEMBER_BADGE, NONE, NONE);
      single(ALICE, ZERO, MANAGER_BADGE, NONE, NONE);
      single(ALICE, ZERO, MEMBER_BADGE, NONE, NONE);
      assertStart();
    });

    test("A single transfer changes nothing", () => {
      single(BOB, CAROL, MANAGER_BADGE, NONE, NONE);
      single(BOB, CAROL, MEMBER_BADGE, NONE, NONE);
      single(ALICE, BOB, MANAGER_BADGE, NONE, ONE);
      single(ALICE, BOB, MEMBER_BADGE, NONE, ONE);
      assertStart();
    });

    test("A batch mint, burn or transfer changes nothing", () => {
      batch(ZERO, BOB, [NONE, NONE], NONE);
      batch(ALICE, ZERO, [NONE, NONE], NONE);
      batch(BOB, CAROL, [NONE, NONE], NONE);
      batch(ALICE, BOB, [NONE, NONE], ONE);
      assertStart();
    });

    test("Only the other items of a batch count", () => {
      batch(ZERO, BOB, [NONE, ONE], NONE);

      assertHolds(BOB, MANAGER_BADGE, false);
      assertHolds(BOB, MEMBER_BADGE, true);
      assertManages(BOB, false);
      assertMember(BOB, true);
      assertManager(ALICE);
      assertCounts(1, 2);
    });
  });

  describe("sender and receiver are the same", () => {
    test("Changes nothing while the balance stays", () => {
      single(ALICE, ALICE, MANAGER_BADGE, ONE, ONE);
      batch(ALICE, ALICE, [ONE, ONE], ONE);
      assertStart();
    });

    test("Changes nothing when the hook reports no balance", () => {
      batch(ALICE, ALICE, [ONE, ONE], NONE);
      assertStart();
    });
  });

  describe("manager badge", () => {
    test("Giving away the only copy moves the community", () => {
      single(ALICE, BOB, MANAGER_BADGE, ONE, NONE);

      assertHolds(ALICE, MANAGER_BADGE, false);
      assertHolds(BOB, MANAGER_BADGE, true);
      assertManages(ALICE, false);
      assertManages(BOB, true);
      assertManager(BOB);
      assertCounts(1, 1);
      assert.i32Equals(0, user(ALICE).protocolRoleCount);
      assert.i32Equals(1, user(BOB).protocolRoleCount);
      assert.entityCount("ManagerChangedActivity", 1);
    });

    test("Giving away one of two copies keeps the manager", () => {
      single(ALICE, BOB, MANAGER_BADGE, ONE, ONE);

      assertHolds(ALICE, MANAGER_BADGE, true);
      assertHolds(BOB, MANAGER_BADGE, true);
      assertManages(ALICE, true);
      assertManages(BOB, true);
      assertManager(ALICE);
      assertCounts(2, 1);
      assert.entityCount("ManagerChangedActivity", 0);
    });

    test("A second holder who gives the badge on keeps the manager", () => {
      single(ALICE, BOB, MANAGER_BADGE, ONE, ONE);
      single(BOB, CAROL, MANAGER_BADGE, ONE, NONE);

      assertManages(ALICE, true);
      assertManages(BOB, false);
      assertManages(CAROL, true);
      assertManager(ALICE);
      assertCounts(2, 1);
      assert.entityCount("ManagerChangedActivity", 0);
    });

    test("Burning the last copy ends managing", () => {
      single(ALICE, ZERO, MANAGER_BADGE, ONE, ONE);
      assertManages(ALICE, true);

      single(ALICE, ZERO, MANAGER_BADGE, ONE, NONE);
      assertHolds(ALICE, MANAGER_BADGE, false);
      assertManages(ALICE, false);
      assertCounts(0, 1);
    });
  });

  describe("member badge", () => {
    test("Giving away the only copy moves the membership", () => {
      single(ALICE, BOB, MEMBER_BADGE, ONE, NONE);

      assertMember(ALICE, false);
      assertMember(BOB, true);
      assertCounts(1, 1);
      assert.entityCount("CommunityMembership", 1);
      assert.entityCount("MemberTransferredActivity", 1);
    });

    test("Giving away one of two copies adds a member", () => {
      single(ALICE, BOB, MEMBER_BADGE, ONE, ONE);

      assertMember(ALICE, true);
      assertMember(BOB, true);
      assertCounts(1, 2);
      assert.entityCount("CommunityMembership", 2);
    });
  });
});
