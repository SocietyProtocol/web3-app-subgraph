import { dataSource } from "@graphprotocol/graph-ts";
import { Badge, User } from "../generated/schema";

const ROLE_NONE = "NONE";
const ROLE_GOVERNOR = "GOVERNOR";
const ROLE_CONTRIBUTOR = "CONTRIBUTOR";
const ROLE_CORE_TEAM = "CORE_TEAM";
const ROLE_ADVISOR = "ADVISOR";
const ROLE_MODERATOR = "MODERATOR";

/**
 * The official role badges, by badge id, per network. Ids, not names: any
 * address can create a badge called "Governor", and only these official
 * badges carry a protocol role. Sepolia uses the stand-ins created for the
 * staging rehearsal ("[Rehearsal] Governor" and "[Rehearsal] Core Team"),
 * the same ids the app uses for the governance page (GOVERNOR_BADGE_ID).
 */
export function protocolRoleForBadge(network: string, badgeId: string): string {
  if (network == "mainnet") {
    if (badgeId == "13") return ROLE_GOVERNOR;
    if (badgeId == "24") return ROLE_ADVISOR;
    if (badgeId == "25") return ROLE_CORE_TEAM;
    if (badgeId == "26") return ROLE_CONTRIBUTOR;
    if (badgeId == "28") return ROLE_MODERATOR;
    return ROLE_NONE;
  }
  if (network == "sepolia") {
    if (badgeId == "69") return ROLE_GOVERNOR;
    if (badgeId == "70") return ROLE_CORE_TEAM;
    return ROLE_NONE;
  }
  return ROLE_NONE;
}

export function applyBadgeProtocolRole(badge: Badge): void {
  badge.protocolRole = protocolRoleForBadge(dataSource.network(), badge.id);
}

export function rebuildUserProtocolRoles(user: User): void {
  const roles = new Array<string>();
  const badgeIds = user.badges;

  for (let i = 0; i < badgeIds.length; i++) {
    const badge = Badge.load(badgeIds[i]);
    if (badge == null) {
      continue;
    }
    const role = badge.protocolRole;
    if (role == ROLE_NONE) {
      continue;
    }
    let exists = false;
    for (let j = 0; j < roles.length; j++) {
      if (roles[j] == role) {
        exists = true;
        break;
      }
    }
    if (!exists) {
      roles.push(role);
    }
  }

  user.protocolRoles = roles;
  user.protocolRoleCount = roles.length;
}
