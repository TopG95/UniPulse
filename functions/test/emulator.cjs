const {test} = require("node:test");
const assert = require("node:assert/strict");

// Run against Firebase emulators with the documented environment variables.
test("Firebase Auth, callable submission, and Firestore ownership rules", {
  skip: !process.env.FIRESTORE_EMULATOR_HOST
}, async () => {
  const project = process.env.GCLOUD_PROJECT || "demo-unipulse";
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
  const functionsHost = process.env.FUNCTIONS_EMULATOR_HOST || "127.0.0.1:5001";
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
  async function account() {
    const response = await fetch("http://" + authHost + "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({returnSecureToken: true})
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const owner = await account();
  const stranger = await account();
  const endpoint = "http://" + functionsHost + "/" + project + "/europe-west1/submitAppeals";
  const payload = {requestId: "emulator-" + Date.now(), appeals: [{appeal_id: "one", text: "Нет сети"}]};
  async function submit(token) {
    return fetch(endpoint, {
      method: "POST",
      headers: {"Content-Type": "application/json", ...(token ? {Authorization: "Bearer " + token} : {})},
      body: JSON.stringify({data: payload})
    });
  }
  assert.equal((await submit()).status, 401);
  const response = await submit(owner.idToken);
  assert.equal(response.status, 200);
  const {result} = await response.json();
  assert.equal(result.status, "awaiting_configuration");
  assert.deepEqual((await (await submit(owner.idToken)).json()).result, result);
  const url = "http://" + firestoreHost + "/v1/projects/" + project +
    "/databases/(default)/documents/users/" + owner.localId + "/datasets/" + result.datasetId;
  assert.equal((await fetch(url, {headers: {Authorization: "Bearer " + owner.idToken}})).status, 200);
  assert.equal((await fetch(url, {headers: {Authorization: "Bearer " + stranger.idToken}})).status, 403);
  assert.equal((await fetch(url, {
    method: "PATCH", headers: {Authorization: "Bearer " + owner.idToken, "Content-Type": "application/json"},
    body: JSON.stringify({fields: {name: {stringValue: "forged"}}})
  })).status, 403);
});
