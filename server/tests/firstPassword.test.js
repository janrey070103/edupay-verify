const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../Models/User");
const { login, setFirstPassword } = require("../controllers/authController");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

const imported = async () => ({ _id: "64b0000000000000000000b1", role: "student", email: "losaria.383232@wnu.sti.edu.ph",
  name: "John Carlo Losaria", studentId: "24-7383-232", isActive: true, verificationStatus: "verified",
  password: await bcrypt.hash("losaria383232", 4), mustChangePassword: true, save: async function save() { return this; } });

test("an imported student signing in with the default password gets no session, only a pass to change it", async (t) => {
  const user = await imported();
  const original = User.findOne;
  User.findOne = async () => user;
  t.after(() => { User.findOne = original; });
  const res = response();
  await login({ body: { email: "losaria.383232@wnu.sti.edu.ph", password: "losaria383232" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.mustChangePassword, true);
  assert.equal(res.body.token, undefined, "no session token");
  assert.equal(jwt.verify(res.body.changeToken, process.env.JWT_SECRET).purpose, "first-password");
});

test("the new password must be strong and different from the default; then the student is signed in", async (t) => {
  const user = await imported();
  const original = User.findById;
  User.findById = async () => user;
  t.after(() => { User.findById = original; });
  const changeToken = jwt.sign({ id: user._id, purpose: "first-password" }, process.env.JWT_SECRET, { expiresIn: "15m" });

  for (const [password, reason] of [["abc1", /at least 8/], ["abcdefgh", /letter and one number/], ["losaria383232", /different from your default/]]) {
    const res = response();
    await setFirstPassword({ body: { changeToken, newPassword: password } }, res);
    assert.equal(res.statusCode, 400, password);
    assert.match(res.body.message, reason);
  }

  const res = response();
  await setFirstPassword({ body: { changeToken, newPassword: "MyNewPass2026" } }, res);
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.token, "signed in");
  assert.equal(user.mustChangePassword, false);
  assert.ok(await bcrypt.compare("MyNewPass2026", user.password));

  const again = response();
  await setFirstPassword({ body: { changeToken, newPassword: "Another2026" } }, again);
  assert.equal(again.statusCode, 409, "only once");
});

test("a normal sign-in token cannot be used as the change pass", async () => {
  const res = response();
  await setFirstPassword({ body: { changeToken: jwt.sign({ id: "x", role: "student" }, process.env.JWT_SECRET), newPassword: "MyNewPass2026" } }, res);
  assert.equal(res.statusCode, 401);
});
