import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveAuthenticatedRolePath,
  resolveAuthRolePath,
} from "../src/features/auth/authRoleRouting.ts";

test("authenticated routes are determined only by the actual account role", () => {
  assert.equal(resolveAuthRolePath("user"), "/companion");
  assert.equal(resolveAuthRolePath("clinician"), "/ad-test");
  assert.equal(resolveAuthRolePath("admin"), "/screening-admin");
});

test("unknown roles have no authenticated destination", () => {
  assert.equal(resolveAuthRolePath("patient"), null);
  assert.equal(resolveAuthRolePath(undefined), null);
});

test("ordinary users enter self-assessment only after selecting the assessment entry", () => {
  assert.equal(resolveAuthenticatedRolePath("user", "staff"), "/ad-test");
  assert.equal(resolveAuthenticatedRolePath("user", "patient"), "/companion");
  assert.equal(resolveAuthenticatedRolePath("admin", "staff"), "/screening-admin");
});

test("the companion entry opens companion chat for every supported account role", () => {
  assert.equal(resolveAuthenticatedRolePath("user", "patient"), "/companion");
  assert.equal(resolveAuthenticatedRolePath("clinician", "patient"), "/companion");
  assert.equal(resolveAuthenticatedRolePath("admin", "patient"), "/companion");
  assert.equal(resolveAuthenticatedRolePath(undefined, "patient"), null);
});
