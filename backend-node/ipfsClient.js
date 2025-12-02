// ipfsClient.js
const { create } = require("ipfs-http-client");
const { IPFS_API_URL } = require("./config");

let ipfs = null;

function getIpfs() {
  if (!ipfs) {
    ipfs = create({ url: IPFS_API_URL });
  }
  return ipfs;
}

// Store encrypted JSON blob on IPFS
async function storeEncryptedJson(encryptedObject) {
  const ipfs = getIpfs();
  const data = JSON.stringify(encryptedObject);
  const { cid } = await ipfs.add(data);
  return cid.toString();
}

// Retrieve encrypted JSON blob from IPFS by CID
async function getEncryptedJson(cid) {
  const ipfs = getIpfs();
  const chunks = [];
  for await (const chunk of ipfs.cat(cid)) {
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  const jsonString = buffer.toString("utf8");
  return JSON.parse(jsonString);
}

module.exports = {
  storeEncryptedJson,
  getEncryptedJson
};
